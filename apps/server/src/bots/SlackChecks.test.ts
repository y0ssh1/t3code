import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  BotError,
  ProviderInstanceId,
  ProjectId,
  ThreadId,
  type SlackAlert,
  type SlackReviewLimit,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as BotStore from "./BotStore.ts";
import * as SlackChannels from "./SlackChannels.ts";
import { layer as checksLayer, nextScanSeconds, reviewPage, SlackChecks } from "./SlackChecks.ts";
import * as SlackMonitor from "./SlackMonitor.ts";
import { allowedAccounts } from "./MailChecks.ts";
import { nextBatch, reviewPlan } from "./SlackReview.ts";

const user = "U00000001";
const channel = "C00000001";
const identity = "test-account";
const root = "1797300000.000001";
const reply = "1797300005.000002";
const since = 1797299999000;
const now = DateTime.makeUnsafe(since + 60_000);
const slack = {
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test-model" },
  target: "mentions",
  locale: "ja",
};
const slackState: BotStore.SlackState = { identity, since, through: since, seen: [], alerts: [] };
const alert: SlackAlert = {
  topic: channel + ":" + root,
  timestamp: root,
  url: "https://example.slack.com/archives/" + channel + "/p1797300000000001",
  source: "#reports",
  title: "Review the report",
  action: "Decide today.",
  done: false,
};
const request = { user: "U00000002", ts: root, text: "<@" + user + "> Review this." };
const search = [
  "# Search Results",
  "### Result 1 of 1",
  "Channel: #reports (ID: " + channel + ")",
  "From: Example",
  "Permalink: [link](" + alert.url + ")",
  "Text:",
  "> fabricated content",
].join("\n");

function fixture(
  input: {
    results?: string;
    pagination?: string;
    owner?: string;
    messages?: readonly {
      ts: string;
      user: string;
      text: string;
      bot_id?: string;
      reactions?: { users: string[] }[];
    }[];
  } = {},
) {
  const queries: unknown[] = [];
  const prompts: string[] = [];
  const connection: Parameters<typeof reviewPage>[0] = {
    user,
    identity,
    read: (tool, params) => {
      queries.push(params);
      if (tool === "search_public_and_private")
        return Effect.succeed({
          results: input.results ?? search,
          pagination_info: input.pagination ?? "End of results",
        });
      assert.equal(tool, "read_thread");
      return Effect.succeed({
        owner_id: input.owner ?? user,
        slack_data: {
          schema_version: 1,
          ok: true,
          channel_id: channel,
          message_ts: root,
          messages: input.messages ?? [request],
        },
      });
    },
  };
  const assess: Parameters<typeof reviewPage>[1] = ({ prompt }) => {
    prompts.push(prompt);
    return Effect.succeed([
      { index: 0, title: alert.title, action: alert.action },
      { index: 3, title: "Unrelated", action: "Ignored" },
    ]);
  };
  const run = (
    state = slackState,
    target = slack.target,
    at = now,
    reviewLimit: SlackReviewLimit = 12,
  ) =>
    reviewPage(
      connection,
      assess,
      { slack: { ...slack, target, reviewLimit }, slackState: state },
      at,
    );
  return { queries, prompts, run, connection, assess };
}

