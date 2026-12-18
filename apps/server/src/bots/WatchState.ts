import {
  BotError,
  BotDrive,
  BotGmailAddress,
  BotInsight,
  BotWatchConfig,
  BotWatchStatus,
  GmailMessageId,
  projectBoardId,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as FollowUps from "./FollowUps.ts";

const Candidate = Schema.Struct({
  id: GmailMessageId,
  thread: GmailMessageId,
  at: Schema.Number,
  queuedAt: Schema.Number,
  priority: Schema.Boolean,
  retryAt: Schema.optionalKey(Schema.Number),
  recheck: Schema.optionalKey(FollowUps.FollowUp),
});
export type Candidate = typeof Candidate.Type;
const Mailbox = Schema.Struct({
  address: BotGmailAddress,
  identity: Schema.String,
  since: Schema.optionalKey(Schema.Number),
  through: Schema.Number,
  seen: Schema.Array(GmailMessageId),
  queue: Schema.Array(Candidate),
  page: Schema.optionalKey(Schema.Struct({ before: Schema.Number, cursor: Schema.String })),
  // Older watches only looked for replies in the original Gmail thread.
  lastSent: Schema.optionalKey(Schema.Number),
  matchedReplies: Schema.optionalKey(Schema.Array(GmailMessageId)),
  sentPage: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        after: Schema.Number,
        before: Schema.Number,
        cursor: Schema.optionalKey(Schema.String),
        retried: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  ),
});
export type Mailbox = typeof Mailbox.Type;
const Watch = Schema.Struct({
  botId: BotWatchStatus.fields.botId,
  watchId: BotWatchStatus.fields.watchId,
  scope: Schema.String,
  config: BotWatchConfig,
  drive: Schema.optionalKey(BotDrive),
  paused: Schema.Boolean,
  recordInputs: Schema.optionalKey(Schema.Boolean),
  uniiinc: Schema.optionalKey(Schema.Array(BotGmailAddress)),
  since: Schema.Number,
  checked: Schema.Number,
  compared: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        topic: BotInsight.fields.topic,
        basis: BotInsight.fields.version,
        revision: Schema.optionalKey(BotInsight.fields.version),
        recheck: Schema.optionalKey(FollowUps.FollowUp),
      }),
    ),
  ),
  pendingComparisons: Schema.optionalKey(Schema.Int),
  mail: Schema.Array(Mailbox),
  // History files identify mailboxes by position. Never reuse a removed mailbox's number.
  historySlots: Schema.optionalKey(
    Schema.Struct({ next: Schema.Int, indices: Schema.Array(Schema.Int) }),
  ),
  alerts: Schema.Array(
    Schema.Struct({ ...BotInsight.fields, reopenedAt: Schema.optionalKey(Schema.Number) }),
  ),
  reviews: Schema.Array(
    Schema.Struct({ at: Schema.Number, tokens: Schema.Int, manual: Schema.Boolean }),
  ),
});
export type Watch = typeof Watch.Type;

export function editMailboxes(
  watch: Watch,
  config: Extract<BotWatchConfig, { kind: "gmail" }>,
  mail: readonly Mailbox[],
): Watch {
  let next = watch.historySlots?.next ?? watch.mail.length;
  const indices = mail.map((box) => {
    const previous = watch.mail.findIndex(
      (entry) => entry.address === box.address && entry.identity === box.identity,
    );
    return previous < 0 ? next++ : (watch.historySlots?.indices[previous] ?? previous);
  });
  const retained = new Set(mail.map((box) => box.address));
  return {
    ...watch,
    config,
    mail,
    historySlots: { next, indices },
    ...(watch.uniiinc && { uniiinc: watch.uniiinc.filter((address) => retained.has(address)) }),
    alerts: watch.alerts.filter((alert) =>
      alert.evidence.every((source) => source.kind !== "gmail" || retained.has(source.address)),
    ),
  };
}

export function recordsMailInputs(watch: Watch) {
  return watch.config.kind === "gmail" && watch.recordInputs !== false;
}

