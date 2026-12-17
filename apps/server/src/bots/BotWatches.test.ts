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
  ProviderInstanceId,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ServerConfig from "../config.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as BotStore from "./BotStore.ts";
import * as GitHubProjects from "./GitHubProjects.ts";
import * as BotWatches from "./BotWatches.ts";

const layer = Layer.mergeAll(
  BotStore.layer,
  ProviderInstallationGate.layer,
  ProviderInstanceRegistry.layerEmpty,
).pipe(
  Layer.provideMerge(
    ServerConfig.layerTest(".", { prefix: "t3-watch-test-" }).pipe(
      Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
    ),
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
    latestId: "123456ab",
    threadReads: 0,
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
              subject: comparison ? inputs.subject : inputs.urgent ? "Urgent" : "Order",
              snippet: `Question for ${address}`,
              from_: inputs.sender,
            };
            return {
              emails: [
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
                  payload: { body: { content: "Never send the complete message" } },
                },
              ],
            };
          }),
        metadata: (id) =>
          inputs.removed && address === first
            ? Effect.fail(new BotError({ reason: "gmail" }))
            : Effect.succeed({ id, thread_id: "000000ab", label_ids: ["INBOX"] }),
      }),
    }),
    reviewBot: {
      available: Effect.succeed(true),
      assess: ({ prompt, onUsage }) =>
        Effect.sync(() => {
          prompts.push(prompt);
          onUsage(32);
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
    Effect.provideService(BotStore.BotRegistry, { ...bots, read: () => Effect.succeed(profiles) }),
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
  ) =>
    from.subscribe({ botId: bot.id }).pipe(
      Stream.map((all) => all[0]),
      Stream.filter((w): w is BotWatchStatus => w?.status === status && ready(w)),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  return { bots, watches, reads, prompts, inputs, read, make, documents, reload };
});

describe("Opt-in bot watches", () => {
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
        assert.equal(inputs.threadReads, 0);
        yield* TestClock.adjust("1 minute");
        const ready = yield* read("watching", restarted, (w) => w.pending === 1);
        assert.equal(ready.pending, 1);
        assert.deepEqual(ready.details?.followUps, []);
        assert.equal(ready.details?.automatic, 2);
        assert.lengthOf(prompts, 2);
        assert.include(prompts[1]!, "Check the promised dispatch");
        assert.include(prompts[1]!, "Expected dispatch");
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
      assert.include(prompts[0]!, first);
      assert.notInclude(prompts[0]!, second);
      assert.notInclude(prompts[0]!, "123456");
      yield* watches.change({ type: "review", ...ref });
      const reviewed = yield* read("watching");
      assert.lengthOf(prompts, 2);
      assert.include(prompts[1]!, second);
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
        assert.lengthOf(prompts, 0);
        yield* watches.change({ type: "review", botId: bot.id, watchId: state.watchId });
        assert.equal((yield* read("gmail")).pending, 1);
        assert.include(prompts[0]!, second);
        assert.lengthOf(prompts, 1);
      }).pipe(Effect.provide(layer)),
  );
});