describe("Slack watches", () => {
  it.effect("changes only the chosen bot's Slack sources and keeps its mailbox binding", () =>
    Effect.gen(function* () {
      const store = yield* BotStore.makeWriter();
      const mail = {
        id: "team",
        name: "Orders",
        gmail: "orders@example.com",
        githubProject: "https://github.com/orgs/example/projects/1",
      };
      const thread = {
        botId: mail.id,
        projectId: ProjectId.make("work"),
        threadId: ThreadId.make("personal-bot-mail"),
        revision: BotStore.scopeRevision(mail),
      };
      const source = { ...slack, target: channel };
      const original = {
        ...mail,
        slack: source,
        slackState: {
          ...slackState,
          seen: [alert.topic],
          page: { cursor: "next", before: since + 10 },
          alerts: [alert],
          reviews: [{ at: since, manual: false }],
        },
      };
      const pinned = {
        ...thread,
        threadId: ThreadId.make("personal-bot-slack"),
        slackTopic: alert.topic,
        revision: BotStore.scopeRevision(original, true),
      };
      const read = () => store.binding(thread.threadId, thread.projectId);
      const readSlack = () =>
        store.binding(pinned.threadId, pinned.projectId, slack.modelSelection.instanceId);
      const save = (profile: BotStore.Profile) =>
        store.save({ profiles: [profile], threads: [thread, pinned] });
      yield* save(original);
      assert.equal((yield* read()).profile.gmail, mail.gmail);
      assert.equal((yield* readSlack()).profile.gmail, undefined);
      assert.equal((yield* readSlack()).profile.githubProject, undefined);
      assert.isTrue(
        allowedAccounts(original, {
          kind: "gmail",
          accounts: [mail.gmail],
          modelSelection: slack.modelSelection,
          locale: "en",
          limit: 6,
        }),
      );
      const expanded = SlackMonitor.changeSource(
        original,
        { identity, source: { ...source, additionalChannels: ["G00000002"] } },
        since + 1,
      );
      assert.deepEqual(expanded.slackState?.alerts, [alert]);
      assert.deepEqual(expanded.slackState?.channelWindows, [
        { id: channel, through: since, page: original.slackState.page },
        { id: "G00000002", through: since + 1, since: since + 1 },
      ]);
      assert.deepEqual(expanded.slackState?.seen, [alert.topic]);
      const changed = SlackMonitor.changeSource(
        expanded,
        { identity, source: { ...source, target: "G00000002" } },
        since + 2,
      );
      assert.deepEqual(changed.slackState?.alerts, []);
      assert.deepEqual(changed.slackState?.seen, []);
      assert.equal(changed.slackState?.since, since + 1);
      assert.isUndefined(changed.slackState?.page);
      assert.deepEqual(changed.slackState?.reviews, original.slackState.reviews);
      assert.deepEqual(
        SlackMonitor.changeSource(original, { identity: "another", source }, since + 3).slackState
          ?.alerts,
        [],
      );
      yield* save(changed);
      assert.equal((yield* readSlack().pipe(Effect.flip)).reason, "scope");
      assert.equal((yield* read()).profile.gmail, mail.gmail);
      const detached = SlackMonitor.changeSource(changed, null, since + 3);
      assert.deepEqual(detached, mail);
      yield* save(detached);
      assert.equal((yield* read()).profile.githubProject, mail.githubProject);
    }).pipe(
      Effect.provide(
        ServerConfig.layerTest(".", { prefix: "t3-bot-sources-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );
  it.effect(
    "holds a Slack decision until its checkpoint and skips AI after the recipient replies",
    () =>
      Effect.gen(function* () {
        const original = fixture();
        const at = DateTime.add(now, { minutes: 45 });
        const defer =
          (due: DateTime.Utc): Parameters<typeof reviewPage>[1] =>
          () =>
            Effect.succeed([
              {
                index: 0,
                title: "Report",
                action: "Check whether the figures arrived",
                recheckAt: DateTime.formatIso(due),
              },
            ]);
        const planned = yield* reviewPage(
          original.connection,
          defer(at),
          { slack, slackState },
          now,
        );
        assert.deepEqual(planned.updates, []);
        const state = { ...slackState, ...planned };
        const quiet = fixture({ results: "No results found." });
        const early = yield* quiet.run(state, slack.target, DateTime.add(now, { minutes: 44 }));
        assert.lengthOf(early.queue!, 1);
        assert.lengthOf(quiet.queries, 1);
        assert.deepEqual(quiet.prompts, []);
        const answered = fixture({
          results: "No results found.",
          messages: [request, { ts: reply, user, text: "I have the figures." }],
        });
        const dropped = yield* answered.run(state, slack.target, at);
        assert.deepEqual(dropped.queue, []);
        assert.deepEqual(answered.prompts, []);
        assert.lengthOf(dropped.reviews!, 1);
        const outstanding = yield* quiet.run(state, slack.target, at);
        assert.include(quiet.prompts[0]!, "Check whether the figures arrived");
        assert.equal(outstanding.updates[0]?.topic, alert.topic);
        assert.deepEqual(outstanding.queue, []);
        const later = DateTime.add(at, { hours: 1 });
        const again = yield* reviewPage(
          quiet.connection,
          defer(later),
          { slack, slackState: state },
          at,
        );
        assert.lengthOf(again.queue!, 1);
        const exhausted = yield* reviewPage(
          quiet.connection,
          defer(DateTime.add(later, { hours: 2 })),
          { slack, slackState: { ...state, ...again } },
          later,
        );
        assert.deepEqual(exhausted.queue, []);
        assert.deepEqual(exhausted.updates, []);
        assert.lengthOf(exhausted.reviews!, 3);
      }),
  );
  it.effect("lists joined channels across pages without exposing descriptions or messages", () =>
    Effect.gen(function* () {
      const read: Parameters<typeof reviewPage>[0]["read"] = (tool, args) => {
        assert.equal(tool, "list_user_channels");
        assert.equal(args.exclude_archived, true);
        return Effect.succeed({
          result:
            args.cursor === "next"
              ? "## My Channels (showing 1 of 2 total)\n\n### #approvals\n- **ID:** G00000002\n- **Type:** Private Channel\n- **Purpose:** Internal\n- **Archived:** No"
              : '## My Channels (showing 1, more results available)\n\n### #reports\n- **ID:** C00000001\n- **Type:** Public Channel\n- **Archived:** No\n\nPagination: More results available. Use cursor: "next"',
        });
      };
      assert.deepEqual(yield* SlackChannels.list({ user, identity, read }), {
        channels: [
          { id: "G00000002", name: "approvals", isPrivate: true },
          { id: channel, name: "reports", isPrivate: false },
        ],
      });
      const repeated = yield* SlackChannels.list({
        user,
        identity,
        read: (tool, args) => read(tool, { ...args, cursor: "" }),
      }).pipe(Effect.flip);
      assert.equal(repeated.reason, "slack");
    }),
  );

  it.effect("keeps simultaneous posts in selected channels distinct in one review budget", () =>
    Effect.gen(function* () {
      const second = "G00000002";
      const channels = { ...slack, target: channel, additionalChannels: [second] } as const;
      const read: Parameters<typeof reviewPage>[0]["read"] = (tool, args) => {
        if (tool === "search_public_and_private") {
          const id = args.filters === `in:<#${channel}>` ? channel : second;
          assert.equal(args.filters, `in:<#${id}>`);
          const post =
            id === channel
              ? search
              : search.replaceAll(channel, id).replace("#reports", "#approvals");
          return Effect.succeed({
            results: [post, search.replaceAll(channel, "C00000003")].join("\n"),
            pagination_info: "End of results",
          });
        }
        assert.equal(tool, "read_thread");
        assert.include([channel, second], args.channel_id);
        return Effect.succeed({
          owner_id: user,
          slack_data: {
            schema_version: 1,
            ok: true,
            channel_id: args.channel_id,
            message_ts: root,
            messages: [request],
          },
        });
      };
      const conn = { user, identity, read };
      const prompts: string[] = [];
      const assess: Parameters<typeof reviewPage>[1] = ({ prompt }) => {
        prompts.push(prompt);
        return Effect.succeed(
          [0, 1].map((index) => ({ index, title: alert.title, action: alert.action })),
        );
      };
      const result = yield* reviewPage(conn, assess, { slack: channels, slackState }, now);
      assert.deepEqual(
        result.updates.map((a) => a.topic),
        [alert.topic, second + ":" + root],
      );
      assert.equal(result.reviews?.length, 1);
      assert.equal(prompts.length, 1);
      assert.include(prompts[0]!, "#reports");
      assert.include(prompts[0]!, "#approvals");
      const later = DateTime.add(now, { minutes: 1 });
      const again = yield* reviewPage(
        conn,
        assess,
        { slack: channels, slackState: { ...result, alerts: result.updates } },
        later,
      );
      assert.deepEqual(again.queue, []);
      assert.equal(prompts.length, 1);
      const manual = { ...channels, reviewLimit: 0 } as const;
      const waiting = yield* reviewPage(conn, assess, { slack: manual, slackState }, now);
      assert.equal(prompts.length, 1);
      assert.equal(waiting.queue?.length, 2);
      const reviewed = yield* reviewPage(
        conn,
        assess,
        { slack: manual, slackState: { ...waiting, alerts: [] } },
        later,
        { manual: true, reserve: () => Effect.succeed(true) },
      );
      assert.deepEqual(reviewed.updates, result.updates);
      assert.equal(prompts.length, 2);
    }),
  );

  it.effect("advances the other channels when a deferred thread becomes inaccessible", () =>
    Effect.gen(function* () {
      const channels = {
        ...slack,
        target: channel,
        additionalChannels: ["G00000002", "C00000003", "C00000004", "C00000005"],
      } as const;
      const item = { ...alert, priority: true, queuedAt: since };
      const sample = fixture({ results: "No results found." });
      const result = yield* reviewPage(
        {
          ...sample.connection,
          read: (tool, args) =>
            tool === "read_thread"
              ? Effect.fail(new BotError({ reason: "slack" }))
              : sample.connection.read(tool, args),
        },
        sample.assess,
        { slack: channels, slackState: { ...slackState, queue: [item] } },
        now,
      );
      assert.equal(result.channelWindows?.[0]?.id, "C00000005");
      assert.equal(result.channelWindows?.find((w) => w.id === channel)?.unavailable, true);
      assert.deepEqual(result.queue, [item]);
      assert.deepEqual(sample.prompts, []);
      const other = { ...item, topic: "G00000002:" + root, priority: false };
      assert.equal(
        nextBatch({ ...result, queue: [item, other] }, DateTime.toEpochMillis(now))[0]?.topic,
        other.topic,
      );
    }),
  );

  it.effect("rotates channel searches and recovers only the failed or expired windows", () =>
    Effect.gen(function* () {
      const channels = {
        ...slack,
        target: channel,
        additionalChannels: ["G00000002", "C00000003", "C00000004", "C00000005"],
      } as const;
      const filters: string[] = [];
      let first = true;
      const read: Parameters<typeof reviewPage>[0]["read"] = (tool, args) => {
        assert.equal(tool, "search_public_and_private");
        filters.push(String(args.filters));
        if (args.cursor || (first && args.filters === "in:<#G00000002>")) {
          if (args.cursor) {
            assert.equal(args.cursor, "first");
            assert.equal(args.filters, `in:<#${channel}>`);
          }
          return Effect.fail(new BotError({ reason: "slack" }));
        }
        return Effect.succeed({
          results: "No results found.",
          pagination_info:
            first && args.filters === `in:<#${channel}>`
              ? "Next page cursor `first`"
              : "End of results",
        });
      };
      const conn = { user, identity, read };
      const sample = fixture();
      const result = yield* reviewPage(conn, sample.assess, { slack: channels, slackState }, now);
      assert.equal(filters.length, 4);
      assert.equal(nextScanSeconds(result), 10);
      assert.equal(result.channelWindows?.[0]?.id, "C00000005");
      assert.deepEqual(
        result.channelWindows?.find((w) => w.unavailable),
        { id: "G00000002", through: since, unavailable: true },
      );
      assert.equal(
        result.channelWindows?.find((w) => w.id === "C00000003")?.through,
        DateTime.toEpochMillis(now),
      );
      first = false;
      filters.length = 0;
      const resumed = yield* reviewPage(
        conn,
        sample.assess,
        { slack: channels, slackState: { ...result, alerts: [] } },
        DateTime.add(now, { seconds: 10 }),
      );
      assert.include(filters, "in:<#C00000005>");
      assert.equal(filters.filter((f) => f === `in:<#${channel}>`).length, 2);
      assert.equal(
        resumed.channelWindows?.some((w) => w.unavailable || w.page),
        false,
      );
      assert.equal(resumed.through, DateTime.toEpochMillis(now));
      assert.deepEqual(sample.prompts, []);
    }),
  );

  it.effect(
    "trusts only verified content and preserves the window and deduplication across pages",
    () =>
      Effect.gen(function* () {
        const first = fixture({ pagination: "For the next page of results use cursor `next_1`" });
        const { updates, ...window } = yield* first.run();
        assert.deepEqual(updates, [alert]);
        assert.deepInclude(first.queries[0], { keywords: ["<@" + user + ">"], sort_dir: "asc" });
        assert.include(first.prompts[0]!, request.text);
        assert.notInclude(first.prompts[0]!, "fabricated content");
        assert.equal(window.through, since);
        const last = fixture();
        const result = yield* last.run({ ...window, alerts: updates });
        assert.deepInclude(last.queries[0], {
          cursor: "next_1",
          before: String((since + 60_000) / 1000),
        });
        assert.equal(result.through, since + 60_000);
        assert.isUndefined(result.page);
        assert.deepEqual(last.prompts, []);
        assert.deepEqual(result.updates, []);
        assert.notInclude(JSON.stringify(window), request.text);
      }),
  );

  it.effect(
    "keeps other channels, unrelated messages, bot posts and answered requests out of model input",
    () =>
      Effect.gen(function* () {
        for (const messages of [
          [{ ...request, user }],
          [{ ...request, bot_id: "bot" }],
          [{ ...request, text: "announcement" }],
          [{ ...request, text: "<@" + user + "> ありがとうございます！ 🙏" }],
          [{ ...request, text: "<@" + user + "> :+1:" }],
          [request, { ts: reply, user, text: "done" }],
          [{ ...request, reactions: [{ users: [user] }] }],
        ]) {
          const sample = fixture({ messages });
          yield* sample.run();
          assert.deepEqual(sample.prompts, []);
        }
        for (const target of ["C00000002", "direct"]) {
          const sample = fixture();
          yield* sample.run(slackState, target);
          assert.equal(sample.queries.length, 1);
          assert.deepEqual(sample.prompts, []);
        }
        const other = fixture({ owner: "U00000003" });
        assert.equal((yield* other.run().pipe(Effect.flip)).reason, "scope");
        assert.deepEqual(other.prompts, []);
        const switched = fixture();
        assert.equal(
          (yield* switched.run({ ...slackState, identity: "replaced" }).pipe(Effect.flip)).reason,
          "scope",
        );
        assert.deepEqual(switched.queries, []);
      }),
  );

  it.effect("checks open channel posts for the owner's reaction and respects a manual reopen", () =>
    Effect.gen(function* () {
      const state = {
        ...slackState,
        alerts: [alert, { ...alert, topic: "G00000002:" + root }],
        seen: [alert.topic],
      };
      const source = {
        slack: { ...slack, target: channel, additionalChannels: ["G00000002"], reviewLimit: 0 },
        slackState: state,
      } as const;
      const reacted = fixture({
        results: "No results found.",
        messages: [{ ...request, reactions: [{ users: ["U00000003", user] }] }],
      });
      const result = yield* reviewPage(reacted.connection, reacted.assess, source, now);
      assert.lengthOf(reacted.queries, 3);
      assert.deepEqual(reacted.prompts, []);
      assert.deepEqual(result.reviews, []);
      assert.deepEqual(SlackMonitor.mergeAlerts(state.alerts, result.updates), [
        state.alerts[1],
        { ...alert, done: true },
      ]);
      const reopened = { ...alert, reopenedAt: DateTime.toEpochMillis(now) };
      assert.deepEqual(SlackMonitor.mergeAlerts([reopened], result.updates), [reopened]);
      const reopenedState = { ...state, alerts: [reopened] };
      assert.deepEqual((yield* reacted.run(reopenedState, channel)).updates, []);
      const other = fixture({
        results: "No results found.",
        messages: [
          { ...request, reactions: [{ users: ["U00000003"] }] },
          { ...request, ts: reply, reactions: [{ users: [user] }] },
        ],
      });
      assert.deepEqual((yield* other.run({ ...state, alerts: [alert] }, channel)).updates, []);
    }),
  );

  it.effect("applies a reply only to the earlier request in the same Slack thread", () =>
    Effect.gen(function* () {
      const later = "1797300020.000003";
      const sample = fixture({
        results: "No results found.",
        messages: [
          request,
          { ts: reply, user, text: "Done" },
          { ...request, ts: later, text: "Please confirm the new date." },
        ],
      });
      const result = yield* sample.run({ ...slackState, alerts: [alert] });
      assert.deepEqual(result.updates[0], { ...alert, done: true });
      const merged = SlackMonitor.mergeAlerts([alert], result.updates);
      assert.equal(merged[0]?.timestamp, later);
      assert.equal(merged[0]?.done, false);
      assert.deepEqual(SlackMonitor.mergeAlerts(merged, [result.updates[0]!]), merged);
      assert.deepEqual((yield* sample.run({ ...slackState, alerts: merged })).updates, []);
    }),
  );

  it.effect(
    "batches ordinary posts by reference and drops a request answered during the wait",
    () =>
      Effect.gen(function* () {
        const post = { ...request, text: "次回の日程を調整したいです。" };
        const sample = fixture({ messages: [post] });
        const { updates, ...window } = yield* sample.run(slackState, channel);
        const state = { ...window, alerts: updates };
        assert.deepEqual(sample.prompts, []);
        assert.equal(state.queue?.length, 1);
        assert.notInclude(JSON.stringify(state), post.text);
        const at = DateTime.add(now, { minutes: 15 });
        const answered = fixture({
          results: "No results found.",
          messages: [post, { ts: reply, user, text: "明日にしましょう" }],
        });
        const dropped = yield* answered.run(state, channel, at);
        assert.deepEqual(answered.prompts, []);
        assert.deepEqual(dropped.queue, []);
        assert.deepEqual(dropped.reviews, []);
        const remaining = fixture({ results: "No results found.", messages: [post] });
        const reviewed = yield* remaining.run(state, channel, at);
        assert.equal(remaining.prompts.length, 1);
        assert.include(remaining.prompts[0]!, post.text);
        assert.deepEqual(reviewed.queue, []);
        assert.equal(reviewed.reviews?.length, 1);
        const other = { ...state.queue![0]!, topic: channel + ":" + reply, timestamp: reply };
        const partial = yield* reviewPage(
          {
            ...remaining.connection,
            read: (tool, params) =>
              params.message_ts === reply
                ? Effect.fail(new BotError({ reason: "slack" }))
                : remaining.connection.read(tool, params),
          },
          remaining.assess,
          {
            slack: { ...slack, target: channel },
            slackState: { ...state, queue: [other, ...state.queue!] },
          },
          at,
        );
        assert.deepEqual(partial.updates, [alert]);
        assert.deepEqual(partial.queue, [other]);
      }),
  );

  it.effect("keeps manual-only checks local and charges only one explicit review", () =>
    Effect.gen(function* () {
      const text = "<@" + user + "> ありがとう。今日中に決められますか？";
      const sample = fixture({ messages: [{ ...request, text }] });
      const { updates, ...window } = yield* sample.run(slackState, slack.target, now, 0);
      const state = { ...window, alerts: updates };
      assert.equal(state.queue?.length, 1);
      assert.deepEqual(sample.prompts, []);
      const later = DateTime.add(now, { hours: 25 });
      const deferred = yield* sample.run(state, slack.target, later, 0);
      assert.deepEqual(sample.prompts, []);
      assert.deepEqual(deferred.queue, state.queue);
      const source = { slack: { ...slack, reviewLimit: 0 as const }, slackState: state };
      const result = yield* reviewPage(sample.connection, sample.assess, source, later, {
        manual: true,
        reserve: (reservation) => {
          assert.equal(reservation.reviews?.[0]?.manual, true);
          assert.deepEqual(reservation.queue, state.queue);
          assert.deepEqual(sample.prompts, []);
          return Effect.succeed(true);
        },
      });
      assert.deepEqual(result.updates, [alert]);
      assert.deepEqual(result.queue, []);
      assert.equal(sample.prompts.length, 1);
      assert.include(sample.prompts[0]!, text);
      assert.equal(reviewPlan(result, 12, DateTime.toEpochMillis(later)).automatic, 0);
    }),
  );

  it.effect(
    "counts failed attempts across restarts and respects rolling limits for urgent messages",
    () =>
      Effect.gen(function* () {
        const current = DateTime.toEpochMillis(now);
        const sample = fixture();
        const saved: BotStore.SlackState[] = [];
        const failed = yield* reviewPage(
          sample.connection,
          () => Effect.fail(new BotError({ reason: "analysis" })),
          { slack, slackState },
          now,
          {
            manual: false,
            reserve: ({ updates, ...window }) => {
              saved.push({ ...window, alerts: updates });
              return Effect.succeed(true);
            },
          },
        ).pipe(Effect.flip);
        assert.equal(failed.reason, "analysis");
        const checkpoint = saved[0]!;
        assert.equal(checkpoint.reviews?.length, 1);
        assert.equal(checkpoint.queue?.length, 1);
        const retry = yield* sample.run(
          checkpoint,
          slack.target,
          DateTime.add(now, { minutes: 1 }),
        );
        assert.equal(retry.queue?.length, 1);
        assert.deepEqual(sample.prompts, []);
        const hour = 3_600_000;
        for (const [interval, limit, span] of [
          [10 * 60_000, 4, hour],
          [hour, 6, 24 * hour],
        ] as const) {
          const reviews = Array.from({ length: limit }, (_, i) => ({
            manual: false,
            at: current - (limit - i) * interval,
          }));
          const state = { ...checkpoint, reviews };
          const due = reviews[0]!.at + span;
          const quiet = fixture({ results: "No results found." });
          yield* quiet.run(state, slack.target, DateTime.makeUnsafe(due - 1), 6);
          assert.deepEqual(quiet.prompts, []);
          const resumed = yield* quiet.run(state, slack.target, DateTime.makeUnsafe(due), 6);
          assert.equal(quiet.prompts.length, 1);
          assert.deepEqual(resumed.updates, [alert]);
        }
      }),
  );
  it.effect(
    "follows unmentioned replies only for open requests and never reopens a handled duplicate",
    () =>
      Effect.gen(function* () {
        const sample = fixture({
          results: "No results found.",
          messages: [request, { ...request, ts: reply, text: "The deadline is now noon." }],
        });
        const result = yield* sample.run({ ...slackState, alerts: [alert] });
        assert.equal(result.updates.length, 1);
        assert.equal(result.updates[0]?.topic, alert.topic);
        assert.equal(result.updates[0]?.timestamp, reply);
        assert.equal(
          result.updates[0]?.url,
          "https://example.slack.com/archives/" +
            channel +
            "/p1797300005000002?thread_ts=" +
            root +
            "&cid=" +
            channel,
        );
        const merged = SlackMonitor.mergeAlerts([alert], result.updates);
        const handled = { ...merged[0]!, done: true };
        assert.deepEqual(SlackMonitor.mergeAlerts([handled], [alert, ...result.updates]), [
          handled,
        ]);
        const paused = fixture({ results: "No results found." });
        yield* paused.run({ ...slackState, alerts: [handled] });
        assert.equal(paused.queries.length, 1);
        assert.deepEqual(paused.prompts, []);
      }),
  );
  it.effect(
    "retries an interrupted provider on the server clock, limits sidebar data and stops on pause",
    () =>
      Effect.gen(function* () {
        const store = yield* BotStore.BotRegistry;
        const profile = { id: "demo", name: "Demo", slack: { ...slack, locale: "en" }, slackState };
        yield* store.save({ profiles: [profile], threads: [] });
        const retired = yield* SlackChecks;
        const gate = yield* ProviderInstallationGate.ProviderInstallationGate;
        yield* gate.setInstallationResolver(() => Effect.interrupt);
        const languages: string[] = [];
        const monitor = yield* SlackMonitor.make().pipe(
          Effect.provideService(
            SlackChecks,
            SlackChecks.of({
              channels: retired.channels,
              verify: () => Effect.succeed({ identity }),
              scan: (source, options) => {
                const { slackState } = source;
                languages.push(source.slack.locale);
                return languages.length === 1
                  ? retired.scan(source, options)
                  : Effect.succeed({
                      ...slackState,
                      through: slackState.through + 60_000,
                      seen: [alert.topic],
                      updates: [alert],
                    });
              },
            }),
          ),
        );
        const waitFor = (status: string) =>
          monitor.subscribe({ botId: profile.id }).pipe(
            Stream.filter((rows) => rows[0]?.status === status),
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );
        yield* monitor.start;
        yield* waitFor("unavailable");
        yield* TestClock.adjust("59 seconds");
        assert.deepEqual(languages, ["ja"]);
        yield* TestClock.adjust("1 second");
        const visible = yield* waitFor("watching");
        assert.deepEqual(visible[0]?.alerts, [alert]);
        const summary = yield* monitor
          .subscribe({})
          .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
        assert.deepEqual(summary[0]?.alerts, []);
        assert.deepEqual(summary[0]?.review, { waiting: 0, automatic: 0 });
        assert.equal(summary[0]?.pending, 1);
        assert.equal(summary[0]?.latest, alert.timestamp);
        const settings = yield* ServerSettings.ServerSettingsService;
        yield* settings.updateSettings({ botReviewLanguage: null });
        yield* TestClock.adjust("1 minute");
        const next = yield* monitor.subscribe({ botId: profile.id }).pipe(
          Stream.filter((rows) => rows[0]?.checkedAt !== visible[0]?.checkedAt),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
        assert.equal(next[0]?.pending, 1);
        const saved = (yield* store.read()).profiles[0]!;
        assert.deepEqual(saved.slackState?.alerts, [alert]);
        assert.equal(saved.slack?.locale, "en");
        const paused = { ...saved, slackPaused: true };
        yield* store.write.withPermit(
          Effect.andThen(
            store.save({ profiles: [paused], threads: [] }),
            monitor.configure(paused),
          ),
        );
        yield* waitFor("paused");
        yield* TestClock.adjust("10 minutes");
        assert.deepEqual(languages, ["ja", "ja", "en"]);
        const stopped = SlackMonitor.changeSource(paused, null, since);
        yield* store.save({ profiles: [stopped], threads: [] });
        yield* monitor.configure(stopped, "replace");
        assert.deepEqual(
          yield* monitor.subscribe({}).pipe(Stream.runHead, Effect.map(Option.getOrThrow)),
          [],
        );
      }).pipe(
        Effect.provide(
          BotStore.layer.pipe(
            Layer.provide(
              ServerConfig.layerTest(".", { prefix: "t3-slack-watch-test-" }).pipe(
                Layer.provideMerge(NodeServices.layer),
              ),
            ),
            Layer.merge(
              ServerSettings.ServerSettingsService.layerTest({ botReviewLanguage: "ja" }),
            ),
            Layer.merge(
              checksLayer.pipe(
                Layer.provide(ProviderInstanceRegistry.layerEmpty),
                Layer.provideMerge(ProviderInstallationGate.layer),
              ),
            ),
          ),
        ),
      ),
  );
});
