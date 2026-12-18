import {
  BotError,
  botFields,
  botDocumentUrl,
  type BotEvidence,
  type BotGmailInput,
  type BotInsight,
  botMailUrl,
  botGmailAddresses,
  type BotGmailOptions,
  type BotChange,
  type BotList,
  type BotListInput,
  type BotOpenInput,
  type BotProject,
  type BotProjectInput,
  type BotProjectItem,
  type BotThread,
  CommandId,
  IssueTrackerKind,
  MessageId,
  ProjectId,
  type ScheduledTask,
  type SlackAlert,
  ThreadId,
  botIssueUrl,
  projectBoardId,
} from "@t3tools/contracts";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ProjectBoards from "./ProjectBoards.ts";
import * as BotWatches from "./BotWatches.ts";
import * as LinkedDocs from "./LinkedDocs.ts";
import * as SlackMonitor from "./SlackMonitor.ts";
import * as SlackApps from "./SlackApps.ts";
import type { Conversation } from "./SlackAppStore.ts";
import * as SlackChecks from "./SlackChecks.ts";
import * as ServerConfig from "../config.ts";
import * as ThreadIssueService from "../orchestration-v2/ThreadIssueService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as GitHubProjects from "./GitHubProjects.ts";
import * as BotStore from "./BotStore.ts";

export class PersonalBots extends Context.Service<
  PersonalBots,
  {
    readonly boards: Effect.Success<ReturnType<typeof ProjectBoards.make>>;
    readonly watches: Pick<
      Effect.Success<ReturnType<typeof BotWatches.make>>,
      "subscribe" | "change" | "mailHistory"
    >;
    readonly slackApps: Pick<
      Effect.Success<ReturnType<typeof SlackApps.make>>,
      "status" | "change"
    >;
    readonly slack: Effect.Success<ReturnType<typeof SlackMonitor.make>>["subscribe"];
    readonly driveAccounts: Effect.Success<ReturnType<typeof BotWatches.make>>["driveAccounts"];
    readonly readLinkedDocs: Effect.Success<ReturnType<typeof BotWatches.make>>["readLinkedDocs"];
    readonly slackChannels: SlackChecks.SlackChecks["Service"]["channels"];
    readonly gmailAccounts: (
      input: typeof BotGmailInput.Type,
    ) => Effect.Effect<BotGmailOptions, BotError>;
    readonly list: (
      input: typeof BotListInput.Type,
    ) => Effect.Effect<typeof BotList.Type, BotError>;
    readonly change: (
      input: typeof BotChange.Type,
    ) => Effect.Effect<typeof BotProjectInput.Type, BotError>;
    readonly project: (input: typeof BotProjectInput.Type) => Effect.Effect<BotProject, BotError>;
    readonly open: (
      input: typeof BotOpenInput.Type,
    ) => Effect.Effect<typeof BotThread.Type, BotError>;
    readonly checkSchedule: (
      task: ScheduledTask,
      now: DateTime.Zoned,
    ) => Effect.Effect<string | null, BotError>;
  }
>()("t3/bots/PersonalBots") {}

export function needsReview(
  item: BotProjectItem,
  task: Pick<ScheduledTask, "lastRunAt" | "lastRunStatus">,
  now: DateTime.Zoned,
) {
  if (!item.issue || item.issue.closed) return false;
  if (!task.lastRunAt || task.lastRunStatus === "failed") return true;
  const last = DateTime.make(task.lastRunAt);
  const updated = DateTime.make(item.updatedAt);
  if (
    Option.isNone(last) ||
    Option.isNone(updated) ||
    DateTime.isGreaterThan(updated.value, last.value)
  )
    return true;
  const lastDay = DateTime.formatIsoDate(DateTime.setZone(last.value, now.zone));
  return (
    item.target !== null &&
    item.target <= DateTime.formatIsoDate(DateTime.add(now, { days: 1 })) &&
    lastDay < DateTime.formatIsoDate(now)
  );
}

function reviewDates(item: BotProjectItem) {
  return `Project Target: ${item.target ?? "unset"} • Start: ${item.start ?? "unset"} • Updated: ${item.updatedAt}`;
}

