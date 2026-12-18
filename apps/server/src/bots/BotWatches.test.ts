import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  BotError,
  type BotDrive,
  type BotComparisonConfig,
  type BotProjectExcerpts,
  type BotProject,
  EnvironmentId,
  ProjectId,
  ThreadId,
  canonicalJsonDigest,
  projectBoardId,
  type BotWatchConfig,
  type BotWatchStatus,
  type UniiincRequest,
  type UniiincResult,
  uniiincFingerprint,
  ProviderInstanceId,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ServerConfig from "../config.ts";
import * as DesktopBrowserChannel from "../preview/DesktopBrowserChannel.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as BotStore from "./BotStore.ts";
import * as GitHubProjects from "./GitHubProjects.ts";
import * as BotWatches from "./BotWatches.ts";

const layer = Layer.mergeAll(
  BotStore.layer,
  ServerSettings.ServerSettingsService.layerTest(),
  ProviderInstallationGate.layer,
  ProviderInstanceRegistry.layerEmpty,
).pipe(
  Layer.provideMerge(
    ServerConfig.layerTest(".", { prefix: "t3-watch-test-" }).pipe(
      Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);
const decodeReplay = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      prompt: Schema.String,
      alerts: Schema.Array(Schema.Unknown),
    }),
  ),
);
const instanceId = ProviderInstanceId.make("codex");
const first = "orders@example.com";
const second = "returns@example.com";
const unused = "support@example.com";
const bot = {
  id: "orders",
  name: "Orders",
  gmail: { instanceId, accounts: [first, second, unused] },
} as const;
const config: BotWatchConfig = {
  kind: "gmail",
  accounts: [first, second],
  modelSelection: { instanceId, model: "test" },
  locale: "en",
  limit: 12,
};
const start = { type: "start", botId: bot.id, config } as const;
const now = 1797300000000;
const githubProject = "https://github.com/orgs/example/projects/2";
const projectSource = {
  name: "Operations",
  machine: "Air",
  environmentId: EnvironmentId.make("air"),
  projectId: ProjectId.make("operations"),
};
const projectConfig: BotComparisonConfig = {
  ...config,
  kind: "project",
  accounts: [],
  projects: [projectSource],
  githubProject,
  approvalId: "consent",
};
const feed = (text: string, environmentId = projectSource.environmentId) => {
  const sources: BotProjectExcerpts = [
    {
      environmentId,
      projectId: projectSource.projectId,
      threads: [
        {
          threadId: ThreadId.make("report"),
          title: "Rollout checklist",
          at: "2026-12-15T08:00:00Z",
          text,
          issues: ["https://github.com/example/release/issues/42"],
        },
        {
          threadId: ThreadId.make("unrelated"),
          title: "Rollout expenses #75",
          at: "2026-12-14T08:00:00Z",
          text: "Unrelated notes",
          issues: [],
        },
      ],
    },
  ];
  return {
    type: "threads",
    watchId: projectConfig.approvalId,
    botId: bot.id,
    sources,
    digest: canonicalJsonDigest(sources),
  } as const;
};
const linked: BotDrive = {
  instanceId,
  accounts: [{ address: first, mode: "meet", identity: canonicalJsonDigest(first) }],
};
const fixture = Effect.fn("test.watches")(function* (comparison = false, drive?: BotDrive) {
  yield* TestClock.setTime(now);
  const bots = yield* BotStore.BotRegistry;
  yield* bots.save({
    profiles: [
      comparison ? { id: bot.id, name: bot.name, githubProject } : drive ? { ...bot, drive } : bot,
    ],
    threads: [],
  });
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const reads: string[] = [];
  const documents: string[] = [];
  const prompts: string[] = [];
  const inputs = {
    changed: "",
    sender: "A client",
    replacement: false,
    title: "Rollout checklist — Notes by Gemini",
    urgent: true,
    removed: false,
    boardReads: 0,
    closed: false,
    reply: [0],
    subject: "Order #42",
    recheckAt: "",
    skip: false,
    fail: false,
    reviewWait: Effect.void,
    latestId: "123456ab",
    threadReads: 0,
    firstMailbox: new Array<{
      id: string;
      labels: string[];
      email_ts: string;
      thread_id?: string;
      subject?: string;
      snippet?: string;
      to?: string[];
    }>(),
    headers: new Map<string, Record<string, string>>(),
    notification: "",
    copies: new Array<{ id: string; email_ts: string; subject: string; body: string }>(),
    chatResult: "unanswered" as UniiincResult,
    requests: new Array<UniiincRequest>(),
  };
  const project = (): BotProject => ({
    title: "Release",
    truncated: false,
    items: [
      {
        id: "issue",
        title: "Rollout checklist",
        status: "in progress",
        updatedAt: "2026-12-01T10:00:00Z",
        start: null,
        target: null,
        candidate: null,
        issue: { number: 42, repository: "example/release", parent: null, closed: inputs.closed },
      },
    ],
  });
  const instance: Partial<ProviderInstance> = {
    instanceId,
    enabled: true,
    gmailWatch: Effect.succeed({
      invalidate: Effect.void,
      mailbox: (address) => ({
        identity: inputs.changed === address ? "replacement" : address,
        message: (id) =>
          Effect.sync(() => {
            const copy = inputs.copies.find((c) => c.id === id);
            assert.equal(address, copy ? second : first);
            return {
              id,
              thread_id: copy?.id ?? "000000ab",
              internal_date: copy?.email_ts ?? String(now),
              label_ids: ["INBOX"],
              payload: {
                headers: Object.entries(inputs.headers.get(id) ?? {}).map(([name, value]) => ({
                  name,
                  value,
                })),
                parts: [
                  { mime_type: "text/plain", body: { content: copy?.body ?? inputs.notification } },
                ],
              },
            };
          }),
        profileName: address === first ? "Alex Orders" : "Riley Returns",
        drive: Effect.sync(() => ({
          identity: canonicalJsonDigest(inputs.replacement ? "new" : address),
          message: (id: string) =>
            Effect.succeed({
              id,
              label_ids: ["INBOX"],
              payload: {
                headers: [{ name: "From", value: inputs.sender }],
                mime_type: "multipart/alternative",
                parts: [
                  {
                    mime_type: "text/plain",
                    filename: "attachment.txt",
                    body: { content: "https://docs.google.com/document/d/1Attachment42/edit" },
                  },
                  {
                    mime_type: "text/plain",
                    headers: [{ name: "Content-Disposition", value: "attachment" }],
                    body: { content: "https://docs.google.com/document/d/1Attachment43/edit" },
                  },
                  {
                    mime_type: "text/html",
                    body: {
                      content:
                        '<a data-href="https://docs.google.com/document/d/1UnusedLink42/edit">Preview</a><a href="https://docs.google.com.example.com/document/d/1Lookalike42/edit">Other</a><a href="https://docs.google.com/document/u/2/d/1RolloutNotes42/edit">Read notes</a>Private email body',
                    },
                  },
                ],
              },
            }),
          metadata: (id: string) =>
            Effect.succeed({
              id,
              title: inputs.title,
              mime_type: "application/vnd.google-apps.document",
            }),
          document: (id: string) =>
            Effect.sync(() => {
              documents.push(`${address}/${id}`);
              return {
                documentId: id,
                title: inputs.title,
                paragraphs: [
                  { text: "Launch meeting" },
                  { text: "Discussion ".repeat(80) },
                  { text: "Next steps" },
                  { text: `Confirm #42 for ${address} by Friday.` },
                ],
              };
            }),
        })),
        search: () =>
          Effect.sync(() => {
            reads.push(address);
            const msg = {
              id: "123456ab",
              thread_id: "000000ab",
              email_ts: String(now),
              labels: ["INBOX"],
              subject:
                comparison || inputs.notification
                  ? inputs.subject
                  : inputs.urgent
                    ? "Urgent"
                    : "Order",
              snippet: `Question for ${address}`,
              from_: inputs.sender,
              to: address === first ? ["Supplier <preorders@example.com>"] : [address],
              cc: address === first ? ["Alex Orders " + address] : [],
              bcc: ["private@example.com"],
            };
            if (address === second && inputs.copies.length)
              return {
                emails: inputs.copies.map(({ id, email_ts, subject }) => ({
                  ...msg,
                  id,
                  thread_id: id,
                  email_ts,
                  subject,
                })),
              };
            return {
              emails: [
                ...(address === first ? inputs.firstMailbox.map((m) => ({ ...msg, ...m })) : []),
                {
                  ...msg,
                  id: "11111111",
                  thread_id: "22222222",
                  subject: "Verification code",
                  snippet: "123456",
                },
                { ...msg, id: "aaaaaaa1", thread_id: "aaaaaaa2", labels: ["SENT"] },
                { ...msg, id: "aaaaaaa3", thread_id: "aaaaaaa4", email_ts: String(now - 20000) },
                msg,
              ],
            };
          }),
        latestInThread: (threadId) =>
          Effect.sync(() => {
            inputs.threadReads++;
            assert.equal(threadId, "000000ab");
            assert.equal(address, first);
            return {
              id: threadId,
              messages: [
                {
                  id: inputs.latestId,
                  thread_id: threadId,
                  label_ids: ["INBOX"],
                  snippet: "Expected dispatch at 11:15",
                  payload: {
                    headers: [
                      { name: "To", value: "Supplier <preorders@example.com>" },
                      { name: "cC", value: `Alex Orders <${first.toUpperCase()}>` },
                    ],
                    body: { content: "Never send the complete message" },
                  },
                },
              ],
            };
          }),
        metadata: (id) => {
          if (inputs.removed && address === first)
            return Effect.fail(new BotError({ reason: "gmail" }));
          const row = address === first ? inputs.firstMailbox.find((m) => m.id === id) : undefined;
          return Effect.succeed({
            id,
            thread_id: row?.thread_id ?? "000000ab",
            label_ids: row?.labels ?? ["INBOX"],
            payload: {
              headers:
                address === first
                  ? [
                      ...Object.entries(inputs.headers.get(id) ?? {}).map(([name, value]) => ({
                        name,
                        value,
                      })),
                      { name: "Cc", value: "group@example.com, ".repeat(16) },
                      { name: "CC", value: `Alex Orders <${address.toUpperCase()}>` },
                      { name: "Bcc", value: "private@example.com" },
                    ]
                  : [],
            },
          });
        },
      }),
    }),
    reviewBot: {
      available: Effect.succeed(true),
      assess: ({ prompt, onUsage }) =>
        Effect.gen(function* () {
          prompts.push(prompt);
          yield* inputs.reviewWait;
          if (inputs.fail) return yield* new BotError({ reason: "analysis" });
          onUsage(32);
          if (inputs.skip) return [];
          const finding = {
            index: 0,
            title: prompt.includes("Moved to Monday") ? "Monday release" : "Order due",
            action: inputs.recheckAt ? "Check the promised dispatch" : "Confirm?",
            recheckAt: inputs.recheckAt || null,
            evidence: comparison ? inputs.reply : [],
          };
          return [finding, finding, { ...finding, index: 7 }];
        }),
    },
  };
  // Keep the static profile read on the test clock. Watch checkpoints still use real disk.
  let profiles = yield* bots.read();
  const reload = Effect.gen(function* () {
    profiles = yield* bots.read();
  });
  const make = BotWatches.make().pipe(
    Effect.updateService(DesktopBrowserChannel.DesktopBrowserChannel, (browser) => ({
      ...browser,
      uniiinc: (request) =>
        Effect.sync(() => {
          inputs.requests.push(request);
          switch (request.action.type) {
            case "signIn":
              return "opened" as const;
            case "disconnect":
              return "disconnected" as const;
            case "check":
              return inputs.chatResult;
          }
        }),
    })),
    Effect.provide(DesktopBrowserChannel.layer),
    Effect.provideService(BotStore.BotRegistry, {
      ...bots,
      read: () => Effect.succeed(profiles),
      save: (data) => bots.save(data).pipe(Effect.andThen(reload)),
    }),
    Effect.provideService(GitHubProjects.GitHubProjects, {
      observe: () => Stream.empty,
      detail: () => Effect.die("a watch cannot fetch private item discussions"),
      match: () => Effect.die("a watch cannot filter the viewer’s items"),
      setStatus: () => Effect.die("a watch cannot edit GitHub"),
      read: (url) =>
        Effect.sync(() => {
          assert.isTrue(comparison);
          assert.equal(url, githubProject);
          inputs.boardReads++;
          return project();
        }),
    }),
    Effect.provideService(ProviderInstanceRegistry.ProviderInstanceRegistry, {
      ...registry,
      getInstance: () => Effect.succeed(instance as ProviderInstance),
    }),
  );
  const watches = yield* make;
  yield* watches.start;
  const read = (
    status: BotWatchStatus["status"],
    from = watches,
    ready: (w: BotWatchStatus) => boolean = () => true,
    botId: string = bot.id,
  ) =>
    from.subscribe({ botId }).pipe(
      Stream.map((all) => all[0]),
      Stream.filter((w): w is BotWatchStatus => w?.status === status && ready(w)),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  return { bots, watches, reads, prompts, inputs, read, make, documents, reload };
});

describe("Opt-in bot watches", () => {
  it.effect(
    "keeps mail, history and threads scoped to the retained accounts across edits and restart",
    () =>
      Effect.gen(function* () {
        const { bots, watches, read, make } = yield* fixture();
        yield* watches.change({ ...start, config: { ...config, limit: 0 } });
        const initial = yield* read("watching");
        const ref = { botId: bot.id, watchId: initial.watchId };
        yield* watches.change({ type: "review", ...ref });
        const reviewed = yield* read("watching");
        assert.equal(reviewed.pending, 1);
        yield* TestClock.adjust("1 second");
        const thread = {
          botId: bot.id,
          projectId: ProjectId.make("shop"),
          threadId: ThreadId.make("question"),
          revision: BotStore.scopeRevision(bot),
        };
        const edit = Effect.fn("test.edit")(function* (
          previous: readonly [string, ...string[]],
          accounts: readonly [string, ...string[]],
        ) {
          const original = yield* bots.read();
          const before = original.profiles[0]!;
          const after = { ...bot, gmail: { instanceId, accounts } };
          const watch = { watchId: ref.watchId, previous, accounts };
          const added = yield* watches.prepareMailEdit({
            type: "edit",
            botId: bot.id,
            previous: before,
            next: after,
            watch,
          });
          const threads = BotStore.rebindThreads(original.threads, before, after);
          yield* bots.write.withPermit(
            watches.saveMailEdit(before, after, watch, added, original, {
              ...original,
              profiles: [after],
              threads,
            }),
          );
          return yield* read("watching");
        });
        yield* bots.save({ profiles: [bot], threads: [thread] });
        const extra = "new@example.com";
        const added = yield* edit([first, second], [first, second, extra]);
        assert.equal(added.watchId, initial.watchId);
        assert.equal(added.pending, 1);
        assert.equal(added.details?.waiting, 1);
        assert.equal(added.details?.tokens, 32);
        const bound = yield* bots.binding(thread.threadId, thread.projectId, instanceId);
        assert.notInclude(BotStore.botContext(bound), extra);
        assert.isTrue(yield* Effect.isFailure(edit([first, second], [second])));
        yield* watches.change({ type: "review", ...ref });
        assert.equal((yield* read("watching")).pending, 2);
        const kept = yield* edit([first, second, extra], [second, extra]);
        assert.equal(kept.pending, 1);
        const retained = kept.details?.alerts[0]?.evidence[0];
        assert.equal(retained?.kind === "gmail" && retained.address, second);
        const restarted = yield* make;
        yield* restarted.start;
        const saved = yield* read("watching", restarted);
        assert.deepEqual(saved.details?.config.accounts, [second, extra]);
        const history = yield* restarted.mailHistory(ref);
        assert.deepEqual(
          history.reviews.map((r) => r.mailbox),
          [0],
        );
        assert.isTrue(
          yield* Effect.isFailure(restarted.mailHistory({ ...ref, accounts: [first, second] })),
        );
      }).pipe(Effect.provide(layer)),
  );
  it.effect("separates replay inputs from Gmail decisions and never exposes them to clients", () =>
    Effect.gen(function* () {
      const { watches, read, inputs, prompts } = yield* fixture();
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      inputs.urgent = false;
      yield* watches.change(start);
      const initial = yield* read("watching");
      const ref = { watchId: initial.watchId, botId: bot.id };
      const dir = path.join(stateDir, "gmail-history", ref.watchId);
      const file = (kind: string) => path.join(dir, "2026-12-15." + kind + ".ndjson");
      assert.isTrue(initial.details?.recordInputs);
      yield* watches.change({ type: "recordInputs", enabled: false, ...ref });
      assert.deepEqual(
        (yield* watches.mailHistory(ref)).waiting.map((e) => e.mailbox),
        [0, 1],
      );
      assert.equal(
        (yield* watches.mailHistory({ ...ref, botId: "other" }).pipe(Effect.flip)).reason,
        "scope",
      );
      const scan = yield* fs.readFileString(file("events"));
      assert.include(scan, '"outcome":"sensitive"');
      assert.notInclude(scan, "11111111");
      assert.notInclude(scan, "Question for");
      inputs.skip = true;
      yield* watches.change({ type: "review", ...ref });
      yield* read("watching");
      assert.isFalse(yield* fs.exists(file("replay")));
      const skipped = yield* watches.mailHistory(ref);
      assert.equal(skipped.reviews[0]?.items[0]?.outcome, "skipped");
      assert.equal(skipped.reviews[0]?.mailbox, 0);
      assert.equal(skipped.reviews[0]?.tokens, 32);
      assert.lengthOf(skipped.waiting, 1);
      yield* watches.change({ type: "recordInputs", enabled: true, ...ref });
      inputs.skip = false;
      yield* watches.change({ type: "review", ...ref });
      const reviewed = yield* read("watching");
      const history = yield* watches.mailHistory(ref);
      assert.equal(history.reviews[0]?.mailbox, 1);
      assert.equal(history.reviews[0]?.items[0]?.outcome, "alert");
      const replay = yield* fs.readFileString(file("replay"));
      if ((yield* HostProcess.Platform) !== "win32") {
        assert.equal((yield* fs.stat(dir)).mode & 0o777, 0o700);
        assert.equal((yield* fs.stat(file("replay"))).mode & 0o777, 0o600);
      }
      const snapshot = yield* decodeReplay(replay);
      assert.equal(snapshot.prompt, prompts[1]);
      assert.notInclude(snapshot.prompt, first);
      assert.isNotEmpty(snapshot.alerts);
      assert.notInclude(yield* fs.readFileString(file("reviews")), "Question for");
      assert.notInclude(
        yield* fs.readFileString(path.join(stateDir, "bot-watches.json")),
        "Question for",
      );
      assert.notInclude(JSON.stringify({ reviewed, history }), "Question for");
      assert.notProperty(history.reviews[0]!, "modelSelection");
      assert.notProperty(history.reviews[0]!.items[0]!, "threadId");
      const { topic, version } = reviewed.details!.alerts[0]!;
      for (const done of [true, false])
        yield* watches.change({ type: "resolve", ...ref, topic, version, done });
      const events = yield* fs.readFileString(file("events"));
      assert.include(events, '"type":"handled"');
      assert.include(events, '"type":"reopened"');
      assert.include(events, version);
      assert.include(yield* fs.readFileString(file("reviews")), version);
      yield* watches.change({ type: "pause", paused: true, ...ref });
      yield* watches.change({ type: "pause", paused: false, ...ref });
      yield* read("watching");
      const started = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      inputs.reviewWait = Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Deferred.await(finish)),
      );
      inputs.recheckAt = "not a date";
      yield* watches.change({ type: "review", ...ref });
      yield* Deferred.await(started);
      yield* watches.change({ type: "recordInputs", enabled: false, ...ref });
      yield* Deferred.succeed(finish, undefined);
      assert.isFalse((yield* read("watching")).details?.recordInputs);
      assert.equal((yield* watches.mailHistory(ref)).reviews[0]?.items[0]?.outcome, "invalid");
      inputs.fail = true;
      yield* watches.change({ type: "review", ...ref });
      yield* read("analysis");
      const failed = yield* watches.mailHistory(ref);
      assert.equal(failed.reviews[0]?.items[0]?.outcome, "failed");
      assert.lengthOf(failed.waiting, 1);
      assert.equal(yield* fs.readFileString(file("replay")), replay);
      yield* watches.change({ type: "stop", ...ref });
      assert.isFalse(yield* fs.exists(dir));
      assert.isTrue(yield* Effect.isFailure(watches.mailHistory(ref)));
    }).pipe(Effect.provide(layer)),
  );
  it.effect("expires both kinds of history after 90 UTC dates, even on a paused watch", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const { make, ref, read } = yield* Effect.scoped(
        Effect.gen(function* () {
          const { watches, read, make, inputs } = yield* fixture();
          inputs.urgent = false;
          yield* watches.change(start);
          const { watchId } = yield* read("watching");
          const ref = { watchId, botId: bot.id };
          yield* watches.change({ type: "review", ...ref });
          yield* read("watching");
          yield* watches.change({ type: "recordInputs", enabled: false, ...ref });
          yield* watches.change({ type: "pause", paused: true, ...ref });
          return { make, ref, read };
        }),
      );
      const dir = path.join(stateDir, "gmail-history", ref.watchId);
      yield* TestClock.adjust("89 days");
      const old = path.join(dir, "2026-12-14.replay.ndjson");
      yield* fs.writeFileString(old, "expired before restart");
      const expired = yield* Deferred.make<void>();
      let remaining = 3;
      const watches = yield* make.pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          remove: (file, options) =>
            fs
              .remove(file, options)
              .pipe(
                Effect.tap(() =>
                  path.dirname(file) === dir && file !== old && --remaining === 0
                    ? Deferred.succeed(expired, undefined)
                    : Effect.void,
                ),
              ),
        }),
      );
      yield* watches.start;
      assert.isFalse((yield* read("paused", watches)).details?.recordInputs);
      assert.isFalse(yield* fs.exists(old));
      assert.lengthOf((yield* watches.mailHistory(ref)).reviews, 1);
      assert.lengthOf(yield* fs.readDirectory(dir), 3);
      yield* TestClock.adjust("1 day");
      yield* Deferred.await(expired);
      assert.isEmpty((yield* watches.mailHistory(ref)).reviews);
      assert.isEmpty(yield* fs.readDirectory(dir));
    }).pipe(Effect.provide(layer)),
  );
  it.effect("shares a board across bots without changing an inbox or another project's watch", () =>
    Effect.gen(function* () {
      const { watches, bots, read, reload, prompts } = yield* fixture(true);
      const team: BotStore.Profile = {
        id: "team",
        name: "Team",
        slack: { target: "C00000001", modelSelection: config.modelSelection, locale: "en" },
        slackState: {
          identity: "slack-team",
          since: now,
          through: now,
          seen: [],
          alerts: [
            {
              topic: "C00000001:1797300000.000000",
              timestamp: "1797300000.000000",
              source: "Team",
              url: "https://example.slack.com/archives/C00000001/p1797300000000000",
              title: "Rollout checklist",
              action: "Confirm #42 for the Slack team",
              done: false,
            },
            {
              topic: "C00000001:1797300001.000000",
              timestamp: "1797300001.000000",
              source: "Team",
              url: "https://example.slack.com/archives/C00000001/p1797300001000000",
              title: "Rollout checklist",
              action: "Handled Slack request #42",
              done: true,
            },
          ],
        },
      };
      const profiles = [bot, team];
      const boardId = projectBoardId(githubProject);
      const board = { id: boardId, name: "Release", githubProject, botIds: [bot.id, team.id] };
      const otherUrl = "https://github.com/orgs/example/projects/7";
      const other = {
        ...board,
        id: projectBoardId(otherUrl),
        githubProject: otherUrl,
        botIds: [bot.id],
      };
      const members = Effect.fn("test.members")(function* (botIds: string[]) {
        yield* bots.save({ profiles, threads: [], boards: [{ ...board, botIds }, other] });
        yield* reload;
        yield* watches.configure(bot, boardId);
      });
      yield* members(board.botIds);
      yield* watches.change({ ...start, config: { ...config, limit: 0 } });
      const inbox = yield* read("watching");
      const project = { ...projectConfig, boardId };
      yield* watches.change({ ...start, config: project });
      yield* watches.change({
        ...start,
        config: { ...project, approvalId: "elsewhere", boardId: other.id, githubProject: otherUrl },
      });
      const slack = { ...project, projects: [], approvalId: "slack", includeSlack: true };
      assert.equal(
        (yield* watches.change({ type: "start", botId: bot.id, config: slack }).pipe(Effect.flip))
          .reason,
        "scope",
      );
      yield* watches.change({ type: "start", botId: team.id, config: slack });
      const snapshot = () =>
        watches.subscribe({ boardId }).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      const watch: BotWatchStatus | undefined = yield* watches
        .subscribe({ boardId, botId: team.id })
        .pipe(
          Stream.map((rows) => rows[0]),
          Stream.filter((w) => w?.status === "watching"),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
      assert.deepEqual(
        watch?.details?.alerts[0]?.evidence.map((e) => e.kind),
        ["issue", "slack"],
      );
      assert.include(prompts[0]!, "Confirm #42 for the Slack team");
      assert.notInclude(prompts[0]!, "Handled Slack request");
      const all = () => watches.subscribe({}).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.lengthOf(yield* all(), 4);
      assert.lengthOf(yield* snapshot(), 2);
      assert.equal((yield* read("watching")).watchId, inbox.watchId);
      yield* members([team.id]);
      assert.deepEqual(
        (yield* snapshot()).map((w) => w.botId),
        [team.id],
      );
      assert.equal((yield* watches.change(feed("private")).pipe(Effect.flip)).reason, "scope");
      assert.lengthOf(yield* all(), 3);
      yield* members(board.botIds);
      assert.equal((yield* snapshot()).find((w) => w.botId === bot.id)?.status, "paused");
      assert.equal((yield* all()).find((w) => w.boardId === other.id)?.status, "sources");
      assert.equal((yield* read("watching")).watchId, inbox.watchId);
      assert.lengthOf(prompts, 1);
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "reads only the opted-in mailbox's linked meeting notes and rechecks the grant in its thread",
    () =>
      Effect.gen(function* () {
        const { bots, watches, inputs, prompts, read, documents } = yield* fixture(false, linked);
        inputs.sender = "Gemini <gemini-notes@google.com>";
        yield* watches.change(start);
        const initial = yield* read("watching");
        assert.include(prompts[0]!, `Confirm #42 for ${first}`);
        assert.notInclude(prompts[0]!, "Private email body");
        const source = initial.details!.alerts[0]!.evidence[0];
        assert.equal(source.kind, "gmail");
        if (source.kind !== "gmail") return;
        assert.deepEqual(source.documents, [{ id: "1RolloutNotes42", title: inputs.title }]);
        assert.notInclude(JSON.stringify(initial), "Confirm #42");
        yield* watches.change({ type: "review", botId: bot.id, watchId: initial.watchId });
        yield* read("watching");
        assert.notInclude(prompts[1]!, "Confirm #42");
        assert.deepEqual(documents, [`${first}/1RolloutNotes42`]);

        const threadId = ThreadId.make("personal-bot-linked-notes");
        const projectId = ProjectId.make("mail");
        const binding = {
          threadId,
          projectId,
          botId: bot.id,
          mailbox: first,
          revision: BotStore.scopeRevision(bot),
        };
        yield* bots.save({ profiles: [{ ...bot, drive: linked }], threads: [binding] });
        const message = {
          threadId,
          projectId,
          instanceId,
          messageId: source.messageId,
          address: first,
        };
        assert.lengthOf((yield* watches.readLinkedDocs(message)).documents, 1);
        assert.equal(
          (yield* watches.readLinkedDocs({ ...message, address: second }).pipe(Effect.flip)).reason,
          "scope",
        );
        inputs.title = "Unrelated file";
        assert.isEmpty((yield* watches.readLinkedDocs(message)).documents);
        inputs.replacement = true;
        assert.equal((yield* watches.readLinkedDocs(message).pipe(Effect.flip)).reason, "drive");
        yield* bots.save({ profiles: [bot], threads: [binding] });
        assert.equal((yield* watches.readLinkedDocs(message).pipe(Effect.flip)).reason, "scope");
        assert.lengthOf(documents, 2);
      }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "waits without a model across restarts, verifies only the original mail, then raises a finding",
    () =>
      Effect.gen(function* () {
        const { make, read, inputs, prompts, bots } = yield* Effect.scoped(
          Effect.gen(function* () {
            const f = yield* fixture();
            f.inputs.recheckAt = "2026-12-15T11:15:00+09:00";
            yield* f.watches.change({ ...start, config: { ...config, accounts: [first] } });
            const waiting = yield* f.read("watching");
            assert.equal(waiting.pending, 0);
            assert.equal(waiting.details?.waiting, 0);
            assert.equal(waiting.details?.followUps?.[0]?.at, now + 15 * 60_000);
            assert.equal(waiting.details?.followUps?.length, 1);
            return f;
          }),
        );
        yield* TestClock.adjust("14 minutes");
        const restarted = yield* make;
        yield* restarted.start;
        yield* read("watching", restarted);
        inputs.recheckAt = "";
        assert.lengthOf(prompts, 1);
        assert.include(prompts[0]!, '"language":"en"');
        const settings = yield* ServerSettings.ServerSettingsService;
        yield* settings.updateSettings({ botReviewLanguage: "ja" });
        assert.equal(inputs.threadReads, 0);
        yield* TestClock.adjust("1 minute");
        const ready = yield* read("watching", restarted, (w) => w.pending === 1);
        const history = yield* restarted.mailHistory({ botId: bot.id, watchId: ready.watchId });
        assert.deepEqual(
          history.reviews.map((review) => review.items[0]?.outcome),
          ["alert", "follow-up"],
        );
        assert.equal(history.reviews[1]?.items[0]?.dueAt, now + 15 * 60_000);
        assert.equal(ready.pending, 1);
        assert.deepEqual(ready.details?.followUps, []);
        assert.equal(ready.details?.automatic, 2);
        assert.lengthOf(prompts, 2);
        assert.include(prompts[1]!, '"language":"ja"');
        assert.equal(ready.details?.config.locale, "en");
        assert.include(prompts[1]!, "Check the promised dispatch");
        assert.include(prompts[1]!, "Expected dispatch");
        assert.include(prompts[1]!, '"recipientRole":"cc"');
        assert.include(prompts[1]!, '"recipientName":"Alex Orders"');
        assert.notInclude(prompts[1]!, "Never send the complete message");
        assert.equal(inputs.threadReads, 1);
        assert.deepEqual((yield* bots.read()).threads, []);
      }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "drops obsolete follow-ups without AI when a newer message exists or a user cancels",
    () =>
      Effect.gen(function* () {
        const { watches, read, inputs, prompts } = yield* fixture();
        inputs.recheckAt = "2026-12-15T02:20:00Z";
        yield* watches.change(start);
        const initial = yield* read("watching");
        yield* TestClock.adjust("3 minutes");
        const current = yield* read("watching", watches, (w) => w.details?.automatic === 2);
        const plans = current.details!.followUps!;
        assert.lengthOf(plans, 2);
        const cancel = {
          type: "cancelFollowUp",
          botId: bot.id,
          watchId: initial.watchId,
          id: plans[1]!.id,
        } as const;
        yield* watches.change(cancel);
        yield* read("watching");
        assert.equal((yield* watches.change(cancel).pipe(Effect.flip)).reason, "watch");
        inputs.latestId = "aadcdef1";
        yield* TestClock.adjust("11 minutes");
        yield* read(
          "watching",
          watches,
          (w) =>
            w.details?.checkedAt === DateTime.formatIso(DateTime.makeUnsafe(now + 14 * 60_000)),
        );
        yield* TestClock.adjust("6 minutes");
        const result = yield* read("watching", watches, (w) => !w.details?.followUps?.length);
        assert.lengthOf(prompts, 2);
        assert.equal(result.pending, 0);
        assert.deepEqual(result.details?.followUps, []);
        assert.equal(inputs.threadReads, 1);
      }).pipe(Effect.provide(layer)),
  );
  it.effect("revisits unchanged issues with a live snapshot, then retires the plan on close", () =>
    Effect.gen(function* () {
      const { watches, read, inputs, prompts } = yield* fixture(true);
      inputs.recheckAt = "2026-12-15T02:15:00Z";
      yield* watches.change({ ...start, config: projectConfig });
      const current = feed("Dispatch promised");
      yield* watches.change(current);
      const initial = yield* read("watching");
      assert.equal(initial.details?.followUps?.[0]?.source.kind, "issue");
      yield* TestClock.adjust("7 minutes");
      yield* watches.change(current);
      yield* TestClock.adjust("3 minutes");
      yield* read(
        "watching",
        watches,
        (w) => w.details?.checkedAt === DateTime.formatIso(DateTime.makeUnsafe(now + 10 * 60_000)),
      );
      yield* watches.change(current);
      assert.lengthOf(prompts, 1);
      inputs.recheckAt = "2026-12-15T03:30:00Z";
      yield* TestClock.adjust("5 minutes");
      const result = yield* read("watching", watches, (w) => w.details?.automatic === 2);
      assert.lengthOf(prompts, 2);
      assert.include(prompts[1]!, "Check the promised dispatch");
      assert.notEqual(result.details?.followUps?.[0]?.id, initial.details?.followUps?.[0]?.id);
      assert.equal(result.details?.followUps?.length, 1);
      inputs.closed = true;
      yield* watches.change({ type: "review", watchId: initial.watchId, botId: bot.id });
      assert.deepEqual((yield* read("watching")).details?.followUps, []);
      assert.lengthOf(prompts, 2);
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "requires the exact approved T3 environment, expires offline input and reacts to new evidence on an unchanged board",
    () =>
      Effect.gen(function* () {
        const { watches, read, inputs, reads, prompts } = yield* fixture(true);
        yield* watches.change({ ...start, config: projectConfig });
        yield* read("sources");
        const initial = feed("Friday release");
        const ref = { watchId: initial.watchId, botId: bot.id };
        assert.equal(
          (yield* watches
            .change(feed("Wrong project", EnvironmentId.make("pro")))
            .pipe(Effect.flip)).reason,
          "scope",
        );
        assert.equal(inputs.boardReads, 0);
        yield* watches.change(initial);
        const result = yield* read("watching");
        const finding = result.details!.alerts[0]!;
        assert.deepEqual(
          finding.evidence.map((e) => e.kind),
          ["issue", "thread"],
        );
        assert.lengthOf(prompts, 1);
        assert.include(prompts[0]!, "Friday release");
        assert.notInclude(prompts[0]!, "Unrelated notes");
        yield* watches.change({
          type: "resolve",
          ...ref,
          topic: finding.topic,
          version: finding.version,
          done: true,
        });
        yield* TestClock.adjust("10 minutes");
        assert.equal((yield* read("sources")).pending, 0);
        assert.equal(inputs.boardReads, 1);
        yield* watches.change(initial);
        assert.equal((yield* read("watching")).pending, 0);
        assert.lengthOf(prompts, 1);
        yield* watches.change(feed("Friday release as planned"));
        yield* watches.change({ type: "review", ...ref });
        assert.equal((yield* read("watching")).pending, 0);
        assert.include(prompts[1]!, `"handled":true`);
        yield* watches.change(feed("Moved to Monday"));
        yield* TestClock.adjust("6 minutes");
        const changed: readonly BotWatchStatus[] = yield* watches.subscribe({ botId: bot.id }).pipe(
          Stream.filter((all) => all[0]?.pending === 1),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
        assert.equal(changed[0]?.details?.alerts[0]?.topic, finding.topic);
        assert.lengthOf(prompts, 3);
        assert.include(prompts[2]!, "Moved to Monday");
        assert.include(prompts[2]!, `"handled":true`);
        assert.deepEqual(reads, []);
        inputs.closed = true;
        yield* watches.change({ type: "review", ...ref });
        assert.equal((yield* read("watching")).pending, 0);
        assert.lengthOf(prompts, 3);
        yield* watches.change({ type: "pause", ...ref, paused: true });
        assert.equal((yield* watches.change(initial).pipe(Effect.flip)).reason, "scope");
      }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "limits project threads to the documents cited in their own finding until disabled",
    () =>
      Effect.gen(function* () {
        const { watches, read, inputs, bots, prompts } = yield* fixture(true);
        inputs.sender = "Gemini <gemini-notes@google.com>";
        inputs.reply = [0, 1];
        const config = { ...projectConfig, accounts: [first] } as const;
        const ref = { watchId: config.approvalId, botId: bot.id };
        yield* watches.change({ ...start, config });
        yield* watches.change({ type: "drive", ...ref, drive: linked });
        yield* watches.change(feed("Rollout notes"));
        const initial = yield* read("watching");
        const finding = initial.details!.alerts[0]!;
        const source = finding.evidence.find((e) => e.kind === "gmail");
        assert.equal(source?.kind, "gmail");
        if (source?.kind !== "gmail") return;
        assert.deepEqual(source.documents, [{ id: "1RolloutNotes42", title: inputs.title }]);
        assert.include(prompts[0]!, '"linkedDocs"');
        assert.notInclude(prompts[0]!, "Private email body");
        const profile = { id: bot.id, name: bot.name, githubProject };
        const binding = {
          threadId: ThreadId.make("personal-bot-project-insight"),
          projectId: projectSource.projectId,
          botId: bot.id,
          revision: BotStore.scopeRevision(profile),
          insightTopic: finding.topic,
          insightVersion: finding.version,
          issueUrl: "https://github.com/example/release/issues/42",
        };
        yield* bots.save({ profiles: [profile], threads: [binding] });
        const message = {
          threadId: binding.threadId,
          projectId: binding.projectId,
          instanceId,
          address: first,
          messageId: source.messageId,
        };
        assert.lengthOf((yield* watches.readLinkedDocs(message)).documents, 1);
        assert.equal(
          (yield* watches.readLinkedDocs({ ...message, messageId: "11111111" }).pipe(Effect.flip))
            .reason,
          "scope",
        );
        yield* watches.change({ type: "drive", ...ref, drive: null });
        assert.equal((yield* watches.readLinkedDocs(message).pipe(Effect.flip)).reason, "scope");
      }).pipe(Effect.provide(layer)),
  );
  it.effect("isolates project mail by account and rejects invented evidence references", () =>
    Effect.gen(function* () {
      const { watches, read, inputs, reads, prompts } = yield* fixture(true);
      const config = { ...projectConfig, accounts: [first, second] } as const;
      const ref = { watchId: config.approvalId, botId: bot.id };
      inputs.reply = [0, 1];
      yield* watches.change({ ...start, config });
      assert.deepEqual(reads, []);
      yield* watches.change(feed("Rollout notes"));
      const firstReview = yield* read("watching");
      assert.deepEqual(
        firstReview.details!.alerts[0]!.evidence.map((e) => e.kind),
        ["issue", "thread", "gmail"],
      );
      assert.equal(firstReview.details?.waiting, 1);
      assert.include(prompts[0]!, first);
      assert.include(prompts[0]!, '"recipientRole":"sender"');
      assert.include(prompts[0]!, '"recipientRole":"cc"');
      assert.include(prompts[0]!, '"recipientName":"Alex Orders"');
      assert.notInclude(prompts[0]!, second);
      inputs.reply = [0, 77];
      yield* watches.change({ type: "review", ...ref });
      assert.equal((yield* read("watching")).pending, 1);
      assert.lengthOf(prompts, 2);
      assert.include(prompts[1]!, second);
      assert.notInclude(prompts[1]!, first);
      yield* watches.change({ type: "review", ...ref });
      assert.equal((yield* read("watching")).pending, 1);
      assert.include(prompts[2]!, first);
      assert.notInclude(reads, unused);
    }).pipe(Effect.provide(layer)),
  );
  it.effect("limits UNIIINC checks to authenticated notifications in a connected mailbox", () =>
    Effect.gen(function* () {
      const { watches, read, inputs, prompts } = yield* fixture();
      const threadId = "3bede5a2-2abc-4c21-82ee-a951d1cab5f0";
      const link = (url: string) => {
        const payload = Buffer.from(JSON.stringify({ hst: "eg2.knock.app", url })).toString(
          "base64url",
        );
        return "https://eg2.knock.app/t/test." + payload + ".test";
      };
      const notice = (url: string) =>
        [
          "UNIIINC. (https://example.org)",
          "Team さん",
          "",
          "営業部 から メッセージ が届きました。",
          "",
          "来週の\n面談は？",
          "",
          "メッセージをみる",
          "(" + link(url) + ")",
          "",
          "本メールは送信専用です。",
        ].join("\r\n");
      inputs.subject = "営業部さんからメッセージが届きました";
      const headers = {
        From: '"UNIIINC." <noreply@uniiinc.app>',
        Subject: inputs.subject,
        "Authentication-Results": "mx.google.com; dkim=fail; dmarc=fail",
      };
      inputs.headers.set("123456ab", headers);
      inputs.notification = notice("https://uniiinc.app/maker/chat/?threadId=" + threadId);
      yield* watches.change({ ...start, config: { ...config, accounts: [first], limit: 0 } });
      const { watchId } = yield* read("watching");
      const ref = { botId: bot.id, watchId };
      yield* watches.change({ type: "review", ...ref });
      yield* read("watching");
      yield* TestClock.adjust("1 minute");
      const pending = yield* read("watching", watches, (w) => !!w.details?.uniiinc);
      assert.deepEqual(pending.details?.uniiinc, [{ address: first, status: "off" }]);
      const connect = { ...ref, type: "uniiinc", address: first, enabled: true } as const;
      assert.isTrue(
        Option.isNone(yield* Effect.option(watches.change({ ...connect, address: second }))),
      );
      assert.isEmpty(inputs.requests);
      yield* watches.change(connect);
      assert.equal((yield* read("watching")).pending, 1);
      assert.deepEqual(
        inputs.requests.map((r) => r.action.type),
        ["signIn"],
      );
      headers["Authentication-Results"] =
        "mx.google.com; dkim=pass header.i=@uniiinc.app header.s=s; dmarc=pass (p=NONE) header.from=uniiinc.app";
      const original = inputs.notification;
      inputs.notification = notice(
        "https://uniiinc.app.example.org/maker/chat?threadId=" + threadId,
      );
      yield* watches.change(connect);
      assert.equal((yield* read("watching")).pending, 1);
      assert.deepEqual(
        inputs.requests.map((r) => r.action.type),
        ["signIn", "signIn"],
      );
      inputs.notification = original;
      yield* watches.change(connect);
      assert.equal((yield* read("watching")).pending, 1);
      assert.deepEqual(inputs.requests.at(-1)?.action, {
        type: "check",
        threadId,
        fingerprint: uniiincFingerprint("営業部", "来週の面談は？"),
        receivedAt: now,
      });
      const next = Effect.gen(function* () {
        yield* TestClock.adjust("5 minutes");
        const at = DateTime.formatIso(yield* DateTime.now);
        return yield* read("watching", watches, (w) => w.details?.checkedAt === at);
      });
      inputs.chatResult = "answered";
      const done = yield* next;
      assert.equal(done.pending, 0);
      const { topic, version } = done.details!.alerts[0]!;
      yield* watches.change({ ...ref, type: "resolve", topic, version, done: false });
      inputs.chatResult = "signedOut";
      const reopened = yield* next;
      assert.equal(reopened.pending, 1);
      assert.deepEqual(reopened.details?.uniiinc, [{ address: first, status: "signIn" }]);
      assert.include(inputs.requests.at(-1)?.action, { reopenedAt: now + 360_000 });
      yield* watches.change({ ...connect, enabled: false });
      yield* read("watching");
      assert.equal(inputs.requests.at(-1)?.action.type, "disconnect");
      assert.lengthOf(prompts, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("matches an authenticated UNIIINC reply copied to a separately watched mailbox", () =>
    Effect.gen(function* () {
      const { watches, read, inputs, prompts, bots, reload, reads } = yield* fixture();
      const member = { ...bot, id: "member", name: "Member" };
      yield* bots.save({ profiles: [bot, member], threads: [] });
      yield* reload;
      const chat = "3bede5a2-2abc-4c21-82ee-a951d1cab5f0";
      const subject = (sender: string) => sender + "さんからメッセージが届きました";
      const body = (recipient: string, sender: string, text: string, id = chat) =>
        [
          "UNIIINC. (https://uniiinc.app/)",
          recipient + "さん",
          "",
          sender + " から メッセージ が届きました。",
          "",
          text,
          "",
          "メッセージをみる",
          "(https://uniiinc.app/maker/chat/?threadId=" + id + ")",
          "",
          "本メールは送信専用です。",
        ].join("\n");
      inputs.sender = '"UNIIINC." noreply@uniiinc.app';
      const headers = (to: string, title: string, at: number) => ({
        From: '"UNIIINC." <noreply@uniiinc.app>',
        To: to,
        Subject: title,
        Date: DateTime.formatIso(DateTime.makeUnsafe(at)),
        "Authentication-Results":
          "mx.google.com; dkim=pass header.i=@uniiinc.app header.s=s; dmarc=pass header.from=uniiinc.app",
      });
      inputs.subject = subject("営業部");
      inputs.notification = body("自社 ", "営業部", "ご都合は？");
      inputs.headers.set("123456ab", headers(first, inputs.subject, now));
      const copy = (id: string, sender: string, at: number, text: string, thread = chat) => {
        const title = subject(sender);
        inputs.copies.unshift({
          id,
          email_ts: String(at),
          subject: title,
          body: body("", sender, text, thread),
        });
        const values = headers(second, title, at);
        inputs.headers.set(id, values);
        return values;
      };
      copy("00000001", "営業部", now, "ご都合は？");
      const watch = (botId: string, address: string) =>
        watches.change({
          type: "start",
          botId,
          config: { ...config, accounts: [address], limit: 0 },
        });
      yield* watch(member.id, second);
      yield* read("watching", watches, undefined, member.id);
      yield* watch(bot.id, first);
      const { watchId } = yield* read("watching");
      const ref = { botId: bot.id, watchId };
      yield* watches.change({ ...ref, type: "review" });
      const original = (yield* read("watching")).details!.alerts[0]!;
      const minute = Effect.gen(function* () {
        yield* TestClock.adjust("1 minute");
        const at = DateTime.formatIso(yield* DateTime.now);
        const checked = (w: BotWatchStatus) => w.details?.checkedAt === at;
        yield* read("watching", watches, checked, member.id);
        return yield* read("watching", watches, checked);
      });
      const advance = Effect.gen(function* () {
        yield* minute;
        yield* minute;
        return yield* minute;
      });
      copy("00000002", "自社", now + 1000, "別件です", "fa017be4-379a-4d62-9803-cb29b6e2b467");
      copy("00000003", "自社", now + 2000, "未確認")["Authentication-Results"] =
        "mx.google.com; dkim=fail";
      assert.equal((yield* advance).pending, 1);
      copy("00000004", "自社", now + 181000, "来週お願いします");
      assert.equal((yield* advance).pending, 0);
      yield* watches.change({
        type: "resolve",
        ...ref,
        topic: original.topic,
        version: original.version,
        done: false,
      });
      assert.equal((yield* advance).pending, 1);
      copy("00000005", "自社", now + 541000, "追記です");
      assert.equal((yield* advance).pending, 0);
      assert.isEmpty(inputs.requests);
      assert.lengthOf(prompts, 1);
      assert.notInclude(prompts[0]!, second);
      assert.notInclude(reads, unused);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("only a later sent reply closes a Gmail finding in the matching mailbox", () =>
    Effect.gen(function* () {
      const { watches, read, inputs, prompts } = yield* fixture();
      yield* watches.change({ ...start, config: { ...config, limit: 0 } });
      const { watchId } = yield* read("watching");
      const ref = { botId: bot.id, watchId };
      const review = Effect.gen(function* () {
        yield* watches.change({ type: "review", ...ref });
        return yield* read("watching");
      });
      const original = (yield* review).details!.alerts[0]!;
      assert.equal((yield* review).pending, 2);
      const next = Effect.gen(function* () {
        yield* TestClock.adjust("1 minute");
        const at = DateTime.formatIso(yield* DateTime.now);
        return yield* read("watching", watches, (w) => w.details?.checkedAt === at);
      });
      inputs.firstMailbox = [
        { id: "beef0001", labels: ["DRAFT"], email_ts: String(now + 10_000) },
        { id: "beef0002", labels: ["SENT"], email_ts: String(now - 10_000) },
      ];
      assert.equal((yield* next).pending, 2);
      inputs.firstMailbox = [{ id: "beef0003", labels: ["SENT"], email_ts: String(now + 70_000) }];
      const closed = yield* next;
      assert.equal(closed.pending, 1);
      assert.deepEqual(
        closed.details!.alerts.find((a) => a.done),
        { ...original, done: true },
      );
      assert.lengthOf(prompts, 2);
      yield* watches.change({
        type: "resolve",
        ...ref,
        topic: original.topic,
        version: original.version,
        done: false,
      });
      assert.equal((yield* next).pending, 2);
      inputs.firstMailbox = [
        { id: "beef0005", labels: ["INBOX"], email_ts: String(now + 210_000) },
        { id: "beef0004", labels: ["SENT"], email_ts: String(now + 200_000) },
      ];
      const updated = yield* next;
      assert.equal(updated.pending, 1);
      assert.equal(updated.details?.waiting, 1);
      const reviewed = yield* review;
      assert.equal(reviewed.pending, 2);
      const fresh = reviewed.details!.alerts.find((a) => a.topic === original.topic);
      assert.notEqual(fresh?.version, original.version);
      assert.include(prompts[2]!, '"handled":true');
      assert.equal((yield* next).pending, 2);
      assert.lengthOf(prompts, 3);
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "matches split Gmail replies without retiring a parallel request to the same person",
    () =>
      Effect.gen(function* () {
        const { watches, read, inputs, prompts } = yield* fixture();
        const contact = "advisor@example.org";
        inputs.headers.set("123456ab", {
          From: "Advisor <advisor@example.org>",
          "Message-ID": "<finance-1@example.org>",
          Subject: "融資の件（案件番号：BK-18264）",
        });
        yield* watches.change({ ...start, config: { ...config, accounts: [first], limit: 0 } });
        const { watchId } = yield* read("watching");
        const ref = { botId: bot.id, watchId };
        const review = Effect.gen(function* () {
          yield* watches.change({ type: "review", ...ref });
          return yield* read("watching");
        });
        const original = (yield* review).details!.alerts[0]!;
        inputs.headers.set("beef0010", {
          From: "Service <noreply@example.org>",
          "Reply-To": contact,
          Subject: "別件のお知らせ（案件番号：BK-18265）",
        });
        inputs.firstMailbox = [
          { id: "beef0010", thread_id: "beef0010", labels: ["INBOX"], email_ts: String(now) },
        ];
        assert.equal((yield* review).pending, 2);
        const send = Effect.fn("test.send")(function* (id: string, subject: string, to = contact) {
          inputs.firstMailbox = [
            {
              id,
              thread_id: id,
              subject,
              to: [to],
              labels: ["SENT"],
              email_ts: String(DateTime.toEpochMillis(yield* DateTime.now) + 1),
            },
          ];
          yield* TestClock.adjust("1 minute");
          const at = DateTime.formatIso(yield* DateTime.now);
          return yield* read("watching", watches, (w) => w.details?.checkedAt === at);
        });
        assert.equal((yield* send("beef0011", "書類のご送付")).pending, 2);
        assert.equal(
          (yield* send("beef0012", "案件番号：BK-18265の回答", "other@example.org")).pending,
          2,
        );
        assert.equal((yield* send("beef0013", "案件番号：BK-182650の回答")).pending, 2);
        assert.equal((yield* send("beef0016", "BK-18265-Aの回答")).pending, 2);
        assert.equal((yield* send("beef0017", "BK-18265の資料送付依頼")).pending, 2);
        assert.equal((yield* send("beef0018", "Fwd: 案件番号：BK-18265の回答")).pending, 2);
        const answered = yield* send("beef0014", "案件番号：BK-18265の回答");
        assert.equal(answered.pending, 1);
        assert.equal(answered.details?.alerts.find((a) => !a.done)?.topic, original.topic);
        inputs.headers.set("beef0015", { "In-Reply-To": "<finance-1@example.org>" });
        assert.equal((yield* send("beef0015", "最新の試算表を添付します")).pending, 0);
        assert.lengthOf(prompts, 2);
      }).pipe(Effect.provide(layer)),
  );
  it.effect("keeps equal Gmail IDs in separate reviews and narrowed findings across restarts", () =>
    Effect.gen(function* () {
      const { watches, bots, reads, prompts, read, make } = yield* fixture();
      assert.deepEqual(reads, []);
      assert.equal(
        (yield* watches
          .change({ ...start, config: { ...config, accounts: ["other@example.com"] } })
          .pipe(Effect.flip)).reason,
        "scope",
      );
      assert.deepEqual(reads, []);
      yield* watches.change(start);
      const initial = yield* read("watching");
      const ref = { botId: bot.id, watchId: initial.watchId };
      assert.equal(initial.details?.waiting, 1);
      assert.equal(initial.details?.automatic, 1);
      assert.lengthOf(prompts, 1);
      assert.include(prompts[0]!, `"recipient":"${first}"`);
      assert.include(prompts[0]!, '"recipientName":"Alex Orders"');
      assert.include(prompts[0]!, '"recipientRole":"cc"');
      assert.include(prompts[0]!, '"to":"Supplier <preorders@example.com>"');
      assert.include(prompts[0]!, '"cc":"group@example.com');
      assert.notInclude(prompts[0]!, first.toUpperCase());
      assert.notInclude(prompts[0]!, "private@example.com");
      assert.notInclude(JSON.stringify(initial), "group@example.com");
      assert.notInclude(prompts[0]!, second);
      assert.notInclude(prompts[0]!, "123456");
      yield* watches.change({ type: "review", ...ref });
      const reviewed = yield* read("watching");
      assert.lengthOf(prompts, 2);
      assert.include(prompts[1]!, `"recipient":"${second}"`);
      assert.include(prompts[1]!, '"recipientRole":"to"');
      assert.include(prompts[1]!, '"recipientName":"Riley Returns"');
      assert.notInclude(prompts[1]!, "Alex Orders");
      assert.notInclude(prompts[1]!, first);
      assert.equal(reviewed.pending, 2);
      assert.equal(reviewed.details?.tokens, 64);
      assert.equal(reviewed.details?.automatic, 1);
      const [a, b] = reviewed.details!.alerts;
      assert.notEqual(a!.topic, b!.topic);
      assert.notEqual(a!.version, b!.version);
      assert.notInclude(reads, unused);
      assert.deepEqual((yield* bots.read()).threads, []);
      const summary = yield* watches
        .subscribe({})
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.notProperty(summary[0]!, "details");
      yield* watches.change({
        type: "resolve",
        ...ref,
        topic: a!.topic,
        version: a!.version,
        done: true,
      });
      yield* watches.change({ type: "pause", ...ref, paused: true });
      const before = reads.length;
      const restarted = yield* make;
      yield* restarted.start;
      const paused = yield* read("paused", restarted);
      assert.equal(paused.pending, 1);
      assert.equal(reads.length, before);
      yield* restarted.change({ type: "stop", ...ref });
      assert.equal(
        (yield* restarted.change({ type: "review", ...ref }).pipe(Effect.flip)).reason,
        "watch",
      );
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "leaves unselected, paused and reconnected identities unread even for a manual review",
    () =>
      Effect.gen(function* () {
        const { watches, inputs, reads, prompts, read } = yield* fixture();
        yield* watches.change({ ...start, config: { ...config, limit: 0 } });
        const state = yield* read("watching");
        const ref = { botId: bot.id, watchId: state.watchId };
        assert.equal(state.details?.waiting, 2);
        assert.lengthOf(prompts, 0);
        inputs.changed = first;
        inputs.recheckAt = "2026-12-15T03:00:00Z";
        reads.length = 0;
        yield* watches.change({ type: "review", ...ref });
        const result = yield* read("gmail");
        assert.deepEqual(result.details?.unavailable, [first]);
        assert.deepEqual(result.details?.followUps, []);
        assert.equal(result.pending, 0);
        assert.deepEqual(reads, [second]);
        assert.lengthOf(prompts, 1);
        assert.include(prompts[0]!, second);
        yield* watches.change({ type: "pause", ...ref, paused: true });
        assert.equal((yield* read("paused")).details?.waiting, 0);
        yield* TestClock.adjust("15 minutes");
        assert.deepEqual(reads, [second]);
      }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "batches quiet mail and recovers from an unavailable message without calling AI on each scan",
    () =>
      Effect.gen(function* () {
        const { watches, inputs, prompts, read } = yield* fixture();
        inputs.urgent = false;
        inputs.removed = true;
        yield* watches.change(start);
        const state = yield* read("watching");
        assert.equal(state.details?.waiting, 2);
        assert.lengthOf(prompts, 0);
        yield* TestClock.adjust("10 minutes");
        assert.deepEqual((yield* read("gmail")).details?.unavailable, [first]);
        const { reviews } = yield* watches.mailHistory({ botId: bot.id, watchId: state.watchId });
        assert.equal(reviews[0]?.items[0]?.outcome, "retry");
        assert.equal(reviews[0]?.tokens, 0);
        assert.lengthOf(prompts, 0);
        yield* watches.change({ type: "review", botId: bot.id, watchId: state.watchId });
        assert.equal((yield* read("gmail")).pending, 1);
        assert.include(prompts[0]!, second);
        assert.lengthOf(prompts, 1);
      }).pipe(Effect.provide(layer)),
  );
});
