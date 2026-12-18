import {
  slackTargets,
  type SlackSource,
  type SlackWatchInput,
  type SlackWatchStatus,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as BotStore from "./BotStore.ts";
import * as SlackChecks from "./SlackChecks.ts";
import * as FollowUps from "./FollowUps.ts";
import { nextBatch, reviewPlan } from "./SlackReview.ts";

type Alerts = BotStore.SlackState["alerts"];
export function mergeAlerts(current: Alerts, updates: Alerts) {
  const alerts = new Map(current.map((alert) => [alert.topic, alert]));
  for (const alert of updates) {
    const previous = alerts.get(alert.topic);
    if (alert.done) {
      if (previous?.timestamp === alert.timestamp && previous.reopenedAt === alert.reopenedAt)
        alerts.set(alert.topic, { ...previous, done: true });
    } else if (!previous || previous.timestamp < alert.timestamp) alerts.set(alert.topic, alert);
  }
  return [...alerts.values()]
    .sort((a, b) => Number(a.done) - Number(b.done) || b.timestamp.localeCompare(a.timestamp))
    .slice(0, 40);
}

export function changeSource(
  profile: BotStore.Profile,
  next:
    | (Pick<BotStore.SlackState, "identity"> & {
        source: SlackSource;
        channelNames?: Readonly<Record<string, string>>;
      })
    | null,
  now: number,
): BotStore.Profile {
  const { slack, slackState, slackPaused, slackChannelNames: _names, ...base } = profile;
  if (!next) return base;
  const targets = slackTargets(next.source);
  const sameAccount =
    slackState?.identity === next.identity &&
    slack?.modelSelection.instanceId === next.source.modelSelection.instanceId;
  const keep = new Set(
    sameAccount && slack ? slackTargets(slack).filter((id) => targets.includes(id)) : [],
  );
  const retained = (topic: string) => keep.has(topic.split(":", 1)[0]!);
  const unchanged = sameAccount && slack && Equal.equals(slackTargets(slack), targets);
  // A new channel starts now. Keep the unread window and pagination of every retained channel.
  const windows: BotStore.ChannelWindow[] =
    keep.size && slackState && !unchanged
      ? targets.map((id) => {
          if (!keep.has(id)) return { id, since: now, through: now };
          return (
            slackState.channelWindows?.find((w) => w.id === id) ?? {
              id,
              through: slackState.through,
              ...(slackState.page ? { page: slackState.page } : {}),
            }
          );
        })
      : [];
  const since =
    windows.length && slackState
      ? Math.min(...windows.map((w) => w.since ?? slackState.since))
      : now;
  return {
    ...base,
    slack: next.source,
    ...(slackPaused ? { slackPaused } : {}),
    ...(next.channelNames ? { slackChannelNames: next.channelNames } : {}),
    slackState:
      unchanged && slackState
        ? slackState
        : {
            identity: next.identity,
            since,
            through: windows.length ? Math.min(...windows.map((w) => w.through)) : now,
            ...(windows.length > 1
              ? { channelWindows: windows }
              : windows[0]?.page
                ? { page: windows[0].page }
                : {}),
            seen: slackState?.seen.filter(retained) ?? [],
            alerts: slackState?.alerts.filter((entry) => retained(entry.topic)) ?? [],
            ...(slackState?.queue
              ? { queue: slackState.queue.filter((entry) => retained(entry.topic)) }
              : {}),
            ...(slackState?.reviews ? { reviews: slackState.reviews } : {}),
          },
  };
}

export const make = Effect.fn("SlackMonitor.make")(function* () {
  const store = yield* BotStore.BotRegistry;
  const reviewConfig = yield* BotStore.makeReviewConfig();
  const checks = yield* SlackChecks.SlackChecks;
  const workers = yield* FiberMap.make<string>();
  const slots = yield* Semaphore.make(3);
  const state = yield* SubscriptionRef.make<ReadonlyArray<SlackWatchStatus>>([]);
  const progress = new Map<
    string,
    Pick<BotStore.SlackState, "through" | "followed" | "channelWindows">
  >();
  const subscribe = ({ botId }: typeof SlackWatchInput.Type) =>
    SubscriptionRef.changes(state).pipe(
      Stream.map((all) =>
        botId
          ? all.filter((entry) => entry.botId === botId)
          : all.map(({ review, unavailableChannels: _unavailable, ...entry }) => ({
              ...entry,
              checkedAt: null,
              alerts: [],
              ...(review
                ? { review: { waiting: review.waiting, automatic: review.automatic } }
                : {}),
            })),
      ),
      Stream.changesWith((left, right) => Equal.equals(left, right)),
    );

  const publish = Effect.fn("SlackMonitor.publish")(function* (
    profile: BotStore.Profile,
    status: SlackWatchStatus["status"] | undefined,
  ) {
    const { id, slackState } = profile;
    if (!slackState) return;
    const pending = slackState.alerts.filter((entry) => !entry.done);
    const unavailableChannels = slackState.channelWindows
      ?.filter((w) => w.unavailable)
      .map((w) => w.id);
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const {
      reviews: _history,
      nextAt,
      ...usage
    } = reviewPlan(slackState, profile.slack?.reviewLimit, now);
    yield* SubscriptionRef.update(state, (all) => {
      const index = all.findIndex((entry) => entry.botId === id);
      if (profile.archived) return all.filter((entry) => entry.botId !== id);
      const snapshot: SlackWatchStatus = {
        botId: id,
        status: profile.slackPaused ? "paused" : (status ?? all[index]?.status ?? "watching"),
        checkedAt:
          slackState.through > slackState.since
            ? DateTime.formatIso(DateTime.makeUnsafe(slackState.through))
            : null,
        pending: pending.length,
        latest: pending[0]?.timestamp ?? null,
        alerts: slackState.alerts,
        ...(unavailableChannels?.length ? { unavailableChannels } : {}),
        review: {
          ...usage,
          followUps: FollowUps.upcoming(FollowUps.pending(slackState.queue ?? [])),
          ...(usage.waiting > 0 && !profile.slackPaused
            ? {
                sources: nextBatch(slackState, now).map(({ source, timestamp, url }) => ({
                  source,
                  timestamp,
                  url,
                })),
              }
            : {}),
          ...(nextAt !== undefined && nextAt > now && !profile.slackPaused
            ? { nextAt: DateTime.formatIso(DateTime.makeUnsafe(nextAt)) }
            : {}),
        },
      };
      return index < 0 ? [...all, snapshot] : all.with(index, snapshot);
    });
  });

  const saveResult = Effect.fn("SlackMonitor.saveResult")(function* (
    profile: BotStore.Profile,
    result: Effect.Success<ReturnType<SlackChecks.SlackChecks["Service"]["scan"]>>,
    reserve = false,
  ) {
    const data = yield* store.read();
    const current = data.profiles.find((bot) => bot.id === profile.id);
    if (
      !current?.slackState ||
      current.archived ||
      current.slackPaused ||
      current.slackState.since !== result.since ||
      current.slack?.reviewLimit !== profile.slack?.reviewLimit ||
      (reserve && !Equal.equals(current.slackState.reviews, profile.slackState?.reviews)) ||
      BotStore.scopeRevision(current, true) !== BotStore.scopeRevision(profile, true) ||
      current.purpose !== profile.purpose ||
      current.memory !== profile.memory
    )
      return false;
    const { updates, ...next } = result;
    const updated = {
      ...current,
      slackState: { ...next, alerts: mergeAlerts(current.slackState.alerts, updates) },
    };
    // Persist new work immediately. Idle minutes need only a periodic checkpoint, since replay
    // after a restart is a read and the last seen message IDs are already on disk.
    if (
      updates.length ||
      next.page ||
      current.slackState.page ||
      next.channelWindows?.some((w) => w.page) ||
      current.slackState.channelWindows?.some((w) => w.page) ||
      !Equal.equals(next.queue ?? [], current.slackState.queue ?? []) ||
      !Equal.equals(next.reviews ?? [], current.slackState.reviews ?? []) ||
      !Equal.equals(next.seen, current.slackState.seen) ||
      next.through - current.slackState.through >= 600_000
    ) {
      yield* store.save({
        ...data,
        profiles: data.profiles.map((b) => (b.id === profile.id ? updated : b)),
      });
      progress.delete(profile.id);
    } else {
      progress.set(profile.id, {
        through: next.through,
        ...(next.channelWindows ? { channelWindows: next.channelWindows } : {}),
        ...(next.followed ? { followed: next.followed } : {}),
      });
    }
    yield* publish(updated, reserve ? "checking" : "watching");
    return true;
  }, store.write.withPermit);

  const scan = Effect.fn("SlackMonitor.scan")(function* (id: string, manual: boolean) {
    const profile = (yield* store.read()).profiles.find((bot) => bot.id === id);
    if (!profile?.slack || !profile.slackState || profile.archived || profile.slackPaused)
      return null;
    const source = {
      ...profile,
      slack: yield* reviewConfig(profile.slack),
      slackState: { ...profile.slackState, ...progress.get(id) },
    };
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const plan = reviewPlan(source.slackState, source.slack.reviewLimit, now);
    if (
      !manual &&
      plan.full &&
      !source.slackState.alerts.some((a) => !a.done) &&
      (plan.nextAt === undefined || plan.nextAt > now)
    ) {
      yield* publish(source, "watching");
      return 60;
    }
    const options: Parameters<typeof checks.scan>[1] = {
      manual,
      // Charge an attempt before invoking Codex, even if it times out or T3 restarts.
      reserve: (result) => saveResult(profile, result, true),
    };
    const result = yield* checks.scan(source, options).pipe(
      Effect.catchIf(
        (error) => error.reason === "slack" && !!source.slackState.page,
        () => {
          // A cursor can expire during sleep. Replay from the last completed window.
          const { page: _page, ...slackState } = source.slackState;
          return checks.scan({ ...source, slackState }, options);
        },
      ),
      slots.withPermit,
    );
    yield* saveResult(profile, result);
    return SlackChecks.nextScanSeconds(result);
  });

  const run = Effect.fn("SlackMonitor.run")(function* (id: string, manual: boolean) {
    let failures = 0;
    let first = true;
    while (true) {
      const seconds = yield* scan(id, first && manual).pipe(
        Effect.tap(() => {
          failures = 0;
          return Effect.void;
        }),
        Effect.catch((error) => {
          const status =
            error.reason === "scope"
              ? "scope"
              : error.reason === "slack"
                ? "unavailable"
                : "failed";
          const delay = Math.min(60 * 2 ** failures++, 900);
          return SubscriptionRef.update(state, (all) =>
            all.map((entry) => (entry.botId === id ? { ...entry, status } : entry)),
          ).pipe(Effect.as(delay));
        }),
      );
      first = false;
      if (seconds === null) return;
      yield* Effect.sleep(`${seconds} seconds`);
    }
  });

  const configure = Effect.fn("SlackMonitor.configure")(function* (
    profile: BotStore.Profile,
    action: "start" | "manual" | "publish" | "replace" = "start",
  ) {
    if (action === "replace") {
      yield* FiberMap.remove(workers, profile.id);
      progress.delete(profile.id);
      if (!profile.slackState)
        yield* SubscriptionRef.update(state, (all) =>
          all.filter((entry) => entry.botId !== profile.id),
        );
    }
    if (!profile.slackState) return;
    if (profile.archived || profile.slackPaused) {
      yield* FiberMap.remove(workers, profile.id);
      progress.delete(profile.id);
      yield* publish(profile, "paused");
      return;
    }
    yield* publish(
      { ...profile, slackState: { ...profile.slackState, ...progress.get(profile.id) } },
      action === "publish" ? undefined : "checking",
    );
    if (action !== "publish")
      yield* FiberMap.run(workers, profile.id, run(profile.id, action === "manual"));
  });

  const start = store.read().pipe(
    Effect.flatMap(({ profiles }) =>
      Effect.forEach(profiles, (profile) => configure(profile), { discard: true }),
    ),
    Effect.catch(() =>
      Effect.logWarning("Could not load Slack watches. Check the local bot settings."),
    ),
  );
  return { start, configure, subscribe };
});