function reviewDetails(item: BotProjectItem) {
  return [item.issue ? botIssueUrl(item.issue) : "", reviewDates(item)].join("\n");
}

export function projectReviewDetails(
  projectUrl: string,
  board: BotProject,
  include: (item: BotProjectItem) => boolean,
) {
  const updates = board.items.filter(
    (entry) => entry.issue && !entry.issue.closed && include(entry),
  );
  if (!updates.length) return null;
  return [
    `GitHub Project: ${projectUrl}`,
    ...updates.slice(0, 50).map(reviewDetails),
    ...(updates.length > 50 || board.truncated
      ? ["Partial list. Check the project for more items."]
      : []),
  ].join("\n");
}

function sharedMessages({ messages }: Conversation, bot: string) {
  const quote = (author: string, text: string) =>
    `> ${author}  \n> ${text.replaceAll("\n", "\n> ")}`;
  return messages
    .flatMap(({ user, text, reply }) =>
      reply ? [quote(user, text), quote(bot, reply)] : [quote(user, text)],
    )
    .join("\n\n");
}

function quotedText(text: string) {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]<>~|&$]/g, "\\$&");
}

function sourceLink(label: string, url: string) {
  return `[${quotedText(label)}](<${url}>)`;
}

function findingSource(source: BotEvidence, item?: BotProjectItem) {
  const at = source.at.replace("T", " ").replace(/:\d\d(?:\.\d+)?Z$/, " UTC");
  switch (source.kind) {
    case "gmail": {
      const label = source.documents ? `Gmail · ${source.address}` : "Gmail";
      const mail = sourceLink(
        source.subject ? `${label} · ${source.subject}` : label,
        botMailUrl(source.address, source.messageId),
      );
      const docs = source.documents?.map((doc) =>
        sourceLink(`Google Docs · ${doc.title}`, botDocumentUrl(source.address, doc.id)),
      );
      return [`${mail} · ${at}`, ...(docs ?? [])].join("  \n");
    }
    case "issue": {
      const url = botIssueUrl(source);
      const issue = sourceLink(`${source.repository}#${source.number} · ${source.title}`, url);
      const dates =
        item?.issue && botIssueUrl(item.issue) === url ? `  \n${reviewDates(item)}` : "";
      return `${issue} · ${at}${dates}`;
    }
    case "slack":
      return `${sourceLink(`Slack · ${source.title}`, source.url)} · ${at}`;
    case "thread":
      return `T3 · ${formatThreadLink(source, source.title)} · ${at}`;
  }
}

export function findingRequest(
  request: string,
  alert: BotInsight | SlackAlert,
  item?: BotProjectItem,
) {
  const sources =
    "evidence" in alert
      ? alert.evidence.map((source) => findingSource(source, item))
      : [sourceLink(alert.source || "Slack", alert.url)];
  const context = [quotedText(alert.title), quotedText(alert.action), sources.join("  \n")];
  return `${request}\n\n${context.join("\n\n").replace(/^/gm, "> ")}`;
}

