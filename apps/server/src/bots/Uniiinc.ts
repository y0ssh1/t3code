import {
  BotError,
  canonicalJsonDigest,
  uniiincFingerprint,
  type BotEvidence,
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
type Reader = NonNullable<ReturnType<Gmail["mailbox"]>>;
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
    internal_date: Schema.optionalKey(Schema.NullOr(Schema.String)),
    label_ids: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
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

function notification(
  raw: unknown,
  source: Pick<Source, "messageId" | "subject" | "address" | "at">,
  thread: string,
) {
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
  const check: Check = {
    type: "check",
    threadId,
    fingerprint: uniiincFingerprint(sender, message),
    receivedAt,
  };
  // The account copy names the recipient above the message. Member copies can just say "さん".
  const name = /^UNIIINC\.[^\n]*\n(.{0,101})さん$/u.exec(body.slice(0, offset))?.[1]?.trim();
  const at = MailChecks.timestamp(header("date"));
  const delivered = MailChecks.timestamp(mail.value.internal_date);
  const verified =
    name !== undefined &&
    header("to").toLowerCase() === source.address.toLowerCase() &&
    mail.value.label_ids &&
    !MailChecks.ignore(mail.value.label_ids) &&
    at !== undefined &&
    delivered !== undefined &&
    Math.abs(at - receivedAt) < minute &&
    Math.abs(delivered - receivedAt) < minute;
  return {
    check,
    receipt: verified
      ? {
          at,
          chat: canonicalJsonDigest(threadId),
          fingerprint: check.fingerprint,
          sender: canonicalJsonDigest(sender.normalize("NFC")),
          recipient: name ? canonicalJsonDigest(name.normalize("NFC")) : undefined,
        }
      : undefined,
  };
}

const identify = Effect.fn("Uniiinc.identify")(function* (
  reader: Reader,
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

type Notice = NonNullable<ReturnType<typeof notification>>;
type Receipt = NonNullable<Notice["receipt"]>;
type Entry = { after?: number; eligible: boolean; notice?: Notice };
type Inbox = {
  requests: string;
  checked: number;
  refresh: number;
  complete: boolean;
  messages: Map<string, Receipt | null>;
};
type Account = {
  instance: string;
  identity: string;
  entries: Map<string, Entry>;
  inbox?: Inbox;
};

function answeredInCopy(request: Receipt, inbox: Inbox, after: number) {
  if (!inbox.complete || !request.recipient || request.recipient === request.sender) return false;
  const rows = [...inbox.messages.values()]
    .filter((m): m is Receipt => m?.chat === request.chat)
    .sort((a, b) => a.at - b.at);
  const copies = rows.filter(
    (m) => m.fingerprint === request.fingerprint && Math.abs(m.at - request.at) < minute,
  );
  const copy = copies[0];
  if (copies.length !== 1 || !copy || rows.some((m) => m !== copy && m.at === copy.at))
    return false;
  for (const row of rows.slice(rows.indexOf(copy) + 1)) {
    if (row.sender !== request.recipient || row.at <= copy.at || row.recipient !== copy.recipient)
      break;
    if (row.at > Math.max(request.at, after))
      return !rows.some((other) => other !== row && other.at === row.at);
  }
  return false;
}

const searchSender = /(?:^|[\s<])noreply@uniiinc\.app>?$/i;

// Each watch checks only its own mailbox. The only shared evidence is authenticated
// timestamps and digests, never an email body, a tracking link or a model input.
const readCopies = Effect.fn("Uniiinc.readCopies")(function* (
  reader: Reader,
  box: Mailbox,
  sinceWatch: number,
  peers: readonly Account[],
  now: number,
  previews: MailChecks.Previews,
  cached?: Inbox,
) {
  const requests = peers.flatMap((peer) =>
    [...peer.entries.values()].flatMap((entry) => {
      const request = entry.notice?.receipt;
      return request?.recipient && request.at >= sinceWatch - minute ? [request] : [];
    }),
  );
  if (!requests.length) return;
  const digest = canonicalJsonDigest(requests);
  if (
    cached &&
    cached.requests === digest &&
    now < cached.refresh &&
    !box.queue.some((entry) => {
      if (Math.max(entry.at, entry.queuedAt) <= cached.checked) return false;
      const preview = MailChecks.previewFor(previews, box, entry.id);
      return preview && subject.test(preview.subject) && searchSender.test(preview.from.trim());
    })
  )
    return cached;
  const since = Math.max(sinceWatch, Math.min(...requests.map((r) => r.at)) - minute);
  const page = yield* MailChecks.search(
    reader,
    `from:noreply@uniiinc.app after:${Math.floor(since / 1000) - 1} before:${Math.floor(now / 1000) + 1}`,
  );
  const messages: Inbox["messages"] = new Map();
  const candidates = page.emails
    .flatMap((message) => {
      const at = MailChecks.timestamp(message.email_ts);
      const sender = subject.exec(message.subject)?.[1];
      if (
        !message.thread_id ||
        !message.email_ts ||
        at === undefined ||
        at < since ||
        at > now ||
        !sender ||
        MailChecks.ignore(message.labels) ||
        !searchSender.test(message.from_.trim()) ||
        MailChecks.sensitive(message.subject + " " + message.snippet)
      )
        return [];
      return [
        {
          at,
          sender,
          thread: message.thread_id,
          source: {
            messageId: message.id,
            subject: message.subject,
            at: message.email_ts,
            address: box.address,
          },
        },
      ];
    })
    .sort((a, b) => a.at - b.at);
  // Verify a copy of the request before reading later notifications. Cap full reads per pass.
  let remaining = 4;
  let matched = false;
  for (const { at, sender, thread, source } of candidates) {
    const name = canonicalJsonDigest(sender.normalize("NFC"));
    if (!matched && !requests.some((r) => Math.abs(r.at - at) < minute && name === r.sender))
      continue;
    let receipt = cached?.messages.get(source.messageId);
    if (receipt === undefined) {
      if (!remaining)
        return { requests: digest, checked: now, messages, complete: false, refresh: now + minute };
      remaining--;
      const raw = yield* reader.message!(source.messageId);
      receipt = notification(raw, source, thread)?.receipt ?? null;
    }
    if (receipt && (receipt.at > now || receipt.at < sinceWatch)) continue;
    messages.set(source.messageId, receipt);
    if (
      receipt &&
      requests.some(
        (r) =>
          r.chat === receipt.chat &&
          r.fingerprint === receipt.fingerprint &&
          Math.abs(r.at - receipt.at) < minute,
      )
    )
      matched = true;
  }
  return { requests: digest, checked: now, messages, complete: true, refresh: now + 30 * minute };
});

const profile = (watch: Watch, box: Mailbox) => canonicalJsonDigest([watch.watchId, box.identity]);

export const make = Effect.fn("Uniiinc.make")(function* () {
  const { uniiinc } = yield* DesktopBrowserChannel.DesktopBrowserChannel;
  const statuses = new Map<string, Status>();
  const accounts = new Map<string, Account>();
  const clear = (watch: Watch) => {
    for (const box of watch.mail) {
      const id = profile(watch, box);
      accounts.delete(id);
      statuses.delete(id);
    }
  };
  const details = (watch: Watch) => {
    if (!uniiinc || watch.config.kind !== "gmail") return;
    const open = candidates(watch);
    return watch.mail.flatMap((box) => {
      const { address } = box;
      if (watch.uniiinc?.includes(address))
        return [{ address, status: statuses.get(profile(watch, box)) ?? "active" }];
      const cache = accounts.get(profile(watch, box))?.entries;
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
    accounts.get(id)?.entries.clear();
    if (enabled) statuses.set(id, "signIn");
    else statuses.delete(id);
  });

  const scan = Effect.fn("Uniiinc.scan")(function* (
    watch: Watch,
    gmail: Gmail,
    { mail, unavailable, answered }: Effect.Success<ReturnType<typeof MailChecks.collect>>,
    now: number,
    previews: MailChecks.Previews,
  ) {
    if (watch.config.kind !== "gmail") return;
    const instance = watch.config.modelSelection.instanceId;
    const open = candidates(watch).filter(({ alert }) => !answered.has(alert));
    const local = mail.flatMap((box) => {
      const id = profile(watch, box);
      const reader = gmail.mailbox(box.address);
      if (
        !reader?.message ||
        reader.identity !== box.identity ||
        unavailable.includes(box.address)
      ) {
        accounts.delete(id);
        return [];
      }
      const account: Account = accounts.get(id) ?? {
        instance,
        identity: box.identity,
        entries: new Map(),
      };
      accounts.set(id, account);
      const items = open.filter(({ source }) => source.address === box.address);
      for (const key of account.entries.keys()) {
        if (!items.some(({ source }) => source.messageId === key)) account.entries.delete(key);
      }
      return [{ box, id, reader, account, items }];
    });
    const peers = (account: Account) =>
      [...accounts.values()].filter(
        (other) => other.instance === instance && other.identity !== account.identity,
      );
    for (const { box, reader, account } of local) {
      const inbox = yield* readCopies(
        reader,
        box,
        box.since ?? watch.since,
        peers(account),
        now,
        previews,
        account.inbox,
      ).pipe(
        Effect.timeout("15 seconds"),
        Effect.catch(() => Effect.undefined),
      );
      if (inbox) account.inbox = inbox;
      else delete account.inbox;
    }
    // A verified mail reply takes priority even during the desktop check's cooldown.
    for (const { account, items } of local) {
      for (const { alert, source } of items) {
        const notice = account.entries.get(source.messageId)?.notice;
        const request = notice?.receipt;
        if (!request) continue;
        const after = Math.max(notice.check.receivedAt, alert.reopenedAt ?? 0);
        if (peers(account).some(({ inbox }) => inbox && answeredInCopy(request, inbox, after)))
          return alert;
      }
    }
    const due = local
      .flatMap(({ id, reader, account, items }) => {
        const cache = account.entries;
        const multiple = peers(account).length > 0;
        return items.flatMap(({ alert, source }) => {
          const saved = cache.get(source.messageId);
          if (saved && saved.after === undefined && !multiple) return [];
          const after = saved?.after ?? 0;
          return after > now ? [] : [{ id, reader, cache, saved, after, alert, source, multiple }];
        });
      })
      .sort((a, b) => a.after - b.after)[0];
    if (!due) return;
    const { id, reader, cache, saved, source, alert, multiple } = due;
    const key = source.messageId;
    let notice = saved?.notice;
    if (!notice) {
      const thread = yield* identify(reader, source, watch, alert.topic).pipe(
        Effect.orElseSucceed(() => null),
      );
      if (!thread) {
        cache.set(key, { eligible: false, after: thread === null ? now + 5 * minute : Infinity });
        return;
      }
      if (!multiple && !watch.uniiinc?.includes(source.address)) {
        cache.set(key, { eligible: true });
        return;
      }
      const raw = yield* reader.message!(key).pipe(Effect.catch(() => Effect.undefined));
      notice = notification(raw, source, thread);
      if (!notice) {
        statuses.set(id, "unavailable");
        cache.set(key, { eligible: false, after: now + 30 * minute });
        return;
      }
      if (notice.receipt?.recipient) {
        // Give the other active watches a pass to check their mail before opening a chat.
        cache.set(key, { notice, eligible: false, after: now + 2 * minute });
        return;
      }
    }
    if (!uniiinc || !watch.uniiinc?.includes(source.address)) {
      cache.set(key, { notice, eligible: true, after: Infinity });
      return;
    }
    const { check } = notice;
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
    cache.set(key, { notice, eligible: true, after: now + delay * minute });
    if (result === "answered") return alert;
  });
  return { details, change, scan, clear };
});
