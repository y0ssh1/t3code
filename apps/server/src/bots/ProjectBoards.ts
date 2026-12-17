import {
  type BoardChange,
  type BoardItemInput,
  type BoardMatchInput,
  canonicalJsonDigest,
  type BoardOpenInput,
  type BoardRef,
  type BoardStatusChange,
  BotError,
  CommandId,
  IssueTrackerKind,
  type ProjectBoard,
  ProjectId,
  botIssueUrl,
  projectBoardId,
} from "@t3tools/contracts";
import { findBoardView } from "@t3tools/shared/boardViews";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ThreadIssueService from "../orchestration-v2/ThreadIssueService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as BotStore from "./BotStore.ts";
import * as BotWatches from "./BotWatches.ts";
import * as GitHubProjects from "./GitHubProjects.ts";

const missing = () => new BotError({ reason: "missing" });

export const make = Effect.fn("ProjectBoards.make")(function* () {
  const store = yield* BotStore.BotRegistry;
  const github = yield* GitHubProjects.GitHubProjects;
  const watches = yield* BotWatches.BotWatches;
  const launcher = yield* ThreadLaunchService.ThreadLaunchService;
  const links = yield* ThreadIssueService.ThreadIssueService;
  const projects = yield* ProjectService.ProjectService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const baseDir = (yield* ServerConfig.ServerConfig).baseDir;
  const uuid = (yield* SecureRandom.SecureRandom).uuidV4().pipe(Effect.orDie);

  const find = Effect.fn("ProjectBoards.find")(function* ({ boardId }: typeof BoardRef.Type) {
    const board = (yield* store.read()).boards.find((b) => b.id === boardId && !b.archived);
    if (!board) return yield* missing();
    return board;
  });
  const observe = (input: typeof BoardRef.Type) =>
    Stream.unwrap(find(input).pipe(Effect.map((b) => github.observe(b.githubProject))));
  const detail = Effect.fn("ProjectBoards.detail")(function* (input: BoardItemInput) {
    const board = yield* find(input);
    return yield* github.detail(board.githubProject, input);
  });
  const match = Effect.fn("ProjectBoards.match")(function* (input: typeof BoardMatchInput.Type) {
    const board = yield* find(input);
    return yield* github.match(board.githubProject, input.filter);
  });
  const setStatus = Effect.fn("ProjectBoards.setStatus")(function* (input: BoardStatusChange) {
    const board = yield* find(input);
    yield* github.setStatus(board.githubProject, input);
  });
  const save = Effect.fn("ProjectBoards.save")(function* (
    change: Exclude<BoardChange, { type: "duplicateView" }>,
    title?: string,
  ) {
    const data = yield* store.read();
    const boardId = change.type === "add" ? projectBoardId(change.githubProject) : change.boardId;
    const current = data.boards.find((b) => b.id === boardId);
    if (change.type === "add") {
      if (current?.archived) return yield* new BotError({ reason: "conflict" });
      if (!current) {
        const board = {
          id: boardId,
          name: title?.trim().slice(0, 120) || change.githubProject.slice(0, 120),
          githubProject: change.githubProject,
          botIds: [],
        };
        yield* store.save({ ...data, boards: [...data.boards, board] });
      }
      return { boardId };
    }
    if (!current || (current.archived && change.type !== "archive")) return yield* missing();
    let next: ProjectBoard;
    if (change.type === "rename") {
      next = { ...current, name: change.name };
    } else if (change.type === "saveView" || change.type === "deleteView") {
      const views = current.views ?? [];
      const id = change.type === "saveView" ? change.view.id : change.id;
      const existing = views.find((entry) => entry.id === id);
      if (
        (existing ? canonicalJsonDigest(existing) : null) !== change.previous ||
        (!existing && views.length >= 50)
      )
        return yield* new BotError({ reason: "conflict" });
      next = {
        ...current,
        views:
          change.type === "deleteView"
            ? views.filter((view) => view.id !== id)
            : existing
              ? views.map((view) => (view.id === id ? change.view : view))
              : [...views, change.view],
      };
    } else if (change.type === "archive") {
      if (!!current.archived === change.archived) return { boardId };
      next = { ...current, archived: change.archived };
    } else {
      const bot = data.profiles.find((b) => b.id === change.botId);
      if (!bot || (change.joined && bot.archived)) return yield* missing();
      if (current.botIds.includes(bot.id) === change.joined) return { boardId };
      next = {
        ...current,
        botIds: change.joined
          ? [...current.botIds, bot.id]
          : current.botIds.filter((id) => id !== bot.id),
      };
    }
    yield* store.save({ ...data, boards: data.boards.map((b) => (b === current ? next : b)) });
    if (change.type === "archive" || change.type === "member") {
      for (const bot of data.profiles) {
        if (change.type === "member" ? bot.id === change.botId : current.botIds.includes(bot.id))
          yield* watches.configure(bot, boardId);
      }
    }
    return { boardId };
  }, store.write.withPermit);
  const change = Effect.fn("ProjectBoards.change")(function* (input: BoardChange) {
    if (input.type === "duplicateView") {
      const board = yield* find(input);
      const project = yield* Stream.runHead(github.observe(board.githubProject));
      if (Option.isNone(project)) return yield* missing();
      const source = findBoardView(project.value, board, input.source);
      if (!source) return yield* missing();
      return yield* save({
        type: "saveView",
        boardId: board.id,
        view: { ...source, id: "local-" + canonicalJsonDigest(yield* uuid), name: input.name },
        previous: null,
      });
    }
    const title =
      input.type === "add" ? (yield* github.read(input.githubProject)).title : undefined;
    return yield* save(input, title);
  });

  const open = Effect.fn("ProjectBoards.open")(function* (input: typeof BoardOpenInput.Type) {
    const board = yield* find(input);
    const snapshot = yield* github.read(board.githubProject);
    const item = snapshot.items.find((entry) => entry.id === input.itemId);
    if (!item?.issue || item.issue.closed) return yield* new BotError({ reason: "closed" });
    const issue = item.issue;
    const project = input.projectId
      ? yield* projects.getById(input.projectId).pipe(Effect.mapError(BotError.wrap("project")))
      : Option.none();
    if (input.projectId && (Option.isNone(project) || project.value.archivedAt))
      return yield* new BotError({ reason: "project" });
    const workspaceRoot = path.join(baseDir, "board-workspaces", board.id);
    if (Option.isNone(project))
      yield* fs
        .makeDirectory(workspaceRoot, { recursive: true, mode: 0o700 })
        .pipe(Effect.mapError(BotError.wrap("project")));
    const projectId = Option.isSome(project)
      ? project.value.id
      : (yield* projects
          .bootstrap({
            projectId: ProjectId.make(yield* uuid),
            commandId: CommandId.make(`board-project:${input.commandId}`),
            title: board.name,
            workspaceRoot,
          })
          .pipe(Effect.mapError(BotError.wrap("project")))).project.id;
    const { threadId } = yield* launcher
      .launch({
        commandId: CommandId.make(`board-open:${input.commandId}`),
        projectId,
        title: `#${issue.number} ${item.title}`.slice(0, 200),
        titleRenamed: true,
        modelSelection: input.modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        createdBy: "user",
        creationSource: input.creationSource ?? "web",
      })
      .pipe(Effect.mapError(BotError.wrap("thread")));
    yield* links
      .link({
        threadId,
        ref: {
          projectId,
          tracker: IssueTrackerKind.make("github"),
          host: "github.com",
          scope: issue.repository,
          key: String(issue.number),
        },
        url: botIssueUrl(issue),
        displayKey: `#${issue.number}`,
        title: item.title,
        source: "manual",
      })
      .pipe(Effect.mapError(BotError.wrap("thread")));
    return { threadId, projectId };
  });
  return { directory: store.directory, observe, detail, match, setStatus, change, open };
});
