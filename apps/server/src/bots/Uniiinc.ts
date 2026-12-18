import {
  BotError,
  canonicalJsonDigest,
  uniiincFingerprint,
  type BotEvidence,
  type BotInsight,
  type BotWatchStatus,
  type UniiincRequest,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopBrowserChannel from "../preview/DesktopBrowserChannel.ts";
import * as MailChecks from "./MailChecks.ts";
import type { Mailbox, Watch } from "./WatchState.ts";

type Gmail = Effect.Success<NonNullable<ProviderInstance["gmailWatch"]>>;
type Source = Extract<BotEvidence, { kind: "gmail" }>;
type Check = Extract<UniiincRequest["action"], { type: "check" }>;
type Status = NonNullable<NonNullable<BotWatchStatus["details"]>["uniiinc"]>[number]["status"];
const subject = /^(.{1,100})さんからメッセージが届きました$/u;
const from = /^(?:noreply@uniiinc\.app|[^<>]*<noreply@uniiinc\.app>)$/i;
const minute = 60_000;
const plain = Schema.Struct({
  mime_type: Schema.String,
  filename: Schema.optionalKey(Schema.NullOr(Schema.String)),
  body: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        content: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});
const decodeMail = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String,
    thread_id: Schema.String,
    payload: Schema.Struct({
      headers: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
      parts: Schema.Array(plain),
    }),
  }),
);
const decodeLink = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ hst: Schema.String, url: Schema.String })),
);

// A Knock token is only a way to locate a chat. Never navigate to the wrapper or a URL from it.
function chatId(link: string) {
  const token = /^https:\/\/(eg\d+\.knock\.app)\/t\/[\w-]+\.([\w-]+)\.[\w-]+$/.exec(link);
  if (token) {
    const payload = decodeLink(Buffer.from(token[2]!, "base64url").toString("utf8"));
    if (Option.isNone(payload) || payload.value.hst !== token[1]) return;
    link = payload.value.url;
  }
  const id = /^https:\/\/uniiinc\.app\/maker\/chat\/?\?threadId=([\da-f-]{36})$/i.exec(link)?.[1];
  if (id && Schema.is(Schema.String.check(Schema.isUUID()))(id)) return id;
}

function notification(raw: unknown, source: Source, thread: string): Check | undefined {
  const mail = decodeMail(raw);
  if (Option.isNone(mail) || mail.value.id !== source.messageId || mail.value.thread_id !== thread)
    return;
  const { headers, parts } = mail.value.payload;
  const header = (name: string) =>
    headers.find((h) => h.name.toLowerCase() === name)?.value.trim() ?? "";
  const auth = header("authentication-results");
  if (
    !from.test(header("from")) ||
    header("subject") !== source.subject ||
    !/^mx\.google\.com;/i.test(auth) ||
    !/;\s*dkim=pass\s+header\.i=@uniiinc\.app(?:\s|;|$)/i.test(auth) ||
    !/;\s*dmarc=pass\b[^;]*\bheader\.from=uniiinc\.app(?:\s|;|$)/i.test(auth)
  )
    return;
  const sender = subject.exec(source.subject)?.[1];
  const text = parts.find((p) => !p.filename && p.mime_type === "text/plain")?.body?.content;
  if (!sender || !text || text.length > 64_000) return;
  const body = text.replaceAll("\r\n", "\n");
  const start = "\n\n" + sender + " から メッセージ が届きました。\n\n";
  const end = body.lastIndexOf("\n\nメッセージをみる\n");
  const offset = body.indexOf(start);
  if (offset < 0 || end <= offset + start.length || !body.startsWith("UNIIINC.")) return;
  const message = body.slice(offset + start.length, end).trim();
  const link = /^\n\nメッセージをみる\n\((\S{1,2048})\)\n\n本メールは送信専用/.exec(
    body.slice(end),
  )?.[1];
  const threadId = link && chatId(link);
  const receivedAt = MailChecks.timestamp(source.at);
  if (!message || !threadId || receivedAt === undefined) return;
  return { type: "check", threadId, fingerprint: uniiincFingerprint(sender, message), receivedAt };
}

const identify = Effect.fn("Uniiinc.identify")(function* (
  reader: NonNullable<ReturnType<Gmail["mailbox"]>>,
  source: Source,
  watch: Watch,
  topic: string,
) {
  if (!reader.message) return;
  const meta = yield* MailChecks.readMetadata(reader, source.messageId);
  if (
    !from.test(meta.from.trim()) ||
    meta.subject !== source.subject ||
    !meta.thread ||
    canonicalJsonDigest([watch.watchId, reader.identity, meta.thread]) !== topic ||
    MailChecks.ignore(meta.labels)
  )
    return;
  return meta.thread;
});

