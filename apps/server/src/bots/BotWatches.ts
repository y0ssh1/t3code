import {
  BotError,
  botDocumentUrl,
  botIssueUrl,
  botGmailAddresses,
  type BotDrive,
  type BotEdit,
  type BotDocument,
  type BotDriveInput,
  type ProjectId,
  type ThreadId,
  type ProviderInstanceId,
  type BotWatchCommand,
  type BotWatchInput,
  type BotMailHistoryInput,
  type BotWatchStatus,
  type BotWatchConfig,
  type BotOpenInput,
  type BotInsight,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as DesktopBrowserChannel from "../preview/DesktopBrowserChannel.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as BotStore from "./BotStore.ts";
import * as FollowUps from "./FollowUps.ts";
import * as GitHubProjects from "./GitHubProjects.ts";
import * as ProjectChecks from "./ProjectChecks.ts";
import * as MailChecks from "./MailChecks.ts";
import * as MailHistory from "./MailHistory.ts";
import * as LinkedDocs from "./LinkedDocs.ts";
import * as Uniiinc from "./Uniiinc.ts";
import * as WatchState from "./WatchState.ts";

type Watch = WatchState.Watch;
type Status = BotWatchStatus["status"];
type Reviewer = NonNullable<ProviderInstance["reviewBot"]>;
type Gmail = Effect.Success<NonNullable<ProviderInstance["gmailWatch"]>>;
const nowMillis = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
const stale = () => new BotError({ reason: "watch" });
const invalid = () => new BotError({ reason: "scope" });

function watchScope(profile: BotStore.Profile, config: BotWatchConfig) {
  return BotStore.scopeRevision(profile, config.kind === "project" && config.includeSlack);
}

export const make = Effect.fn("BotWatches.make")(function* () {
  const github = yield* GitHubProjects.GitHubProjects;
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const gate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const store = yield* BotStore.BotRegistry;
  const reviewConfig = yield* BotStore.makeReviewConfig();
  const disk = yield* WatchState.make();
  const history = yield* MailHistory.make();
  const chats = yield* Uniiinc.make();
  const uuid = (yield* SecureRandom.SecureRandom).uuidV4().pipe(Effect.orDie);
  const workers = yield* FiberMap.make<string>();
  const slots = yield* Semaphore.make(2);
  const state = yield* SubscriptionRef.make<readonly BotWatchStatus[]>([]);
  const subscribe = ({ botId, boardId }: typeof BotWatchInput.Type) =>
    SubscriptionRef.changes(state).pipe(
      Stream.map((all) =>
        boardId
          ? all.filter((w) => w.boardId === boardId && (!botId || w.botId === botId))
          : botId
            ? all.filter(
                (w) =>
                  w.botId === botId &&
                  (w.details?.config.kind !== "project" || !w.details.config.boardId),
              )
            : all.map(({ details: _details, ...s }) => s),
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
    const feed = feeds.get(w.watchId);
    const pending = w.alerts.filter((a) => !a.done);
    const uniiinc = chats.details(w);
    yield* SubscriptionRef.update(state, (all) => {
      const idx = all.findIndex((s) => s.watchId === w.watchId);
      const item: BotWatchStatus = {
        botId: w.botId,
        watchId: w.watchId,
        status: w.paused ? "paused" : (status ?? all[idx]?.status ?? "watching"),
        pending: pending.length,
        ...(w.config.kind === "project"
          ? {
              boardId: WatchState.watchBoard(w.config)!,
              ...(w.config.projects.length ? { feed: { digest: feed?.digest ?? null } } : {}),
            }
          : {}),
        latest: pending[0]?.at ?? null,
        details: {
          config: w.config,
          ...(uniiinc?.length && { uniiinc }),
          ...(w.drive ? { drive: w.drive } : {}),
          driveUnavailable: [...(driveErrors.get(w.watchId) ?? [])],
          ...(feed
            ? {
                syncedAt: DateTime.formatIso(DateTime.makeUnsafe(feed.received)),
                threadCount: feed.sources.reduce((n, s) => n + s.threads.length, 0),
              }
            : {}),
          checkedAt: w.checked ? DateTime.formatIso(DateTime.makeUnsafe(w.checked)) : null,
          alerts: w.alerts,
          ...(w.config.kind === "gmail" ? { recordInputs: WatchState.recordsMailInputs(w) } : {}),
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
          unavailable: lastErrors.get(w.watchId) ?? [],
        },
      };
      return idx === -1 ? [...all, item] : all.with(idx, item);
    });
  });
  const persist = Effect.fn("BotWatches.persist")(function* (
    watchId: string,
    watch: Watch | undefined,
    checkpoint = true,
  ) {
    if (unavailable) return yield* stale();
    if (checkpoint) {
      const next = [...watches.values()].filter((w) => w.watchId !== watchId);
      if (watch) next.push(watch);
      yield* disk.save(next);
      if (watch) savedAt.set(watchId, watch.checked);
    }
    if (watch) watches.set(watchId, watch);
    else {
      watches.delete(watchId);
      previews.delete(watchId);
      feeds.delete(watchId);
      compared.delete(watchId);
      lastErrors.delete(watchId);
      driveErrors.delete(watchId);
      documents.delete(watchId);
      savedAt.delete(watchId);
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

  const profileFor = Effect.fn("BotWatches.profileFor")(function* (
    botId: string,
    config?: BotWatchConfig,
  ) {
    const data = yield* store.read();
    const profile = data.profiles.find((b) => b.id === botId);
    if (!profile || profile.archived) return yield* new BotError({ reason: "missing" });
    if (config?.kind === "project") {
      const board = BotStore.boardFor(data.boards, botId, WatchState.watchBoard(config)!);
      if (
        !board ||
        board.githubProject.toLowerCase() !== config.githubProject.toLowerCase() ||
        (config.boardId
          ? config.boardId !== board.id
          : config.githubProject !== profile.githubProject)
      )
        return yield* invalid();
    }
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
    if (profile.archived || thread.slackTopic || thread.slackAppTopic) return yield* invalid();
    const mailbox = botGmailAddresses(profile.gmail).includes(address);
    let grant = profile.drive;
    let only: readonly BotDocument[] | undefined;
    if (thread.issueUrl && thread.insightTopic) {
      // An issue finding can revisit only its own cited messages and documents.
      const watch = [...watches.values()].find(
        (w) =>
          w.botId === profile.id &&
          w.config.kind === "project" &&
          (thread.boardId
            ? thread.boardId === WatchState.watchBoard(w.config)
            : !w.config.boardId && w.config.githubProject === profile.githubProject),
      );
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
    const current = watches.get(watch.watchId);
    if (
      current?.watchId !== watch.watchId ||
      current.paused ||
      current.since !== watch.since ||
      current.scope !== watch.scope ||
      !Equal.equals(current.config, watch.config)
    )
      return yield* stale();
    const profile = yield* profileFor(watch.botId, watch.config);
    if (
      watchScope(profile, watch.config) !== watch.scope ||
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
    const local = watch.config.kind === "project" && !watch.config.projects.length;
    const feed = local ? { sources: [], digest: "", received: now } : feeds.get(watch.watchId);
    if (watch.config.kind === "project") {
      if (!feed || now - feed.received > 8 * 60_000) {
        feeds.delete(watch.watchId);
        compared.delete(watch.watchId);
        yield* publish(watch, "sources");
        return 60;
      }
      const usage = WatchState.budget(watch, now);
      const due =
        usage.allowed &&
        now - usage.last >= 300_000 &&
        watch.compared?.some((row) => row.recheck && row.recheck.at <= now);
      const interval =
        due || compared.get(watch.watchId) !== feed.digest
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
    const config = yield* reviewConfig(watch.config);
    return yield* withProvider(watch.config, (gmail, reviewer) =>
      Effect.gen(function* () {
        const blocked: string[] = [];
        const records: { event: MailHistory.Event; replay?: MailHistory.Replay | undefined }[] = [];
        let answered: ReadonlySet<BotInsight> | undefined;
        let chatReply: BotInsight | undefined;
        const unavailableDocs = driveErrors.get(watch.watchId) ?? new Set<string>();
        driveErrors.set(watch.watchId, unavailableDocs);
        const save = Effect.fn("BotWatches.checkpoint")(function* (
          next: Watch,
          reserve: boolean,
          updates: readonly BotInsight[] = [],
          retired?: ReadonlySet<string>,
        ) {
          const latest = yield* active(watch);
          if (
            (!local && feed && feeds.get(watch.watchId)?.digest !== feed.digest) ||
            (watch.config.kind === "project" &&
              watch.config.includeSlack &&
              (profile.slackPaused !== latest.profile.slackPaused ||
                !Equal.equals(profile.slackState?.alerts, latest.profile.slackState?.alerts))) ||
            profile.purpose !== latest.profile.purpose ||
            profile.memory !== latest.profile.memory ||
            !Equal.equals(profile.drive, latest.profile.drive) ||
            !Equal.equals(watch.uniiinc, latest.current.uniiinc) ||
            !Equal.equals(watch.drive, latest.current.drive)
          )
            return yield* stale();
          const value = {
            ...next,
            ...(latest.current.recordInputs !== undefined && {
              recordInputs: latest.current.recordInputs,
            }),
            alerts: WatchState.mergeInsights(
              latest.current.alerts.map((a) => {
                // A manual change replaces the finding object while the scan is in flight.
                if (answered?.has(a)) {
                  records.push({
                    event: {
                      type: "handled",
                      topic: a.topic,
                      version: a.version,
                      reason: chatReply === a ? "uniiinc" : "sent",
                    },
                  });
                  return { ...a, done: true };
                }
                return retired?.has(a.topic) ? { ...a, done: true } : a;
              }),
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
                m.lastSent !== latest.current.mail[i]?.lastSent ||
                !Equal.equals(m.sentPage, latest.current.mail[i]?.sentPage) ||
                !Equal.equals(m.queue, latest.current.mail[i]?.queue) ||
                !Equal.equals(m.seen, latest.current.mail[i]?.seen),
            );
          yield* persist(
            watch.watchId,
            value,
            !!changed || now - (savedAt.get(watch.watchId) ?? 0) > 600_000,
          );
          for (const { event, replay } of records.splice(0))
            yield* history.write(value, now, event, replay);
          const blockedAccounts = value.mail
            .filter((box) => blocked.includes(box.address) || box.queue.some((m) => m.retryAt))
            .map((m) => m.address);
          lastErrors.set(watch.watchId, blockedAccounts);
          yield* publish(
            value,
            reserve ? "checking" : blockedAccounts.length ? "gmail" : "watching",
          );
        }, store.write.withPermit);
        if (config.kind === "project") {
          if (!feed) return yield* stale();
          const cache: LinkedDocs.Cache = documents.get(watch.watchId) ?? new Map();
          for (const [key, item] of cache) {
            if (manual || now - item.at >= 15 * 60_000) cache.delete(key);
          }
          documents.set(watch.watchId, cache);
          yield* ProjectChecks.scan({
            watch,
            config,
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
          compared.set(watch.watchId, feed.digest);
          return 60;
        }
        const preview: MailChecks.Previews = previews.get(watch.watchId) ?? new Map();
        previews.set(watch.watchId, preview);
        const scan = yield* MailChecks.collect(gmail, watch, now, preview);
        const { mail, unavailable: missing, scans } = scan;
        chatReply = yield* chats.scan(watch, gmail, scan, now, preview);
        if (chatReply) scan.answered.add(chatReply);
        answered = scan.answered;
        for (const event of scans) records.push({ event });
        blocked.push(...missing);
        if (blocked.length) yield* gmail.invalidate;
        const pass = {
          ...watch,
          mail,
          alerts: watch.alerts.map((a) => (scan.answered.has(a) ? { ...a, done: true } : a)),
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
          { ...pass, config },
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
        const event = {
          type: "review",
          mailbox: mail.indexOf(box),
          manual,
          tokens,
          items: result.items,
        } as const;
        if (result.error) {
          yield* history.write(watch, now, event);
          return yield* result.error;
        }
        records.push({ event, replay: result.replay });
        yield* save({ ...(reserved ? charged() : pass), mail: result.mail }, false, result.updates);
        MailChecks.discardOldPreviews(preview, result.mail, [...watch.alerts, ...result.updates]);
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
          if (status !== "analysis") chats.clear(current);
          return publish(current, status).pipe(Effect.as(Math.min(60 * 2 ** failures++, 900)));
        }),
      );
      first = false;
      if (seconds === null) return;
      yield* Effect.sleep(`${seconds} seconds`);
    }
  });

  const configureWatch = Effect.fn("BotWatches.configureWatch")(function* (
    profile: BotStore.Profile,
    id: string,
    manual = false,
  ) {
    const watch = watches.get(id);
    if (!watch) return;
    documents.delete(id);
    driveErrors.delete(id);
    const boardId = WatchState.watchBoard(watch.config);
    const detached =
      boardId && !BotStore.boardFor((yield* store.read()).boards, profile.id, boardId);
    if (
      profile.archived ||
      detached ||
      watch.paused ||
      watch.scope !== watchScope(profile, watch.config)
    ) {
      yield* FiberMap.remove(workers, id);
      chats.clear(watch);
      previews.delete(id);
      feeds.delete(id);
      compared.delete(id);
      if (profile.archived || detached) {
        if (!watch.paused)
          yield* persist(id, { ...WatchState.cancelFollowUp(watch), paused: true });
        yield* SubscriptionRef.update(state, (all) => all.filter((s) => s.watchId !== id));
      } else yield* publish(watch, "scope");
      return;
    }
    if (watch.config.kind === "project" && watch.config.projects.length && !feeds.has(id)) {
      yield* publish(watch, "sources");
      return;
    }
    yield* publish(watch, "checking");
    yield* FiberMap.run(workers, id, run(id, manual));
  });

  const configure = Effect.fn("BotWatches.configure")(function* (
    profile: BotStore.Profile,
    boardId?: string,
    slackOnly = false,
  ) {
    for (const watch of watches.values()) {
      if (
        watch.botId !== profile.id ||
        (slackOnly && !(watch.config.kind === "project" && watch.config.includeSlack)) ||
        (boardId && WatchState.watchBoard(watch.config) !== boardId)
      )
        continue;
      yield* configureWatch(profile, watch.watchId);
    }
  });
  const start = Effect.gen(function* () {
    for (const watch of yield* disk.read()) watches.set(watch.watchId, watch);
    if (watches.size) {
      for (const profile of (yield* store.read()).profiles) {
        if (BotStore.isLegacySlack(profile)) {
          const before = BotStore.scopeRevision(profile, true);
          for (const watch of watches.values()) {
            if (
              watch.botId === profile.id &&
              watch.scope === before &&
              watch.config.kind === "project" &&
              !watch.config.includeSlack
            )
              watches.set(watch.watchId, { ...watch, scope: BotStore.scopeRevision(profile) });
          }
        }
        yield* configure(profile);
      }
    }
  }).pipe(
    Effect.catch(() => {
      unavailable = true;
      return Effect.logWarning("Could not load bot watches. Check the private watch file.");
    }),
  );

  const mailHistory = Effect.fn("BotWatches.mailHistory")(function* ({
    botId,
    watchId,
    accounts,
  }: typeof BotMailHistoryInput.Type) {
    const watch = watches.get(watchId);
    if (watch?.botId !== botId || watch.config.kind !== "gmail") return yield* invalid();
    const now = yield* nowMillis;
    const reviews = yield* history.recent(watch, now);
    const profile = yield* profileFor(botId);
    if (watch.scope !== watchScope(profile, watch.config)) return yield* invalid();
    const current = watches.get(watchId);
    if (
      !current ||
      !Equal.equals(current.config.accounts, watch.config.accounts) ||
      (accounts && !Equal.equals(accounts, current.config.accounts))
    )
      return yield* stale();
    const queue = current.mail.flatMap((box, mailbox) =>
      box.queue
        .filter((entry) => !entry.recheck || entry.recheck.at <= now)
        .map((entry) => ({ mailbox, entry })),
    );
    const order = MailChecks.reviewOrder(now);
    const waiting = queue
      .sort((a, b) => order(a.entry, b.entry))
      .slice(0, 12)
      .map(({ mailbox, entry }) => ({ mailbox, messageId: entry.id, receivedAt: entry.at }));
    return { waiting, waitingCount: queue.length, reviews };
  });

  const prepareMailEdit = Effect.fn("BotWatches.prepareMailEdit")(function* (input: BotEdit) {
    const edit = input.watch;
    if (!edit?.accounts) return [];
    const watch = watches.get(edit.watchId);
    if (
      watch?.botId !== input.botId ||
      watch.config.kind !== "gmail" ||
      !Equal.equals(edit.previous, watch.config.accounts)
    )
      return yield* stale();
    const added = edit.accounts.filter((address) => !edit.previous.includes(address));
    if (!added.length) return [];
    return yield* withMail(watch.config.modelSelection.instanceId, true, (mail) =>
      Effect.forEach(added, (address) => {
        const reader = mail.mailbox(address);
        return reader
          ? Effect.succeed({ address, identity: reader.identity })
          : Effect.fail(new BotError({ reason: "gmail" }));
      }),
    );
  });

  // Called under BotRegistry.write, after any provider lookups have finished.
  const saveMailEdit = Effect.fn("BotWatches.saveMailEdit")(function* (
    before: BotStore.Profile,
    after: BotStore.Profile,
    edit: BotEdit["watch"],
    added: Effect.Success<ReturnType<typeof prepareMailEdit>>,
    original: BotStore.Registry,
    next: BotStore.Registry,
  ) {
    if (unavailable) return yield* stale();
    const all = [...watches.values()];
    const current = all.find((w) => w.botId === before.id && w.config.kind === "gmail");
    if (
      current?.watchId !== edit?.watchId ||
      (current && !Equal.equals(current.config.accounts, edit?.previous))
    )
      return yield* stale();
    const now = yield* nowMillis;
    const changes = new Map<string, Watch | undefined>();
    for (const watch of all) {
      if (watch.botId !== before.id) continue;
      const { config, watchId } = watch;
      if (config.kind === "project") {
        // Only carry forward project approvals whose original sources are still available.
        if (
          watch.scope !== watchScope(before, config) ||
          !MailChecks.allowedAccounts(after, config) ||
          (before.gmail && !after.gmail && config.accounts.length) ||
          (!before.gmail && after.gmail && watch.drive) ||
          (config.includeSlack && BotStore.slackSourceChanged(before.slack, after.slack))
        )
          continue;
        changes.set(watchId, { ...watch, scope: watchScope(after, config) });
        continue;
      }
      if (!edit) return yield* stale();
      if (!edit.accounts) {
        changes.set(watchId, undefined);
        continue;
      }
      const updated = { ...config, accounts: edit.accounts };
      if (watch.scope !== watchScope(before, config) || !MailChecks.allowedAccounts(after, updated))
        return yield* invalid();
      const mail: WatchState.Mailbox[] = [];
      for (const address of updated.accounts) {
        const retained = watch.mail.find((box) => box.address === address);
        const linked = added.find((box) => box.address === address);
        if (retained) mail.push(retained);
        else if (linked) mail.push({ ...linked, since: now, through: now, seen: [], queue: [] });
        else return yield* stale();
      }
      changes.set(watchId, {
        ...WatchState.editMailboxes(watch, updated, mail),
        scope: watchScope(after, updated),
      });
    }
    yield* store.save(next);
    if (!changes.size) return yield* configure(after);
    const saved = all.flatMap((watch) =>
      changes.has(watch.watchId) ? (changes.get(watch.watchId) ?? []) : watch,
    );
    yield* disk.save(saved).pipe(Effect.tapError(() => store.save(original)));
    for (const [id, watch] of changes) {
      yield* FiberMap.remove(workers, id);
      yield* persist(id, watch, false);
      previews.delete(id);
      lastErrors.delete(id);
      if (watch) savedAt.set(id, watch.checked);
    }
    if (current) {
      const kept = changes.get(current.watchId);
      for (const address of current.uniiinc ?? []) {
        if (!kept?.uniiinc?.includes(address))
          yield* chats.change(current, address, false).pipe(Effect.ignore);
      }
      chats.clear(current);
      if (!kept) {
        yield* SubscriptionRef.update(state, (all) =>
          all.filter((s) => s.watchId !== current.watchId),
        );
        yield* history.clear(current.watchId);
      }
    }
    yield* configure(after);
  }, Effect.uninterruptible);

  const change = Effect.fn("BotWatches.change")(function* (input: BotWatchCommand) {
    const { botId } = input;
    if (input.type === "drive" && input.drive) yield* verifyDrive(input.drive);
    if (input.type === "start") {
      const { config } = input;
      const profile = yield* profileFor(botId, config);
      const watchId = config.kind === "project" ? config.approvalId : yield* uuid;
      const duplicate = () =>
        watches.has(watchId) ||
        [...watches.values()].some(
          (w) =>
            w.botId === botId && WatchState.watchBoard(w.config) === WatchState.watchBoard(config),
        );
      if (!MailChecks.allowedAccounts(profile, config) || duplicate()) return yield* invalid();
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
          const current = yield* profileFor(botId, config);
          const scope = watchScope(current, config);
          if (duplicate() || scope !== watchScope(profile, config)) return yield* stale();
          yield* persist(watchId, {
            botId,
            watchId,
            scope,
            config,
            mail: boxes,
            since: now,
            checked: 0,
            alerts: [],
            reviews: [],
            paused: false,
          });
          yield* configureWatch(current, watchId);
        }),
      );
    }
    yield* store.write.withPermit(
      Effect.gen(function* () {
        const { watchId } = input;
        const watch = watches.get(watchId);
        if (watch?.botId !== botId) return yield* stale();
        const profile = yield* profileFor(botId, watch.config);
        if (input.type === "uniiinc") {
          if (
            watch.config.kind !== "gmail" ||
            (input.enabled && (watch.paused || watch.scope !== watchScope(profile, watch.config)))
          )
            return yield* invalid();
          const addresses = new Set(watch.uniiinc);
          if (input.enabled) addresses.add(input.address);
          else if (!addresses.delete(input.address)) return yield* invalid();
          yield* FiberMap.remove(workers, watchId);
          yield* chats
            .change(watch, input.address, input.enabled)
            .pipe(
              Effect.andThen(persist(watchId, { ...watch, uniiinc: [...addresses] })),
              Effect.ensuring(configureWatch(profile, watchId).pipe(Effect.ignore)),
            );
          return;
        }
        if (input.type === "recordInputs") {
          if (
            watch.config.kind !== "gmail" ||
            (input.enabled && watch.scope !== watchScope(profile, watch.config))
          )
            return yield* invalid();
          if (WatchState.recordsMailInputs(watch) === input.enabled) return;
          const updated = { ...watch, recordInputs: input.enabled };
          yield* persist(watchId, updated);
          yield* history.write(updated, yield* nowMillis, {
            type: "recordInputs",
            enabled: input.enabled,
          });
          yield* publish(updated);
          return;
        }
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
          yield* FiberMap.remove(workers, watchId);
          const { drive: _drive, ...current } = watch;
          const updated = input.drive ? { ...current, drive: input.drive } : current;
          yield* persist(watchId, updated);
          driveErrors.delete(watchId);
          compared.delete(watchId);
          yield* configureWatch(profile, watchId);
          return;
        }
        if (input.type === "threads") {
          if (
            watch.config.kind !== "project" ||
            !watch.config.projects.length ||
            watch.paused ||
            watchScope(profile, watch.config) !== watch.scope
          )
            return yield* invalid();
          const before = feeds.get(watchId);
          const feed = ProjectChecks.receive(watch.config, input, yield* nowMillis, before);
          if (!feed) return yield* invalid();
          feeds.set(watchId, feed);
          if (!before) yield* configureWatch(profile, watchId);
          else yield* publish(watch);
          return;
        }
        if (input.type === "stop") {
          yield* persist(watchId, undefined);
          yield* FiberMap.remove(workers, watchId);
          for (const address of watch.uniiinc ?? [])
            yield* chats.change(watch, address, false).pipe(Effect.ignore);
          chats.clear(watch);
          yield* SubscriptionRef.update(state, (all) => all.filter((s) => s.watchId !== watchId));
          if (watch.config.kind === "gmail") yield* history.clear(watchId);
          return;
        }
        if (input.type === "pause") {
          if (watch.paused === input.paused) return;
          const now = yield* nowMillis;
          const mail = watch.mail.map(({ identity, address, matchedReplies }) => ({
            identity,
            address,
            ...(matchedReplies && { matchedReplies }),
            through: now,
            seen: [],
            queue: [],
          }));
          yield* persist(watchId, {
            ...WatchState.cancelFollowUp(watch),
            paused: input.paused,
            since: now,
            mail,
          });
          yield* history.write(watch, now, { type: input.paused ? "paused" : "resumed" });
          yield* configureWatch(profile, watchId);
          return;
        }
        if (input.type === "cancelFollowUp") {
          if (!WatchState.followUps(watch).some((check) => check.id === input.id))
            return yield* stale();
          // A result already in flight must not recreate a cancelled follow-up.
          yield* FiberMap.remove(workers, watchId);
          yield* persist(watchId, WatchState.cancelFollowUp(watch, input.id));
          yield* history.write(watch, yield* nowMillis, {
            type: "cancelled",
            followUpId: input.id,
          });
          yield* configureWatch(profile, watchId);
          return;
        }
        if (input.type === "review") {
          const status = (yield* SubscriptionRef.get(state)).find((s) => s.watchId === watchId);
          if (watch.paused || status?.status === "checking") return yield* stale();
          yield* configureWatch(profile, watchId, true);
          return;
        }
        const alert = watch.alerts.find(
          (item) => item.topic === input.topic && item.version === input.version,
        );
        if (!alert) return yield* stale();
        const now = yield* nowMillis;
        const updated = {
          ...watch,
          alerts: watch.alerts.map((a) =>
            a === alert
              ? {
                  ...a,
                  done: input.done,
                  ...(!input.done && watch.config.kind === "gmail" && { reopenedAt: now }),
                }
              : a,
          ),
        };
        yield* persist(watchId, updated);
        yield* history.write(watch, now, {
          type: input.done ? "handled" : "reopened",
          topic: alert.topic,
          version: alert.version,
        });
        yield* publish(updated);
      }),
    );
  });

  const insight = Effect.fn("BotWatches.insight")(function* (
    profile: BotStore.Profile,
    ref: NonNullable<typeof BotOpenInput.Type.insight>,
    instanceId: BotWatchConfig["modelSelection"]["instanceId"],
  ) {
    const watch = watches.get(ref.watchId);
    if (
      watch?.botId !== profile.id ||
      watch.scope !== watchScope(profile, watch.config) ||
      watch.config.modelSelection.instanceId !== instanceId
    )
      return yield* stale();
    const alert = watch.alerts.find((a) => a.topic === ref.topic && a.version === ref.version);
    if (!alert) return yield* stale();
    return { alert, boardId: WatchState.watchBoard(watch.config) };
  });
  return {
    start,
    mailHistory,
    prepareMailEdit,
    saveMailEdit,
    configure,
    change,
    subscribe,
    insight,
    driveAccounts,
    verifyDrive,
    readLinkedDocs,
  };
});

export class BotWatches extends Context.Service<
  BotWatches,
  Effect.Success<ReturnType<typeof make>>
>()("t3/bots/BotWatches") {}
export const layer = Layer.effect(BotWatches, make()).pipe(
  Layer.provide(DesktopBrowserChannel.layer),
);
