import {
  BotError,
  type BotChange,
  type BotList,
  type BotListInput,
  type BotOpenInput,
  type BotProjectInput,
  type BotThread,
  CommandId,
  MessageId,
  ProjectId,
  type ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ServerConfig from "../config.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as BotStore from "./BotStore.ts";

export class PersonalBots extends Context.Service<
  PersonalBots,
  {
    readonly list: (
      input: typeof BotListInput.Type,
    ) => Effect.Effect<typeof BotList.Type, BotError>;
    readonly change: (
      input: typeof BotChange.Type,
    ) => Effect.Effect<typeof BotProjectInput.Type, BotError>;
    readonly open: (
      input: typeof BotOpenInput.Type,
    ) => Effect.Effect<typeof BotThread.Type, BotError>;
    readonly checkSchedule: (
      task: ScheduledTask,
      now: DateTime.Zoned,
    ) => Effect.Effect<string | null, BotError>;
  }
>()("t3/bots/PersonalBots") {}

const make = Effect.gen(function* () {
  const store = yield* BotStore.BotRegistry;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launcher = yield* ThreadLaunchService.ThreadLaunchService;
  const projects = yield* ProjectService.ProjectService;
  const baseDir = (yield* ServerConfig.ServerConfig).baseDir;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const write = store.write;
  const uuid = random.uuidV4().pipe(Effect.orDie);

  const list = Effect.fn("PersonalBots.list")(function* ({ threadId }: typeof BotListInput.Type) {
    const data = yield* store.read();
    const revisions = new Map(data.profiles.map((bot) => [bot.id, BotStore.scopeRevision(bot)]));
    const recent = new Map<string, number>();
    const threads: Array<(typeof BotList.Type.threads)[number]> = [];
    for (let i = data.threads.length - 1; i >= 0; i--) {
      const thread = data.threads[i]!;
      if (threadId && thread.threadId !== threadId) continue;
      const { revision, commandId: _command, ...binding } = thread;
      if (revision !== revisions.get(binding.botId)) continue;
      const count = recent.get(binding.botId) ?? 0;
      if (count >= 5) continue;
      recent.set(binding.botId, count + 1);
      threads.push(binding);
      if (threadId) break;
    }
    const profiles = threadId
      ? data.profiles
          .filter((entry) => entry.id === threads[0]?.botId)
          .map(({ id, name, gmail, archived }) => ({
            id,
            name,
            ...(gmail ? { gmail } : {}),
            ...(archived ? { archived } : {}),
          }))
      : data.profiles.map(({ gmailLinkId: _link, ...profile }) => profile);
    return { profiles, threads: threads.reverse() };
  });

  const saveChange = Effect.fn("PersonalBots.saveChange")(function* (input: typeof BotChange.Type) {
    const data = yield* store.read();
    if (input.type !== "create") {
      const current = data.profiles.find((bot) => bot.id === input.botId);
      if (!current) return yield* new BotError({ reason: "missing" });
      let updated: BotStore.Profile;
      if (input.type === "archive") {
        updated = { ...current, archived: input.archived };
      } else {
        const { purpose: _purpose, memory: _memory, ...rest } = current;
        const { type: _type, botId: _botId, ...notes } = input;
        updated = { ...rest, ...notes };
      }
      const profiles = data.profiles.map((bot) => (bot.id === current.id ? updated : bot));
      yield* store.save({ ...data, profiles });
      return { botId: input.botId };
    }
    const { type: _type, projectId, ...sources } = input;
    const project = projectId
      ? yield* projects.getById(projectId).pipe(Effect.mapError(BotError.wrap("project")))
      : Option.none();
    if (projectId && Option.isNone(project)) return yield* new BotError({ reason: "project" });
    const profile = {
      ...sources,
      id: yield* uuid,
      ...(Option.isSome(project) ? { workspaceRoot: project.value.workspaceRoot } : {}),
    };
    yield* store.save({ ...data, profiles: [...data.profiles, profile] });
    return { botId: profile.id };
  }, write.withPermit);

  const change = Effect.fn("PersonalBots.change")(function* (input: typeof BotChange.Type) {
    return yield* saveChange(input);
  });

  const find = Effect.fn("PersonalBots.find")(function* (id: string) {
    const data = yield* store.read();
    const profile = data.profiles.find((entry) => entry.id === id);
    if (!profile || profile.archived) return yield* new BotError({ reason: "missing" });
    return { profile, data };
  });

  const prepare = Effect.fn("PersonalBots.prepare")(function* (
    input: typeof BotOpenInput.Type,
    revision: string,
  ) {
    const { profile, data } = yield* find(input.botId);
    if (BotStore.scopeRevision(profile) !== revision)
      return yield* new BotError({ reason: "scope" });
    const existing = data.threads.findLast(
      (thread) =>
        thread.revision === revision &&
        thread.botId === profile.id &&
        thread.commandId === input.commandId,
    );
    const root = profile.workspaceRoot ?? path.join(baseDir, "bot-workspaces", profile.id);
    if (!profile.workspaceRoot) {
      yield* fs
        .makeDirectory(root, { recursive: true, mode: 0o700 })
        .pipe(Effect.mapError(BotError.wrap("project")));
    }
    const { project: workspace } = yield* projects
      .bootstrap({
        projectId: ProjectId.make(yield* uuid),
        commandId: CommandId.make(`bot-project:${input.commandId}`),
        title: profile.workspaceRoot ? path.basename(root) : profile.name,
        workspaceRoot: root,
      })
      .pipe(Effect.mapError(BotError.wrap("project")));
    const shell = existing
      ? yield* threads
          .getThreadShell(existing.threadId)
          .pipe(Effect.mapError(BotError.wrap("thread")))
      : null;
    if (shell && shell.projectId !== workspace.id) return yield* new BotError({ reason: "scope" });
    const reusable = shell && shell.deletedAt === null && shell.archivedAt === null;
    if (input.request && reusable && shell.activeRunId !== null) {
      if (existing?.commandId === input.commandId)
        return { threadId: shell.id, projectId: shell.projectId };
      return yield* new BotError({ reason: "busy" });
    }
    const threadId = reusable ? shell.id : ThreadId.make(`personal-bot-${yield* uuid}`);
    const projectId = workspace.id;
    if (!reusable) {
      const binding = {
        commandId: input.commandId,
        botId: profile.id,
        revision,
        projectId,
        threadId,
      };
      // Publish the scope before any client can send a message to the newly visible thread.
      yield* store.save({ ...data, threads: [...data.threads, binding] });
      yield* launcher
        .launch({
          commandId: CommandId.make(`bot-open:${threadId}`),
          threadId,
          projectId,
          title: profile.name,
          titleRenamed: false,
          modelSelection: input.modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(
          Effect.tapError(() => store.save(data)),
          Effect.mapError(BotError.wrap("thread")),
        );
    }
    if (input.request) {
      const requestId = input.commandId;
      yield* threads
        .sendToThread({
          commandId: CommandId.make(`bot-review:${threadId}:${requestId}`),
          messageId: MessageId.make(`bot-message:${threadId}:${requestId}`),
          threadId,
          projectId,
          text: input.request,

          attachments: [],
          mode: "queue",
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(Effect.mapError(BotError.wrap("thread")));
    }
    return { threadId, projectId };
  }, write.withPermit);

  const open = Effect.fn("PersonalBots.open")(function* (input: typeof BotOpenInput.Type) {
    const { profile } = yield* find(input.botId);
    return yield* prepare(input, BotStore.scopeRevision(profile));
  });

  const checkSchedule = Effect.fn("PersonalBots.checkSchedule")(function* (
    task: ScheduledTask,
    _now: DateTime.Zoned,
  ) {
    if (!task.threadId) return "";
    const { profile } = yield* store.binding(task.threadId, task.projectId);
    return profile.archived ? null : "";
  });

  return PersonalBots.of({ list, change, open, checkSchedule });
});

export const layer = Layer.effect(PersonalBots, make);