export function watchBoard(config: BotWatchConfig) {
  return config.kind === "project" ? projectBoardId(config.githubProject) : undefined;
}

export function followUps(watch: Watch) {
  return watch.config.kind === "project"
    ? FollowUps.pending(watch.compared ?? [])
    : watch.mail.flatMap((m) => FollowUps.pending(m.queue));
}

export function cancelFollowUp(watch: Watch, id?: string): Watch {
  return {
    ...watch,
    mail: watch.mail.map((box) => ({
      ...box,
      queue: box.queue.filter((c) => !c.recheck || (id && c.recheck.id !== id)),
    })),
    ...(watch.compared
      ? {
          compared: watch.compared.map((c) =>
            c.recheck && (!id || c.recheck.id === id) ? { topic: c.topic, basis: c.basis } : c,
          ),
        }
      : {}),
  };
}

const state = Schema.fromJsonString(Schema.Array(Watch));
const encode = Schema.encodeEffect(state);
const decode = Schema.decodeUnknownEffect(state);

export const make = Effect.fn("WatchState.make")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dependencies = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const filePath = path.join((yield* ServerConfig.ServerConfig).stateDir, "bot-watches.json");
  const read = Effect.fn("WatchState.read")(function* () {
    const contents = yield* fs.readFileString(filePath).pipe(
      Effect.catchIf(
        (e) => e.reason._tag === "NotFound",
        () => Effect.succeed("[]"),
      ),
      Effect.mapError(BotError.wrap("configuration")),
    );
    const watches = yield* decode(contents).pipe(Effect.mapError(BotError.wrap("configuration")));
    if (
      new Set(watches.map((w) => w.watchId)).size !== watches.length ||
      new Set(watches.map((w) => `${w.botId}:${watchBoard(w.config) ?? "gmail"}`)).size !==
        watches.length
    )
      return yield* new BotError({ reason: "configuration" });
    return watches;
  });
  const save = Effect.fn("WatchState.save")((watches: readonly Watch[]) =>
    encode(watches).pipe(
      Effect.flatMap((contents) => writeFileStringAtomically({ filePath, contents })),
      Effect.provide(dependencies),
      Effect.mapError(BotError.wrap("configuration")),
    ),
  );
  return { read, save };
});

const hour = 3_600_000;
export function budget(watch: Watch, now: number) {
  const reviews = watch.reviews.filter((r) => r.at > now - 24 * hour);
  const automatic = reviews.filter((r) => !r.manual);
  const limit = watch.config.limit;
  return {
    reviews,
    automatic: automatic.length,
    tokens: reviews.reduce((n, r) => n + r.tokens, 0),
    allowed: automatic.length < limit && automatic.filter((r) => r.at > now - hour).length < 4,
    last: reviews.at(-1)?.at ?? -Infinity,
  };
}

export function previousFinding(watch: Watch, topic: string) {
  const previous = watch.alerts.find((a) => a.topic === topic);
  return previous
    ? { title: previous.title, question: previous.action, handled: previous.done }
    : undefined;
}

export function mergeInsights(alerts: Watch["alerts"], updates: readonly BotInsight[]) {
  const latest = new Map(alerts.map((a) => [a.topic, a]));
  for (const item of updates) {
    const previous = latest.get(item.topic);
    if (previous?.version === item.version) continue;
    const [source] = item.evidence;
    const prior = previous?.evidence[0];
    const newMail =
      source.kind === "gmail" && prior?.kind === "gmail" && source.messageId !== prior.messageId;
    if (newMail && source.at < prior.at) continue;
    const repeated =
      previous && !newMail && previous.title === item.title && previous.action === item.action;
    latest.set(item.topic, repeated ? { ...item, done: previous.done, at: previous.at } : item);
  }
  return [...latest.values()]
    .sort((a, b) => Number(a.done) - Number(b.done) || b.at.localeCompare(a.at))
    .slice(0, 60);
}
