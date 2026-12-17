import {
  BotError,
  botDocumentUrl,
  botIssueUrl,
  botGmailAddresses,
  type BotDrive,
  type BotDocument,
  type BotDriveInput,
  type ProjectId,
  type ThreadId,
  type ProviderInstanceId,
  type BotWatchCommand,
  type BotWatchInput,
  type BotWatchStatus,
  type BotWatchConfig,
  type BotOpenInput,
  type BotInsight,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as BotStore from "./BotStore.ts";
import * as FollowUps from "./FollowUps.ts";
import * as GitHubProjects from "./GitHubProjects.ts";
import * as ProjectChecks from "./ProjectChecks.ts";
import * as MailChecks from "./MailChecks.ts";
import * as LinkedDocs from "./LinkedDocs.ts";
import * as WatchState from "./WatchState.ts";

type Watch = WatchState.Watch;
type Status = BotWatchStatus["status"];
type Reviewer = NonNullable<ProviderInstance["reviewBot"]>;
type Gmail = Effect.Success<NonNullable<ProviderInstance["gmailWatch"]>>;
const nowMillis = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
const stale = () => new BotError({ reason: "watch" });
const invalid = () => new BotError({ reason: "scope" });

export const make = Effect.fn("BotWatches.make")(function* () {
  const github = yield* GitHubProjects.GitHubProjects;
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const gate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const store = yield* BotStore.BotRegistry;
  const disk = yield* WatchState.make();
  const uuid = (yield* SecureRandom.SecureRandom).uuidV4().pipe(Effect.orDie);
  const workers = yield* FiberMap.make<string>();
  const slots = yield* Semaphore.make(2);
  const state = yield* SubscriptionRef.make<readonly BotWatchStatus[]>([]);
  const subscribe = ({ botId }: typeof BotWatchInput.Type) =>
    SubscriptionRef.changes(state).pipe(
      Stream.map((all) =>
        botId ? all.filter((w) => w.botId === botId) : all.map(({ details: _details, ...s }) => s),
      ),
      Stream.changesWith((left, right) => Equal.equals(left, right)),
    );
  const watches = new Map<string, Watch>();
  const feeds = new Map<string, ProjectChecks.Feed>();
  const compared = new Map<string, string>();
  const previews = new Map<string, MailChecks.Previews>();
  const savedAt = new Map<string, number>();
  const lastErrors = new Map<string, readonly string[]>();
  const driveErrors = new Map<string, Set<string>>();
  const documents = new Map<string, LinkedDocs.Cache>();
  let unavailable = false;
  const publish = Effect.fn("BotWatches.publish")(function* (w: Watch, status?: Status) {
    const now = yield* nowMillis;
    const usage = WatchState.budget(w, now);
    const feed = feeds.get(w.botId);
    const pending = w.alerts.filter((a) => !a.done);
    yield* SubscriptionRef.update(state, (all) => {
      const idx = all.findIndex((s) => s.botId === w.botId);
      const item: BotWatchStatus = {
        botId: w.botId,
        watchId: w.watchId,
        status: w.paused ? "paused" : (status ?? all[idx]?.status ?? "watching"),
        pending: pending.length,
        ...(w.config.kind === "project" ? { feed: { digest: feed?.digest ?? null } } : {}),
        latest: pending[0]?.at ?? null,
        details: {
          config: w.config,
          ...(w.drive ? { drive: w.drive } : {}),
          driveUnavailable: [...(driveErrors.get(w.botId) ?? [])],
          ...(feed
            ? {
                syncedAt: DateTime.formatIso(DateTime.makeUnsafe(feed.received)),
                threadCount: feed.sources.reduce((n, s) => n + s.threads.length, 0),
              }
            : {}),
          checkedAt: w.checked ? DateTime.formatIso(DateTime.makeUnsafe(w.checked)) : null,
          alerts: w.alerts,
          followUps: FollowUps.upcoming(WatchState.followUps(w)),
          waiting:
            w.pendingComparisons ??
            w.mail.reduce(
              (n, m) => n + m.queue.filter((c) => !c.recheck || c.recheck.at <= now).length,
              0,
            ),
          full: w.mail.some((box) => box.queue.length >= 96),
          automatic: usage.automatic,
          tokens: usage.tokens,
          unavailable: lastErrors.get(w.botId) ?? [],
        },
      };
      return idx === -1 ? [...all, item] : all.with(idx, item);
    });
  });
  const persist = Effect.fn("BotWatches.persist")(function* (
    botId: string,
    watch: Watch | undefined,
    checkpoint = true,
  ) {
    if (unavailable) return yield* stale();
    if (checkpoint) {
      const next = [...watches.values()].filter((w) => w.botId !== botId);
      if (watch) next.push(watch);
      yield* disk.save(next);
      if (watch) savedAt.set(botId, watch.checked);
    }
    if (watch) watches.set(botId, watch);
    else {
      watches.delete(botId);
      previews.delete(botId);
      feeds.delete(botId);
      compared.delete(botId);
      lastErrors.delete(botId);
      driveErrors.delete(botId);
      documents.delete(botId);
      savedAt.delete(botId);
    }
  }, Effect.uninterruptible);

  const withProvider = Effect.fn("BotWatches.withProvider")(function* <A>(
    config: BotWatchConfig,
    use: (gmail: Gmail, reviewer: Reviewer) => Effect.Effect<A, BotError>,
  ) {
    const id = config.modelSelection.instanceId;
    return yield* gate
      .execute(
        id,
        Effect.gen(function* () {
          const instance = yield* registry.getInstance(id);
          if (!instance?.enabled || !instance.reviewBot || !(yield* instance.reviewBot.available))
            return yield* stale();
          if (!config.accounts.length)
            return yield* use(
              { mailbox: () => undefined, invalidate: Effect.void },
              instance.reviewBot,
            );
          if (!instance.gmailWatch) return yield* new BotError({ reason: "gmail" });
          return yield* use(yield* instance.gmailWatch, instance.reviewBot);
        }).pipe(Effect.scoped),
      )
      .pipe(Effect.catchCauseIf(Cause.hasInterruptsOnly, () => Effect.fail(stale())));
  });

  const profileFor = Effect.fn("BotWatches.profileFor")(function* (botId: string) {
    const profile = (yield* store.read()).profiles.find((b) => b.id === botId);
    if (!profile || profile.archived) return yield* new BotError({ reason: "missing" });
    return profile;
  });

  const withMail = Effect.fn("BotWatches.withMail")(function* <A>(
    instanceId: ProviderInstanceId,
    refresh: boolean,
    use: (mail: Gmail) => Effect.Effect<A, BotError>,
  ) {
    return yield* gate.execute(
      instanceId,
      Effect.gen(function* () {
        const instance = yield* registry.getInstance(instanceId);
        if (!instance?.enabled || !instance.gmailWatch)
          return yield* new BotError({ reason: "gmail" });
        if (refresh && instance.refreshGmail) yield* instance.refreshGmail;
        return yield* use(yield* instance.gmailWatch);
      }).pipe(Effect.scoped),
    );
  });

  const driveAccounts = ({ instanceId, accounts }: typeof BotDriveInput.Type) =>
    withMail(instanceId, true, (mail) => LinkedDocs.options(mail, accounts));

  const verifyDrive = Effect.fn("BotWatches.verifyDrive")(function* (drive: BotDrive) {
    const [first, ...rest] = drive.accounts;
    const matches = yield* withMail(drive.instanceId, false, (mail) =>
      LinkedDocs.options(mail, [first.address, ...rest.map((r) => r.address)]),
    );
    if (
      !drive.accounts.every((a) =>
        matches.some((m) => a.address === m.address && a.identity === m.identity),
      )
    )
      return yield* new BotError({ reason: "drive" });
  });

  type LinkedRequest = {
    threadId: ThreadId;
    projectId: ProjectId;
    instanceId: ProviderInstanceId;
    address: string;
    messageId: string;
  };
  const linkedAccess = Effect.fn("BotWatches.linkedAccess")(function* ({
    threadId,
    projectId,
    instanceId,
    address,
    messageId,
  }: LinkedRequest) {
    const { profile, thread } = yield* store.binding(threadId, projectId, instanceId);
    if (profile.archived || profile.slack || thread.slackAppTopic) return yield* invalid();
    const mailbox = botGmailAddresses(profile.gmail).includes(address);
    let grant = profile.drive;
    let only: readonly BotDocument[] | undefined;
    if (thread.issueUrl && thread.insightTopic) {
      // An issue finding can revisit only its own cited messages and documents.
      const watch = watches.get(profile.id);
      const finding = watch?.alerts.find(
        (a) => a.topic === thread.insightTopic && a.version === thread.insightVersion,
      );
      const issue = finding?.evidence[0];
      const source = finding?.evidence.find(
        (e) => e.kind === "gmail" && e.address === address && e.messageId === messageId,
      );
      if (
        !watch ||
        watch.paused ||
        watch.config.kind !== "project" ||
        !watch.config.accounts.some((a) => a === address) ||
        issue?.kind !== "issue" ||
        botIssueUrl(issue) !== thread.issueUrl ||
        source?.kind !== "gmail" ||
        !source.documents?.length
      )
        return yield* invalid();
      only = source.documents;
      if (!mailbox) grant = watch.drive;
    } else if (!mailbox) return yield* invalid();
    const row = grant?.accounts.find((entry) => entry.address === address);
    if (!row || grant?.instanceId !== instanceId) return yield* invalid();
    return { profile, row, only };
  });
  const readLinkedDocs = Effect.fn("BotWatches.readLinkedDocs")(function* (input: LinkedRequest) {
    const { instanceId, address, messageId } = input;
    const access = yield* linkedAccess(input);
    const { profile, row, only } = access;
    const documents = yield* withMail(instanceId, false, (mail) => {
      const reader = mail.mailbox(address);
      if (!reader || !MailChecks.matches(profile, address, reader)) return Effect.fail(invalid());
      return LinkedDocs.read(reader, row, messageId, only ? { only } : {});
    });
    if (!Equal.equals(access, yield* linkedAccess(input))) return yield* invalid();
    return {
      documents: documents.map(({ id, title, excerpt }) => ({
        title,
        excerpt,
        url: botDocumentUrl(address, id),
      })),
    };
  });
  const active = Effect.fn("BotWatches.active")(function* (watch: Watch) {
    const current = watches.get(watch.botId);
    if (current?.watchId !== watch.watchId || current.paused || current.since !== watch.since)
      return yield* stale();
    const profile = yield* profileFor(watch.botId);
    if (
      BotStore.scopeRevision(profile) !== watch.scope ||
      watch.mail.length !== watch.config.accounts.length ||
      watch.mail.some((box, i) => box.address !== watch.config.accounts[i]) ||
      !MailChecks.allowedAccounts(profile, watch.config)
    )
      return yield* invalid();
    return { profile, current };
  });

  const scan = Effect.fn("BotWatches.scan")(function* (watch: Watch, manual: boolean) {
    const { profile } = yield* active(watch);
    const now = yield* nowMillis;
    const feed = feeds.get(watch.botId);
    if (watch.config.kind === "project") {
      if (!feed || now - feed.received > 8 * 60_000) {
        feeds.delete(watch.botId);
        compared.delete(watch.botId);
        yield* publish(watch, "sources");
        return 60;
      }
      const usage = WatchState.budget(watch, now);
      const due =
        usage.allowed &&
        now - usage.last >= 300_000 &&
        watch.compared?.some((row) => row.recheck && row.recheck.at <= now);
      const interval =
        due || compared.get(watch.botId) !== feed.digest
          ? 60_000
          : watch.pendingComparisons
            ? 300_000
            : 600_000;
      if (!manual && watch.checked && now - watch.checked < interval) {
        yield* publish(watch, "watching");
        return 60;
      }
      yield* publish(watch, "checking");
    }
    return yield* withProvider(watch.config, (gmail, reviewer) =>
      Effect.gen(function* () {
        const blocked: string[] = [];
        const unavailableDocs = driveErrors.get(watch.botId) ?? new Set<string>();
        driveErrors.set(watch.botId, unavailableDocs);
        const save = Effect.fn("BotWatches.checkpoint")(function* (
          next: Watch,
          reserve: boolean,
          updates: readonly BotInsight[] = [],
          retired?: ReadonlySet<string>,
        ) {
          const latest = yield* active(watch);
          if (
            (feed && feeds.get(watch.botId)?.digest !== feed.digest) ||
            profile.purpose !== latest.profile.purpose ||
            profile.memory !== latest.profile.memory ||
            !Equal.equals(profile.drive, latest.profile.drive) ||
            !Equal.equals(watch.drive, latest.current.drive)
          )
            return yield* stale();
          const value = {
            ...next,
            alerts: WatchState.mergeInsights(
              retired?.size
                ? latest.current.alerts.map((a) =>
                    retired.has(a.topic) ? { ...a, done: true } : a,
                  )
                : latest.current.alerts,
              updates,
            ),
          };
          const changed =
            reserve ||
            updates.length > 0 ||
            !Equal.equals(latest.current.alerts, value.alerts) ||
            !Equal.equals(latest.current.compared, value.compared) ||
            !Equal.equals(latest.current.reviews, value.reviews) ||
            value.mail.some(
              (m, i) =>
                m.page ||
                latest.current.mail[i]?.page ||
                !Equal.equals(m.queue, latest.current.mail[i]?.queue) ||
                !Equal.equals(m.seen, latest.current.mail[i]?.seen),
            );
          yield* persist(
            watch.botId,
            value,
            !!changed || now - (savedAt.get(watch.botId) ?? 0) > 600_000,
          );
          const blockedAccounts = value.mail
            .filter((box) => blocked.includes(box.address) || box.queue.some((m) => m.retryAt))
            .map((m) => m.address);
          lastErrors.set(watch.botId, blockedAccounts);
          yield* publish(
            value,
            reserve ? "checking" : blockedAccounts.length ? "gmail" : "watching",
          );
        }, store.write.withPermit);
        if (watch.config.kind === "project") {
          if (!feed) return yield* stale();
          const cache: LinkedDocs.Cache = documents.get(watch.botId) ?? new Map();
          for (const [key, item] of cache) {
            if (manual || now - item.at >= 15 * 60_000) cache.delete(key);
          }
          documents.set(watch.botId, cache);
          yield* ProjectChecks.scan({
            watch,
            config: watch.config,
            profile,
            feed,
            now,
            manual,
            github,
            gmail,
            driveErrors: unavailableDocs,
            cache,
            reviewer,
            save,
          });
          compared.set(watch.botId, feed.digest);
          return 60;
        }
        const preview: MailChecks.Previews = previews.get(watch.botId) ?? new Map();
        previews.set(watch.botId, preview);
        const { mail, unavailable: missing } = yield* MailChecks.collect(
          gmail,
          watch,
          now,
          preview,
        );
        blocked.push(...missing);
        if (blocked.length) yield* gmail.invalidate;
        const pass = {
          ...watch,
          mail,
          checked: blocked.length === mail.length ? watch.checked : now,
        };
        const box = MailChecks.nextMailbox(pass, blocked, now, manual);

        if (!box) {
          yield* save(pass, false);
          return blocked.length ? 120 : mail.some((m) => m.page) ? 5 : 60;
        }
        const { reviews } = WatchState.budget(watch, now);
        let reserved = false;
        let tokens = 0;
        const charged = () => ({
          ...pass,
          reviews: [...reviews, { at: now, manual, tokens }],
        });
        const result = yield* MailChecks.review(
          gmail,
          reviewer,
          profile,
          pass,
          box,
          now,
          manual,
          preview,
          unavailableDocs,
          () =>
            save(charged(), true).pipe(
              Effect.tap(() => {
                reserved = true;
                return Effect.void;
              }),
            ),
          (n) => {
            tokens += n;
          },
        );
        yield* save({ ...(reserved ? charged() : pass), mail: result.mail }, false, result.updates);
        MailChecks.discardOldPreviews(preview, result.mail);
        return 60;
      }),
    );
  });

  const run = Effect.fn("BotWatches.run")(function* (id: string, manual: boolean) {
    let failures = 0;
    let first = true;
    while (true) {
      const watch = watches.get(id);
      if (!watch || watch.paused) return;
      const seconds = yield* scan(watch, manual && first).pipe(
        slots.withPermit,
        Effect.tap(() => {
          failures = 0;
          return Effect.void;
        }),
        Effect.catch((error) => {
          const current = watches.get(id);
          const status =
            error.reason === "scope" ||
            error.reason === "gmail" ||
            error.reason === "analysis" ||
            error.reason === "access"
              ? error.reason
              : "failed";
          if (!current || current.watchId !== watch.watchId) return Effect.succeed(null);
          return publish(current, status).pipe(Effect.as(Math.min(60 * 2 ** failures++, 900)));
        }),
      );
      first = false;
      if (seconds === null) return;
      yield* Effect.sleep(`${seconds} seconds`);
    }
  });

  const configure = Effect.fn("BotWatches.configure")(function* (
    profile: BotStore.Profile,
    manual = false,
  ) {
    const id = profile.id;
    const watch = watches.get(id);
    if (!watch) return;
    documents.delete(id);
    driveErrors.delete(id);
    if (profile.archived || watch.paused || watch.scope !== BotStore.scopeRevision(profile)) {
      yield* FiberMap.remove(workers, id);
      previews.delete(id);
      feeds.delete(id);
      compared.delete(id);
      if (profile.archived) {
        if (!watch.paused)
          yield* persist(id, { ...WatchState.cancelFollowUp(watch), paused: true });
        yield* SubscriptionRef.update(state, (all) => all.filter((s) => s.botId !== id));
      } else yield* publish(watch, "scope");
      return;
    }
    if (watch.config.kind === "project" && !feeds.has(id)) {
      yield* publish(watch, "sources");
      return;
    }
    yield* publish(watch, "checking");
    yield* FiberMap.run(workers, id, run(id, manual));
  });

  const start = Effect.gen(function* () {
    for (const watch of yield* disk.read()) watches.set(watch.botId, watch);
    if (watches.size) {
      for (const profile of (yield* store.read()).profiles) yield* configure(profile);
    }
  }).pipe(
    Effect.catch(() => {
      unavailable = true;
      return Effect.logWarning("Could not load bot watches. Check the private watch file.");
    }),
  );

  const change = Effect.fn("BotWatches.change")(function* (input: BotWatchCommand) {
    const { botId } = input;
    if (input.type === "drive" && input.drive) yield* verifyDrive(input.drive);
    if (input.type === "start") {
      const profile = yield* profileFor(botId);
      const { config } = input;
      if (!MailChecks.allowedAccounts(profile, config) || watches.has(botId))
        return yield* invalid();
      const now = yield* nowMillis;
      const boxes = yield* withProvider(config, (gmail) =>
        Effect.gen(function* () {
          const linked = MailChecks.mailboxes(profile, config, gmail, now).filter(
            (m) => m !== null,
          );
          if (linked.length !== config.accounts.length) {
            yield* gmail.invalidate;
            return yield* new BotError({ reason: "gmail" });
          }
          return linked;
        }),
      );
      return yield* store.write.withPermit(
        Effect.gen(function* () {
          const current = yield* profileFor(botId);
          const scope = BotStore.scopeRevision(current);
          if (watches.has(botId) || scope !== BotStore.scopeRevision(profile))
            return yield* stale();
          yield* persist(botId, {
            botId,
            watchId: config.kind === "project" ? config.approvalId : yield* uuid,
            scope,
            config,
            mail: boxes,
            since: now,
            checked: 0,
            alerts: [],
            reviews: [],
            paused: false,
          });
          yield* configure(current);
        }),
      );
    }
    yield* store.write.withPermit(
      Effect.gen(function* () {
        const profile = yield* profileFor(botId);
        const watch = watches.get(botId);
        if (watch?.watchId !== input.watchId) return yield* stale();
        if (input.type === "drive") {
          if (
            profile.gmail ||
            watch.config.kind !== "project" ||
            (input.drive &&
              !LinkedDocs.allowed(
                input.drive,
                watch.config.modelSelection.instanceId,
                watch.config.accounts,
              ))
          )
            return yield* invalid();
          yield* FiberMap.remove(workers, botId);
          const { drive: _drive, ...current } = watch;
          const updated = input.drive ? { ...current, drive: input.drive } : current;
          yield* persist(botId, updated);
          driveErrors.delete(botId);
          compared.delete(botId);
          yield* configure(profile);
          return;
        }
        if (input.type === "threads") {
          if (
            watch.config.kind !== "project" ||
            watch.paused ||
            BotStore.scopeRevision(profile) !== watch.scope
          )
            return yield* invalid();
          const before = feeds.get(botId);
          const feed = ProjectChecks.receive(watch.config, input, yield* nowMillis, before);
          if (!feed) return yield* invalid();
          feeds.set(botId, feed);
          if (!before) yield* configure(profile);
          else yield* publish(watch);
          return;
        }
        if (input.type === "stop") {
          yield* persist(botId, undefined);
          yield* FiberMap.remove(workers, botId);
          yield* SubscriptionRef.update(state, (all) => all.filter((s) => s.botId !== botId));
          return;
        }
        if (input.type === "pause") {
          if (watch.paused === input.paused) return;
          const now = yield* nowMillis;
          const mail = watch.mail.map(({ identity, address }) => ({
            identity,
            address,
            through: now,
            seen: [],
            queue: [],
          }));
          yield* persist(botId, {
            ...WatchState.cancelFollowUp(watch),
            paused: input.paused,
            since: now,
            mail,
          });
          yield* configure(profile);
          return;
        }
        if (input.type === "cancelFollowUp") {
          if (!WatchState.followUps(watch).some((check) => check.id === input.id))
            return yield* stale();
          // A result already in flight must not recreate a cancelled follow-up.
          yield* FiberMap.remove(workers, botId);
          yield* persist(botId, WatchState.cancelFollowUp(watch, input.id));
          yield* configure(profile);
          return;
        }
        if (input.type === "review") {
          const status = (yield* SubscriptionRef.get(state)).find((s) => s.botId === botId);
          if (watch.paused || status?.status === "checking") return yield* stale();
          yield* configure(profile, true);
          return;
        }
        const alert = watch.alerts.find(
          (item) => item.topic === input.topic && item.version === input.version,
        );
        if (!alert) return yield* stale();
        const updated = {
          ...watch,
          alerts: watch.alerts.map((a) => (a === alert ? { ...a, done: input.done } : a)),
        };
        yield* persist(botId, updated);
        yield* publish(updated);
      }),
    );
  });

  const insight = Effect.fn("BotWatches.insight")(function* (
    profile: BotStore.Profile,
    ref: NonNullable<typeof BotOpenInput.Type.insight>,
    instanceId: BotWatchConfig["modelSelection"]["instanceId"],
  ) {
    const watch = watches.get(profile.id);
    if (
      watch?.watchId !== ref.watchId ||
      watch.scope !== BotStore.scopeRevision(profile) ||
      watch.config.modelSelection.instanceId !== instanceId
    )
      return yield* stale();
    const alert = watch.alerts.find((a) => a.topic === ref.topic && a.version === ref.version);
    if (!alert) return yield* stale();
    return alert;
  });
  return {
    start,
    configure,
    change,
    subscribe,
    insight,
    driveAccounts,
    verifyDrive,
    readLinkedDocs,
  };
});