function candidates(watch: Watch) {
  return watch.alerts.flatMap((alert) => {
    const [source] = alert.evidence;
    return !alert.done && source.kind === "gmail" && subject.test(source.subject)
      ? [{ alert, source }]
      : [];
  });
}

type Entry = { after: number; eligible: boolean; check?: Check };
const profile = (watch: Watch, box: Mailbox) => canonicalJsonDigest([watch.watchId, box.identity]);

export const make = Effect.fn("Uniiinc.make")(function* () {
  const { uniiinc } = yield* DesktopBrowserChannel.DesktopBrowserChannel;
  const statuses = new Map<string, Status>();
  const pending = new Map<string, Map<string, Entry>>();

  const details = (watch: Watch) => {
    if (!uniiinc || watch.config.kind !== "gmail") return;
    const open = candidates(watch);
    return watch.mail.flatMap((box) => {
      const { address } = box;
      if (watch.uniiinc?.includes(address))
        return [{ address, status: statuses.get(profile(watch, box)) ?? "active" }];
      const cache = pending.get(profile(watch, box));
      return open.some(
        ({ source }) => source.address === address && cache?.get(source.messageId)?.eligible,
      )
        ? [{ address, status: "off" as const }]
        : [];
    });
  };

  const change = Effect.fn("Uniiinc.change")(function* (
    watch: Watch,
    address: string,
    enabled: boolean,
  ) {
    const box = watch.mail.find((b) => b.address === address);
    if (!box || !uniiinc || !details(watch)?.some((d) => d.address === address))
      return yield* new BotError({ reason: "scope" });
    const id = profile(watch, box);
    const result = yield* uniiinc({
      profile: id,
      action: { type: enabled ? "signIn" : "disconnect" },
    });
    if (result !== (enabled ? "opened" : "disconnected"))
      return yield* new BotError({ reason: "watch" });
    pending.delete(id);
    if (enabled) statuses.set(id, "signIn");
    else statuses.delete(id);
  });

  const scan = Effect.fn("Uniiinc.scan")(function* (
    watch: Watch,
    gmail: Gmail,
    unavailable: readonly string[],
    answered: ReadonlySet<BotInsight>,
    now: number,
  ) {
    if (!uniiinc || watch.config.kind !== "gmail") return;
    const open = candidates(watch).filter(({ alert }) => !answered.has(alert));
    // Share one bounded check across all mailboxes. A busy account must not starve another.
    const due = watch.mail
      .flatMap((box) => {
        if (unavailable.includes(box.address)) return [];
        const id = profile(watch, box);
        const items = open.filter(({ source }) => source.address === box.address);
        if (!items.length) {
          pending.delete(id);
          return [];
        }
        const reader = gmail.mailbox(box.address);
        if (!reader?.message || reader.identity !== box.identity) return [];
        const cache = pending.get(id) ?? new Map<string, Entry>();
        pending.set(id, cache);
        for (const key of cache.keys())
          if (!items.some(({ source }) => source.messageId === key)) cache.delete(key);
        return items.flatMap(({ alert, source }) => {
          const saved = cache.get(source.messageId);
          const after = saved?.after ?? 0;
          return after > now ? [] : [{ id, reader, cache, saved, after, alert, source }];
        });
      })
      .sort((a, b) => a.after - b.after)[0];
    if (!due) return;
    const { id, reader, cache, saved, source, alert } = due;
    const key = source.messageId;
    let check = saved?.check;
    if (!check) {
      const thread = yield* identify(reader, source, watch, alert.topic).pipe(
        Effect.orElseSucceed(() => null),
      );
      if (!thread) {
        cache.set(key, { eligible: false, after: thread === null ? now + 5 * minute : Infinity });
        return;
      }
      if (!watch.uniiinc?.includes(source.address)) {
        // Offer sign-in only for the service's sender. Don't read the body before opt-in.
        cache.set(key, { eligible: true, after: Infinity });
        return;
      }
      const raw = yield* reader.message!(key).pipe(Effect.catch(() => Effect.undefined));
      check = notification(raw, source, thread);
      if (!check) {
        statuses.set(id, "unavailable");
        cache.set(key, { eligible: false, after: now + 30 * minute });
        return;
      }
    }
    if (!watch.uniiinc?.includes(source.address)) return;
    const result = yield* uniiinc({
      profile: id,
      action: { ...check, ...(alert.reopenedAt !== undefined && { reopenedAt: alert.reopenedAt }) },
    });
    const interval = now - check.receivedAt > 24 * 60 * minute ? 30 : 5;
    const delay = result === "opened" ? 1 : result === "signedOut" ? 30 : interval;
    statuses.set(
      id,
      result === "answered" || result === "unanswered"
        ? "active"
        : result === "opened" || result === "signedOut"
          ? "signIn"
          : "unavailable",
    );
    cache.set(key, { check, eligible: true, after: now + delay * minute });
    if (result === "answered") return alert;
  });
  return { details, change, scan };
});