const make = Effect.gen(function* () {
  const store = yield* BotStore.BotRegistry;
  const checks = yield* SlackChecks.SlackChecks;
  const monitor = yield* SlackMonitor.make();
  const watches = yield* BotWatches.BotWatches;
  const boards = yield* ProjectBoards.make();
  yield* watches.start;
  const slackApps = yield* SlackApps.make();
  yield* monitor.start;
  yield* slackApps.start;
  const github = yield* GitHubProjects.GitHubProjects;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launcher = yield* ThreadLaunchService.ThreadLaunchService;
  const links = yield* ThreadIssueService.ThreadIssueService;
  const projects = yield* ProjectService.ProjectService;
  const baseDir = (yield* ServerConfig.ServerConfig).baseDir;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const write = store.write;
  const uuid = random.uuidV4().pipe(Effect.orDie);
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const gate = yield* ProviderInstallationGate.ProviderInstallationGate;

  const gmailAccounts = Effect.fn("PersonalBots.gmailAccounts")(function* (
    input: typeof BotGmailInput.Type,
  ) {
    const instances = (yield* registry.listInstances)
      .filter((instance) => instance.enabled && instance.gmailAccounts)
      .map(({ instanceId, displayName }) => ({
        instanceId,
        displayName: displayName ?? instanceId,
      }));
    const instanceId =
      input.instanceId ?? (instances.length === 1 ? instances[0]?.instanceId : undefined);
    if (!instanceId) return { instances, accounts: [] };
    const accounts = yield* gate.execute(
      instanceId,
      Effect.gen(function* () {
        const instance = yield* registry.getInstance(instanceId);
        if (!instance?.enabled || !instance.gmailAccounts)
          return yield* new BotError({ reason: "gmail" });
        return yield* instance.gmailAccounts;
      }),
    );
    return { instances, instanceId, accounts };
  });

  const list = Effect.fn("PersonalBots.list")(function* ({ threadId }: typeof BotListInput.Type) {
    const data = yield* store.read();
    const revisions = new Map(
      data.profiles.map((bot) => [
        bot.id,
        {
          base: BotStore.scopeRevision(bot),
          slack: bot.slack ? BotStore.scopeRevision(bot, true) : undefined,
        },
      ]),
    );
    const recent = new Map<string, number>();
    const inbox = new Set(
      data.profiles.flatMap(
        (bot) => bot.slackState?.alerts.map((a) => `${bot.id}:${a.topic}`) ?? [],
      ),
    );
    const seenIssues = new Set<string>();
    const threads: Array<(typeof BotList.Type.threads)[number]> = [];
    for (let i = data.threads.length - 1; i >= 0; i--) {
      const thread = data.threads[i]!;
      if (threadId && thread.threadId !== threadId) continue;
      const {
        revision,
        commandId: _command,
        mailbox: _mailbox,
        gmailScope: _gmailScope,
        slackAppTopic: _slackAppTopic,
        ...binding
      } = thread;
      if (revision !== revisions.get(binding.botId)?.[binding.slackTopic ? "slack" : "base"])
        continue;
      if (binding.issueUrl || binding.slackTopic || binding.insightTopic) {
        const key = `${binding.botId}:${binding.boardId ? binding.boardId + ":" : ""}${binding.insightTopic ?? binding.issueUrl ?? binding.slackTopic}`;
        if (!threadId && binding.slackTopic && !inbox.has(key)) continue;
        if (seenIssues.has(key)) continue;
        seenIssues.add(key);
      } else {
        const count = recent.get(binding.botId) ?? 0;
        if (count >= 5) continue;
        recent.set(binding.botId, count + 1);
      }
      threads.push(binding);
      if (threadId) break;
    }
    const binding = threadId ? data.threads.find((t) => t.threadId === threadId) : undefined;
    const profiles = threadId
      ? data.profiles
          .filter((entry) => entry.id === threads[0]?.botId)
          .map(({ id, name, gmail: source, archived, slack }) => {
            const gmail = BotStore.threadGmail(source, binding);
            return {
              id,
              name,
              ...(gmail &&
              !binding?.slackTopic &&
              (!binding?.issueUrl || (!binding.insightTopic && !binding.boardId) || binding.mailbox)
                ? { gmail }
                : {}),
              ...(binding?.slackTopic && slack ? { slack } : {}),
              ...(archived ? { archived } : {}),
            };
          })
      : data.profiles.map((entry) => {
          const {
            gmailLinkId: _link,
            slackState: _state,
            ...profile
          } = BotStore.activeSources(entry, data.boards);
          return profile;
        });
    return { profiles, threads: threads.reverse() };
  });

  const saveChange = Effect.fn("PersonalBots.saveChange")(function* (
    input: typeof BotChange.Type,
    verified?: Effect.Success<ReturnType<typeof checks.verify>>,
    added: Effect.Success<ReturnType<typeof watches.prepareMailEdit>> = [],
  ) {
    const data = yield* store.read();
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    if (input.type !== "create") {
      const current = data.profiles.find((bot) => bot.id === input.botId);
      if (!current) return yield* new BotError({ reason: "missing" });
      const replacingSlack =
        input.type === "setSlack" ||
        (input.type === "edit" && BotStore.slackSourceChanged(current.slack, input.next.slack));
      let updated: BotStore.Profile;
      if (input.type === "archive") {
        updated = { ...current, archived: input.archived };
      } else if (input.type === "setSlack" || input.type === "edit") {
        const slack = input.type === "edit" ? input.next.slack : input.slack;
        if (
          current.archived ||
          (replacingSlack && slack && !verified) ||
          (input.type === "edit"
            ? !Equal.equals(botFields(current), input.previous)
            : !Equal.equals(current.slack ?? null, input.previous))
        )
          return yield* new BotError({ reason: "scope" });
        updated = replacingSlack
          ? SlackMonitor.changeSource(
              current,
              slack && verified ? { ...verified, source: slack } : null,
              now,
            )
          : current;
        if (input.type === "edit") {
          const {
            purpose: _purpose,
            memory: _memory,
            gmail,
            drive,
            gmailLinkId,
            ...rest
          } = updated;
          const next = input.next.gmail;
          const pinned = typeof gmail === "object" ? gmail.instanceId : undefined;
          if (
            (next && pinned && (typeof next !== "object" || next.instanceId !== pinned)) ||
            (gmailLinkId && next && !Equal.equals(gmail, next))
          )
            return yield* new BotError({ reason: "gmail" });
          const addresses = botGmailAddresses(next);
          const [first, ...others] =
            drive?.accounts.filter((a) => addresses.includes(a.address)) ?? [];
          if (
            drive &&
            first &&
            typeof next === "object" &&
            next.instanceId &&
            next.instanceId !== drive.instanceId
          )
            return yield* new BotError({ reason: "drive" });
          updated = {
            ...rest,
            ...input.next,
            ...(gmailLinkId && next && { gmailLinkId }),
            ...(drive && first && { drive: { ...drive, accounts: [first, ...others] } }),
          };
        }
      } else if (input.type === "drive") {
        const pinned = typeof current.gmail === "object" ? current.gmail.instanceId : undefined;
        if (
          current.archived ||
          !current.gmail ||
          (input.drive &&
            !LinkedDocs.allowed(input.drive, pinned, botGmailAddresses(current.gmail)))
        )
          return yield* new BotError({ reason: "scope" });
        const { drive: _previous, ...rest } = current;
        updated = input.drive ? { ...rest, drive: input.drive } : rest;
      } else if (input.type === "notes") {
        const { purpose: _purpose, memory: _memory, ...rest } = current;
        const { type: _type, botId: _botId, ...notes } = input;
        updated = { ...rest, ...notes };
      } else {
        const state = current.slackState;
        if (!state || !current.slack || current.archived)
          return yield* new BotError({ reason: "missing" });
        if (input.type === "checkSlack") {
          if (current.slackPaused) return yield* new BotError({ reason: "scope" });
          yield* monitor.configure(current, "manual");
          return { botId: current.id };
        }
        if (input.type === "cancelSlackFollowUp") {
          if (!state.queue?.some((item) => item.recheck?.id === input.id))
            return yield* new BotError({ reason: "missing" });
          updated = {
            ...current,
            slackState: {
              ...state,
              queue: state.queue.filter((item) => item.recheck?.id !== input.id),
            },
          };
        } else if (input.type === "slackLimit") {
          updated = { ...current, slack: { ...current.slack, reviewLimit: input.limit } };
        } else if (input.type === "pauseSlack") {
          if (!!current.slackPaused === input.paused) return { botId: current.id };
          updated = { ...current, slackPaused: input.paused };
        } else {
          const alert = state.alerts.find(
            (a) => a.topic === input.topic && a.timestamp === input.timestamp,
          );
          if (!alert) return yield* new BotError({ reason: "missing" });
          const alerts = state.alerts.map((a) =>
            a === alert ? { ...a, done: input.done, ...(!input.done && { reopenedAt: now }) } : a,
          );
          updated = {
            ...current,
            slackState: {
              ...state,
              alerts: SlackMonitor.mergeAlerts(alerts, []),
              ...(input.done && state.queue
                ? {
                    queue: state.queue.filter(
                      (entry) => entry.topic !== input.topic || (!entry.followUp && !entry.recheck),
                    ),
                  }
                : {}),
            },
          };
        }
      }
      if (
        updated.slackState &&
        !updated.archived &&
        !updated.slackPaused &&
        (current.archived || current.slackPaused)
      ) {
        const { identity, alerts, reviews } = updated.slackState;
        updated = {
          ...updated,
          slackState: {
            identity,
            since: now,
            through: now,
            seen: [],
            alerts,
            ...(reviews ? { reviews } : {}),
          },
        };
      }
      if (
        (updated.slackPaused || updated.archived || updated.slack?.reviewLimit === 0) &&
        updated.slackState?.queue?.some((c) => c.recheck)
      ) {
        updated = {
          ...updated,
          slackState: {
            ...updated.slackState,
            queue: updated.slackState.queue.filter((c) => !c.recheck),
          },
        };
      }
      const profiles = data.profiles.map((bot) => (bot.id === current.id ? updated : bot));
      const threads =
        input.type === "edit" || replacingSlack
          ? BotStore.rebindThreads(data.threads, current, updated)
          : data.threads;
      const next = { ...data, profiles, threads };
      const changingMail =
        input.type === "edit" &&
        (input.watch !== undefined || !Equal.equals(current.gmail, updated.gmail));
      if (changingMail)
        yield* watches.saveMailEdit(current, updated, input.watch, added, data, next);
      else yield* store.save(next);
      if (input.type === "archive") {
        yield* slackApps.configure(updated);
        yield* watches.configure(updated);
      }
      if (input.type === "drive") yield* watches.configure(updated);
      if (replacingSlack) {
        yield* monitor.configure(updated, "replace");
        if (
          !changingMail &&
          BotStore.scopeRevision(current, true) !== BotStore.scopeRevision(updated, true)
        )
          yield* watches.configure(updated, undefined, true);
      } else if (input.type !== "drive") {
        yield* monitor.configure(updated, input.type === "resolveSlack" ? "publish" : "start");
      }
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
      ...(verified
        ? {
            slackState: {
              identity: verified.identity,
              since: now,
              through: now,
              seen: [],
              alerts: [],
            },
            ...(verified.channelNames ? { slackChannelNames: verified.channelNames } : {}),
          }
        : {}),
      ...(Option.isSome(project) ? { workspaceRoot: project.value.workspaceRoot } : {}),
    };
    yield* store.save({
      ...data,
      profiles: [...data.profiles, profile],
      boards: BotStore.joinLegacyBoard(data.boards, profile),
    });
    yield* monitor.configure(profile);
    return { botId: profile.id };
  }, write.withPermit);

  const change = Effect.fn("PersonalBots.change")(function* (input: typeof BotChange.Type) {
    if (input.type === "drive" && input.drive) yield* watches.verifyDrive(input.drive);

    const gmail =
      input.type === "edit" ? input.next.gmail : input.type === "create" ? input.gmail : undefined;
    const previous = input.type === "edit" ? botGmailAddresses(input.previous.gmail) : [];
    if (
      typeof gmail === "object" &&
      gmail.instanceId &&
      gmail.accounts.some((a) => !previous.includes(a))
    ) {
      const { accounts } = yield* gmailAccounts({ instanceId: gmail.instanceId });
      const available = new Set(accounts.map(({ email }) => email.toLowerCase()));
      if (
        gmail.accounts.some(
          (address) => !previous.includes(address) && !available.has(address.toLowerCase()),
        )
      )
        return yield* new BotError({ reason: "gmail" });
    }
    if (input.type === "edit") {
      const slack = input.next.slack;
      const verified =
        slack && BotStore.slackSourceChanged(input.previous.slack, slack)
          ? yield* checks.verify(slack)
          : undefined;
      return yield* saveChange(input, verified, yield* watches.prepareMailEdit(input));
    }
    if ((input.type === "setSlack" || input.type === "create") && input.slack)
      return yield* saveChange(input, yield* checks.verify(input.slack));
    return yield* saveChange(input);
  });

  const find = Effect.fn("PersonalBots.find")(function* (id: string) {
    const data = yield* store.read();
    const profile = data.profiles.find((entry) => entry.id === id);
    if (!profile || profile.archived) return yield* new BotError({ reason: "missing" });
    return { profile, data };
  });

  const project = Effect.fn("PersonalBots.project")(function* ({
    botId,
  }: typeof BotProjectInput.Type) {
    const { profile, data } = yield* find(botId);
    if (
      !profile.githubProject ||
      !BotStore.boardFor(data.boards, botId, projectBoardId(profile.githubProject))
    )
      return yield* new BotError({ reason: "missing" });
    return yield* github.read(profile.githubProject);
  });

  const prepare = Effect.fn("PersonalBots.prepare")(function* (
    input: typeof BotOpenInput.Type,
    item: BotProjectItem | undefined,
    revision: string,
  ) {
    const { profile, data } = yield* find(input.botId);
    if (BotStore.scopeRevision(profile, !!input.slackTopic) !== revision)
      return yield* new BotError({ reason: "scope" });
    if (input.boardId && !BotStore.boardFor(data.boards, profile.id, input.boardId))
      return yield* new BotError({ reason: "scope" });
    const finding = input.insight
      ? yield* watches.insight(profile, input.insight, input.modelSelection.instanceId)
      : undefined;
    if (finding && finding.boardId !== input.boardId)
      return yield* new BotError({ reason: "scope" });
    const insight = finding?.alert;
    const citedMail = insight?.evidence.find((source) => source.kind === "gmail");
    const mailbox =
      citedMail && botGmailAddresses(profile.gmail).includes(citedMail.address)
        ? citedMail.address
        : undefined;
    const reference = insight?.evidence[0];
    if (
      reference?.kind === "issue" &&
      (!item?.issue || botIssueUrl(item.issue) !== botIssueUrl(reference))
    )
      return yield* new BotError({ reason: "scope" });
    const shared = input.slackAppTopic
      ? yield* slackApps
          .conversation(input.botId, input.slackAppTopic)
          .pipe(Effect.mapError(BotError.wrap("missing")))
      : undefined;
    const timestamp = shared?.messages.at(-1)?.ts;
    const alert = input.slackTopic
      ? profile.slackState?.alerts.find((a) => a.topic === input.slackTopic)
      : undefined;
    if (
      (input.slackTopic || input.slackTimestamp) &&
      (!alert || alert.timestamp !== input.slackTimestamp || input.itemId)
    )
      return yield* new BotError({ reason: "missing" });
    if (alert && input.modelSelection.instanceId !== profile.slack?.modelSelection.instanceId)
      return yield* new BotError({ reason: "scope" });
    if (
      !alert &&
      typeof profile.gmail === "object" &&
      profile.gmail.instanceId &&
      input.modelSelection.instanceId !== profile.gmail.instanceId
    )
      return yield* new BotError({ reason: "scope" });
    const issue = item?.issue;
    const issueUrl = issue ? botIssueUrl(issue) : undefined;
    const existing = data.threads.findLast(
      (thread) =>
        thread.revision === revision &&
        thread.botId === profile.id &&
        thread.issueUrl === issueUrl &&
        thread.boardId === input.boardId &&
        (thread.insightTopic === insight?.topic || (!input.request && issueUrl !== undefined)) &&
        thread.slackAppTopic === input.slackAppTopic &&
        thread.slackTopic === input.slackTopic &&
        (issueUrl !== undefined ||
          input.slackTopic !== undefined ||
          insight !== undefined ||
          input.slackAppTopic !== undefined ||
          thread.commandId === input.commandId),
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
    if (
      (alert || timestamp) &&
      reusable &&
      existing?.slackTimestamp === (alert?.timestamp ?? timestamp)
    )
      return { threadId: shell.id, projectId: shell.projectId };
    if (insight && reusable && existing?.insightVersion === insight.version)
      return { threadId: shell.id, projectId: shell.projectId };
    if (!alert && input.request && reusable && shell.activeRunId !== null) {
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
        ...(insight ? { insightTopic: insight.topic, ...(mailbox ? { mailbox } : {}) } : {}),
        ...(issueUrl ? { issueUrl } : {}),
        ...(input.boardId ? { boardId: input.boardId } : {}),
        ...(shared ? { slackAppTopic: shared.topic } : {}),
        ...(alert ? { slackTopic: alert.topic } : {}),
      };
      // Publish the scope before any client can send a message to the newly visible thread.
      yield* store.save({ ...data, threads: [...data.threads, binding] });
      yield* launcher
        .launch({
          commandId: CommandId.make(`bot-open:${threadId}`),
          threadId,
          projectId,
          title: (insight
            ? insight.title
            : shared
              ? `${profile.name} · ${shared.title}`
              : alert
                ? alert.title
                : issue && item
                  ? `${profile.name} · #${issue.number} ${item.title}`
                  : profile.name
          ).slice(0, 200),
          titleRenamed: !!insight || !!issue || !!alert || !!shared,
          modelSelection: input.modelSelection,
          runtimeMode: input.runtimeMode ?? "approval-required",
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
    if (issue && item && issueUrl) {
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
          url: issueUrl,
          displayKey: `#${issue.number}`,
          title: item.title,
          source: "manual",
        })
        .pipe(Effect.mapError(BotError.wrap("thread")));
    }
    if (input.request) {
      const findingAlert = insight ?? alert;
      const requestId = insight
        ? `finding:${insight.version}`
        : timestamp
          ? `team:${timestamp}`
          : alert
            ? `slack:${alert.timestamp}`
            : input.commandId;
      yield* threads
        .sendToThread({
          commandId: CommandId.make(`bot-review:${threadId}:${requestId}`),
          messageId: MessageId.make(`bot-message:${threadId}:${requestId}`),
          threadId,
          projectId,
          text: findingAlert
            ? findingRequest(input.request, findingAlert, item)
            : shared
              ? `${input.request}\n\n${sharedMessages(shared, profile.name)}`
              : item
                ? `${reviewDetails(item)}\n${input.request}`
                : input.request,
          attachments: [],
          mode: "queue",
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(Effect.mapError(BotError.wrap("thread")));
      const reviewed = timestamp ?? alert?.timestamp;
      if (reviewed || insight) {
        const saved = yield* store.read();
        yield* store.save({
          ...saved,
          threads: saved.threads.map((t) =>
            t.threadId === threadId
              ? {
                  ...t,
                  ...(insight
                    ? { insightVersion: insight.version }
                    : { slackTimestamp: reviewed! }),
                }
              : t,
          ),
        });
      }
    }
    return { threadId, projectId };
  }, write.withPermit);

  const open = Effect.fn("PersonalBots.open")(function* (input: typeof BotOpenInput.Type) {
    const { profile, data } = yield* find(input.botId);
    if (
      input.boardId &&
      (input.slackAppTopic ||
        input.slackTopic ||
        input.slackTimestamp ||
        (!input.insight && !input.itemId) ||
        !BotStore.boardFor(data.boards, profile.id, input.boardId))
    )
      return yield* new BotError({ reason: "scope" });
    if (input.insight) {
      if (
        input.itemId ||
        input.slackTopic ||
        input.slackAppTopic ||
        input.slackTimestamp ||
        !input.request
      )
        return yield* new BotError({ reason: "scope" });
      const { alert, boardId } = yield* watches.insight(
        profile,
        input.insight,
        input.modelSelection.instanceId,
      );
      if (input.boardId && input.boardId !== boardId)
        return yield* new BotError({ reason: "scope" });
      const ref = alert.evidence[0];
      if (ref.kind === "issue") {
        const source = boardId && BotStore.boardFor(data.boards, profile.id, boardId);
        if (!source) return yield* new BotError({ reason: "scope" });
        const board = yield* github.read(source.githubProject);
        const current = board.items.find(
          (row) => row.issue && botIssueUrl(row.issue) === botIssueUrl(ref),
        );
        if (!current?.issue || current.issue.closed)
          return yield* new BotError({ reason: "closed" });
        return yield* prepare(
          { ...input, boardId: source.id },
          current,
          BotStore.scopeRevision(profile),
        );
      }
      return yield* prepare(input, undefined, BotStore.scopeRevision(profile));
    }
    if (input.slackAppTopic) {
      if (input.itemId || input.slackTopic || input.slackTimestamp || !input.request)
        return yield* new BotError({ reason: "scope" });
      return yield* prepare(input, undefined, BotStore.scopeRevision(profile));
    }
    let item: BotProjectItem | undefined;
    if (input.slackTopic || input.slackTimestamp) {
      if (
        !profile.slack ||
        !input.slackTopic ||
        !input.slackTimestamp ||
        input.itemId ||
        !input.request ||
        input.modelSelection.instanceId !== profile.slack.modelSelection.instanceId
      )
        return yield* new BotError({ reason: "scope" });
      const revision = BotStore.scopeRevision(profile, true);
      const existing = data.threads.findLast(
        (thread) =>
          thread.botId === profile.id &&
          thread.slackTopic === input.slackTopic &&
          thread.slackTimestamp === input.slackTimestamp &&
          thread.revision === revision,
      );
      if (existing) {
        const shell = yield* threads
          .getThreadShell(existing.threadId)
          .pipe(Effect.mapError(BotError.wrap("thread")));
        if (
          shell &&
          shell.projectId === existing.projectId &&
          !shell.deletedAt &&
          !shell.archivedAt
        )
          return { threadId: shell.id, projectId: shell.projectId };
      }
      if (
        (yield* checks.verify(profile.slack, input.slackTopic)).identity !==
        profile.slackState?.identity
      )
        return yield* new BotError({ reason: "scope" });
      return yield* prepare(input, undefined, revision);
    }
    const { githubProject } = BotStore.activeSources(profile, data.boards);
    if (input.itemId === undefined && input.request && !profile.gmail && githubProject) {
      const board = yield* project({ botId: profile.id });
      const details = projectReviewDetails(githubProject, board, () => true);
      return yield* prepare(
        details ? { ...input, request: `${details}\n${input.request}` } : input,
        undefined,
        BotStore.scopeRevision(profile),
      );
    }
    if (input.itemId !== undefined) {
      const source = input.boardId && BotStore.boardFor(data.boards, profile.id, input.boardId);
      const board = source
        ? yield* github.read(source.githubProject)
        : yield* project({ botId: profile.id });
      item = board.items.find((row) => row.id === input.itemId);
      if (!item) return yield* new BotError({ reason: "missing" });
      if (!item.issue || (item.issue.closed && input.request))
        return yield* new BotError({ reason: "closed" });
    }
    return yield* prepare(input, item, BotStore.scopeRevision(profile));
  });

  const checkSchedule = Effect.fn("PersonalBots.checkSchedule")(function* (
    task: ScheduledTask,
    now: DateTime.Zoned,
  ) {
    if (!task.threadId) return "";
    const { profile, thread, detachedProject } = yield* store.binding(
      task.threadId,
      task.projectId,
    );
    if (profile.archived || thread.slackTopic || (detachedProject && !profile.gmail)) return null;
    if (!thread.issueUrl && (!profile.githubProject || profile.gmail)) return "";
    if (!profile.githubProject) return yield* new BotError({ reason: "scope" });
    const board = yield* github.read(profile.githubProject, true);
    if (!thread.issueUrl) {
      return projectReviewDetails(profile.githubProject, board, (entry) =>
        needsReview(entry, task, now),
      );
    }
    const item = board.items.find((row) => row.issue && botIssueUrl(row.issue) === thread.issueUrl);
    if (!item) return yield* new BotError({ reason: "missing" });
    return needsReview(item, task, now) ? reviewDetails(item) : null;
  });

  return PersonalBots.of({
    boards,
    list,
    change,
    project,
    open,
    checkSchedule,
    gmailAccounts,
    driveAccounts: watches.driveAccounts,
    readLinkedDocs: watches.readLinkedDocs,
    slackApps,
    watches,
    slack: monitor.subscribe,
    slackChannels: checks.channels,
  });
});

export const layer = Layer.effect(PersonalBots, make).pipe(Layer.provide(BotWatches.layer));
