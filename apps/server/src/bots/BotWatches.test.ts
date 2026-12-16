import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  BotError,
  type BotComparisonConfig,
  type BotProjectExcerpts,
  type BotProject,
  EnvironmentId,
  ProjectId,
  ThreadId,
  canonicalJsonDigest,
  type BotWatchConfig,
  type BotWatchStatus,
  ProviderInstanceId,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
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
          title: "Expenses",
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
const fixture = Effect.fn("test.watches")(function* (comparison = false) {
  yield* TestClock.setTime(now);
  const bots = yield* BotStore.BotRegistry;
  yield* bots.save({
    profiles: [comparison ? { id: bot.id, name: bot.name, githubProject } : bot],
    threads: [],
  });
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const reads: string[] = [];
  const prompts: string[] = [];
  const inputs = {
    changed: "",
    urgent: true,
    removed: false,
    boardReads: 0,
    closed: false,
    reply: [0],
    subject: "Order #42",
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
              from_: "A client",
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
            action: "Confirm?",
            evidence: comparison ? inputs.reply : [],
          };
          return [finding, finding, { ...finding, index: 7 }];
        }),
    },
  };
  const make = BotWatches.make().pipe(
    Effect.provideService(GitHubProjects.GitHubProjects, {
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
  const read = (status: BotWatchStatus["status"], from = watches) =>
    from.subscribe({ botId: bot.id }).pipe(
      Stream.map((all) => all[0]),
      Stream.filter((w): w is BotWatchStatus => w?.status === status),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  return { bots, watches, reads, prompts, inputs, read, make };
});

describe("Opt-in bot watches", () => {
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
        reads.length = 0;
        yield* watches.change({ type: "review", ...ref });
        const result = yield* read("gmail");
        assert.deepEqual(result.details?.unavailable, [first]);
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
