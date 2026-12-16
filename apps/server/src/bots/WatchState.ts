import {
  BotError,
  BotGmailAddress,
  BotInsight,
  BotWatchConfig,
  BotWatchStatus,
  GmailMessageId,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";

const Candidate = Schema.Struct({
  id: GmailMessageId,
  thread: GmailMessageId,
  at: Schema.Number,
  queuedAt: Schema.Number,
  priority: Schema.Boolean,
  retryAt: Schema.optionalKey(Schema.Number),
});
export type Candidate = typeof Candidate.Type;
const Mailbox = Schema.Struct({
  address: BotGmailAddress,
  identity: Schema.String,
  through: Schema.Number,
  seen: Schema.Array(GmailMessageId),
  queue: Schema.Array(Candidate),
  page: Schema.optionalKey(Schema.Struct({ before: Schema.Number, cursor: Schema.String })),
});
export type Mailbox = typeof Mailbox.Type;
const Watch = Schema.Struct({
  botId: BotWatchStatus.fields.botId,
  watchId: BotWatchStatus.fields.watchId,
  scope: Schema.String,
  config: BotWatchConfig,
  paused: Schema.Boolean,
  since: Schema.Number,
  checked: Schema.Number,
  compared: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ topic: BotInsight.fields.topic, basis: BotInsight.fields.version }),
    ),
  ),
  pendingComparisons: Schema.optionalKey(Schema.Int),
  mail: Schema.Array(Mailbox),
  alerts: Schema.Array(BotInsight),
  reviews: Schema.Array(
    Schema.Struct({ at: Schema.Number, tokens: Schema.Int, manual: Schema.Boolean }),
  ),
});
export type Watch = typeof Watch.Type;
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
    if (new Set(watches.map((w) => w.botId)).size !== watches.length)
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

export function mergeInsights(alerts: readonly BotInsight[], updates: readonly BotInsight[]) {
  const latest = new Map(alerts.map((a) => [a.topic, a]));
  for (const item of updates) {
    const previous = latest.get(item.topic);
    if (previous?.version === item.version) continue;
    const repeated = previous && previous.title === item.title && previous.action === item.action;
    latest.set(item.topic, repeated ? { ...item, done: previous.done, at: previous.at } : item);
  }
  return [...latest.values()]
    .sort((a, b) => Number(a.done) - Number(b.done) || b.at.localeCompare(a.at))
    .slice(0, 60);
}
