import { BotError, BotMailReview } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import { recordsMailInputs, type Watch } from "./WatchState.ts";

export type Detection =
  | { outcome: "sensitive" }
  | {
      messageId: string;
      threadId: string;
      outcome: "queued" | "superseded" | "sent" | "filtered";
      replaces?: string;
      receivedAt?: number;
      priority?: boolean;
    };

export type Decision =
  | { outcome: "retry"; retryAt: number }
  | { outcome: "expired" | "superseded" | "filtered" | "sensitive" }
  | { outcome: "skipped" | "invalid" | "limit" | "failed"; index: number }
  | { outcome: "follow-up"; index: number; followUpId: string; dueAt: number }
  | { outcome: "alert"; index: number; topic: string; version: string };

export type Event =
  | { type: "scan"; mailbox: number; items: readonly Detection[] }
  | {
      type: "review";
      mailbox: number;
      manual: boolean;
      tokens: number;
      items: readonly (Decision & {
        messageId: string;
        threadId: string;
        receivedAt: number;
        queuedAt: number;
        priority: boolean;
        previousFollowUpId?: string;
      })[];
    }
  | { type: "handled" | "reopened"; topic: string; version: string; reason?: "sent" | "uniiinc" }
  | { type: "cancelled"; followUpId: string }
  | { type: "recordInputs"; enabled: boolean }
  | { type: "paused" | "resumed" };

export type Replay = { prompt: string; alerts: readonly unknown[] };

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeReview = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ ...BotMailReview.fields, watchId: Schema.String, botId: Schema.String }),
  ),
);
const date = (ms: number) => DateTime.formatIsoDate(DateTime.makeUnsafe(ms));
const retentionDays = 90;
const oldest = (now: number) => date(now - (retentionDays - 1) * 86_400_000);
const historyFile = /^\d{4}-\d{2}-\d{2}\.(events|reviews|replay)\.ndjson$/;

export const make = Effect.fn("MailHistory.make")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join((yield* ServerConfig.ServerConfig).stateDir, "gmail-history");
  const list = (dir: string) =>
    fs.readDirectory(dir).pipe(
      Effect.catchIf(
        (e) => e.reason._tag === "NotFound",
        () => Effect.succeed([]),
      ),
    );

  const warnExpiry = () => Effect.logWarning("Could not expire local Gmail review history.");
  const pruneDirectory = Effect.fn("MailHistory.pruneDirectory")(function* (
    dir: string,
    keepFrom: string,
  ) {
    if ((yield* fs.lstat(dir)).type !== "Directory") return;
    for (const file of yield* list(dir)) {
      if (historyFile.test(file) && file.slice(0, 10) < keepFrom)
        yield* fs.remove(path.join(dir, file), { force: true }).pipe(Effect.catch(warnExpiry));
    }
  }, Effect.catch(warnExpiry));
  const prune = Effect.fn("MailHistory.prune")(function* () {
    const keepFrom = oldest(DateTime.toEpochMillis(yield* DateTime.now));
    for (const id of yield* list(root)) yield* pruneDirectory(path.join(root, id), keepFrom);
  }, Effect.catch(warnExpiry));
  yield* prune();
  yield* prune().pipe(
    Effect.schedule(Schedule.cron("0 0 * * *", "UTC")),
    Effect.orDie,
    Effect.forkScoped,
  );

  const write = Effect.fn("MailHistory.write")(
    function* (watch: Watch, at: number, event: Event, replay?: Replay) {
      if (watch.config.kind !== "gmail") return;
      const dir = path.join(root, watch.watchId);
      yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
      const append = (kind: string, line: string) =>
        fs.writeFileString(path.join(dir, date(at) + "." + kind + ".ndjson"), line + "\n", {
          flag: "a",
          mode: 0o600,
        });
      const row = {
        schema: 1,
        watchId: watch.watchId,
        botId: watch.botId,
        at,
        ...event,
        ...("mailbox" in event &&
          watch.historySlots && {
            mailbox: watch.historySlots.indices[event.mailbox],
          }),
      };
      const model = watch.config.modelSelection.model;
      yield* append(
        event.type === "review" ? "reviews" : "events",
        yield* encode({ ...row, model }),
      );
      // The replay file is server-local. Never read it for a client history request.
      if (recordsMailInputs(watch) && replay) {
        yield* append(
          "replay",
          yield* encode({ ...row, modelSelection: watch.config.modelSelection, ...replay }),
        );
      }
    },
    Effect.catch(() => Effect.logWarning("Could not write local Gmail review history.")),
  );

  // Even a day of manual reviews can be large. Read only its tail, discarding a partial line.
  const tail = Effect.fn("MailHistory.tail")(function* (filePath: string) {
    const file = yield* fs.open(filePath, { flag: "r" });
    const { size } = yield* file.stat;
    const limit = 128 * 1024;
    const position = size > limit ? size - BigInt(limit) : 0n;
    const bytes = yield* file.readAlloc(limit, { position });
    if (Option.isNone(bytes)) return [];
    const lines = new TextDecoder().decode(bytes.value).split("\n");
    if (position) lines.shift();
    return lines.reverse();
  }, Effect.scoped);

  const recent = Effect.fn("MailHistory.recent")(
    function* (watch: Watch, now: number) {
      const dir = path.join(root, watch.watchId);
      const keepFrom = oldest(now);
      const files = (yield* list(dir))
        .filter(
          (name) =>
            historyFile.test(name) &&
            name.endsWith(".reviews.ndjson") &&
            name.slice(0, 10) >= keepFrom,
        )
        .sort()
        .reverse();
      const reviews: BotMailReview[] = [];
      for (const file of files) {
        for (const line of yield* tail(path.join(dir, file))) {
          if (!line) continue;
          const decoded = decodeReview(line);
          if (Option.isNone(decoded)) continue;
          const { watchId, botId, ...review } = decoded.value;
          if (watchId !== watch.watchId || botId !== watch.botId) continue;
          const mailbox = watch.historySlots?.indices.indexOf(review.mailbox) ?? review.mailbox;
          if (watch.mail[mailbox]) reviews.push({ ...review, mailbox });
          if (reviews.length === 20) return reviews;
        }
      }
      return reviews;
    },
    Effect.mapError(BotError.wrap("configuration")),
  );
  const clear = Effect.fn("MailHistory.clear")(
    function* (id: string) {
      yield* fs.remove(path.join(root, id), { force: true, recursive: true });
    },
    Effect.mapError(BotError.wrap("configuration")),
  );
  return { write, recent, clear };
});
