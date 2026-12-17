import {
  BotDocument,
  BotError,
  GmailMessageId,
  type BotDrive,
  type BotDriveInput,
  type BotDriveAccounts,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Watch } from "./WatchState.ts";
import type { Profile } from "./BotStore.ts";

type Gmail = Effect.Success<NonNullable<ProviderInstance["gmailWatch"]>>;
type Reader = NonNullable<ReturnType<Gmail["mailbox"]>>;
type Selection = BotDrive["accounts"][number];
type Document = BotDocument & { excerpt: string };
const invalid = () => new BotError({ reason: "drive" });
const validId = Schema.is(BotDocument.fields.id);
const validMessage = Schema.is(GmailMessageId);
const metadata = Schema.decodeUnknownEffect(
  Schema.Struct({
    id: BotDocument.fields.id,
    title: Schema.String,
    mime_type: Schema.String,
  }),
);
const decode = Schema.decodeUnknownEffect(
  Schema.Struct({
    documentId: BotDocument.fields.id,
    title: Schema.optionalKey(Schema.NullOr(Schema.String)),
    paragraphs: Schema.Array(Schema.Struct({ text: Schema.String })),
  }),
);

export const options = Effect.fn("LinkedDocs.options")(function* (
  gmail: Gmail,
  addresses: typeof BotDriveInput.Type.accounts,
) {
  const available = yield* Effect.forEach(
    addresses,
    (address) =>
      Effect.gen(function* () {
        const read = gmail.mailbox(address)?.drive;
        if (!read) return;
        const connection = yield* read.pipe(Effect.catch(() => Effect.undefined));
        if (connection) return { address, identity: connection.identity };
      }),
    { concurrency: 2 },
  );
  return available.filter((v) => v !== undefined) satisfies typeof BotDriveAccounts.Type;
});

export function allowed(
  config: BotDrive,
  instance: ProviderInstanceId | undefined,
  addresses: readonly string[],
) {
  return (
    (!instance || config.instanceId === instance) &&
    config.accounts.every(({ address }) => addresses.includes(address))
  );
}

export function selected(profile: Profile, watch: Watch, address: string) {
  const config = profile.gmail ? profile.drive : watch.drive;
  if (
    config?.instanceId !== watch.config.modelSelection.instanceId ||
    !watch.config.accounts.some((a) => a === address)
  )
    return;
  return config.accounts.find((row) => row.address === address);
}

function documentId(raw: string) {
  const url = URL.parse(raw.replaceAll("&amp;", "&"));
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return;
  if (url.hostname === "docs.google.com")
    return /^\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)(?:\/|$)/.exec(url.pathname)?.[1];
  if (url.hostname !== "drive.google.com") return;
  if (url.pathname === "/open") return url.searchParams.get("id");
  return /^\/file\/d\/([a-zA-Z0-9_-]+)(?:\/|$)/.exec(url.pathname)?.[1];
}

function documentIds(payload: unknown, limit: number) {
  const ids = new Set<string>();
  const pending = [payload];
  let remaining = 192_000;
  for (let n = 0; pending.length && remaining > 0 && n < 48; n++) {
    const part = pending.shift();
    if (!Predicate.isObject(part) || part.filename || typeof part.mime_type !== "string") continue;
    if (
      Array.isArray(part.headers) &&
      part.headers.some(
        (h) =>
          Predicate.isObject(h) &&
          typeof h.name === "string" &&
          h.name.toLowerCase() === "content-disposition" &&
          typeof h.value === "string" &&
          /^\s*attachment\b/i.test(h.value),
      )
    )
      continue;
    const type = part.mime_type.toLowerCase();
    if (type.startsWith("multipart/") && Array.isArray(part.parts)) {
      pending.push(...part.parts.slice(0, 48));
      continue;
    }
    if (
      !Predicate.isObject(part.body) ||
      part.body.attachment_id ||
      typeof part.body.content !== "string" ||
      (type !== "text/plain" && type !== "text/html")
    )
      continue;
    const text = part.body.content.slice(0, remaining);
    remaining -= text.length;
    const links =
      type === "text/plain"
        ? text.matchAll(/(?:^|[\s<([「（：])((?:https:\/\/)[^\s<>"'」）、。]{1,2048})/gi)
        : text.matchAll(
            /<a(?=\s)[^<>]{0,1024}?\shref\s*=\s*["'](https:\/\/[^\s<>"']{1,2048})["']/gi,
          );
    for (const link of links) {
      const id = documentId(link[1]!);
      if (validId(id)) ids.add(id);
      if (ids.size === limit) return [...ids];
    }
  }
  return [...ids];
}

const meetingTitle = /gemini|meeting notes|議事録|メモ/i;
function meeting(from: string, subject: string) {
  const sender = (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase();
  return (
    sender === "gemini-notes@google.com" ||
    (sender === "meetings-noreply@google.com" && /notes|gemini|メモ|会議の記録/i.test(subject))
  );
}

export function candidate(mode: Selection["mode"], from: string, subject: string, snippet: string) {
  if (meeting(from, subject)) return 2;
  if (mode !== "docs") return 0;
  return /(?:docs|drive)\.google\.com|Google Docs|document|資料|議事録|ドキュメント/i.test(
    subject + " " + snippet,
  )
    ? 1
    : 0;
}

const action =
  /(?:action items?|next steps?|follow[- ]?up|decisions?|deadline|by (?:mon|tue|wed|thu|fri)|次のステップ|アクション|担当|期限|決定|合意|宿題|対応|までに|予定|TODO)/i;
function extract(paragraphs: readonly { text: string }[], limit: number) {
  const lines = paragraphs
    .slice(0, 1500)
    .map((p) => p.text.trim().slice(0, 600))
    .filter(Boolean);
  const relevant = new Set([0]);
  for (const [i, line] of lines.entries()) {
    if (action.test(line)) {
      relevant.add(i);
      relevant.add(i + 1);
      relevant.add(i + 2);
    }
  }
  const selected = [
    ...lines.filter((_, i) => relevant.has(i)),
    ...lines.filter((_, i) => !relevant.has(i)),
  ];
  return selected.join("\n").slice(0, limit).trim();
}

export const read = Effect.fn("LinkedDocs.read")(
  function* (
    reader: Reader,
    selection: Selection,
    messageId: string,
    request?: { only?: readonly BotDocument[] },
  ) {
    if (!reader.drive || !validMessage(messageId)) return yield* invalid();
    const drive = yield* reader.drive;
    if (drive?.identity !== selection.identity) return yield* invalid();
    const message = yield* drive.message(messageId);
    if (
      !Predicate.isObject(message) ||
      message.id !== messageId ||
      !Predicate.isObject(message.payload)
    )
      return yield* invalid();
    const labels = message.label_ids;
    if (
      !Array.isArray(labels) ||
      labels.some((label) => ["SPAM", "DRAFT", "TRASH"].includes(label))
    )
      return yield* invalid();
    const headers = message.payload.headers;
    const header = (name: string) => {
      if (Array.isArray(headers)) {
        for (const h of headers) {
          if (
            Predicate.isObject(h) &&
            typeof h.name === "string" &&
            h.name.toLowerCase() === name &&
            typeof h.value === "string"
          )
            return h.value;
        }
      }
      return "";
    };
    const notesOnly = selection.mode === "meet";
    if (notesOnly && !meeting(header("from"), header("subject"))) return [];
    const documents: Document[] = [];
    const ids = documentIds(message.payload, notesOnly ? 1 : 2);
    let failed = false;
    for (const id of ids) {
      if (request?.only && !request.only.some((doc) => doc.id === id)) continue;
      const file = yield* drive.metadata(id).pipe(
        Effect.flatMap(metadata),
        Effect.catch(() => Effect.undefined),
      );
      if (file?.id !== id) {
        failed = true;
        continue;
      }
      if (file.mime_type !== "application/vnd.google-apps.document") continue;
      if (notesOnly && !meetingTitle.test(file.title)) continue;
      const doc = yield* drive.document(id).pipe(
        Effect.flatMap(decode),
        Effect.catch(() => Effect.undefined),
      );
      if (doc?.documentId !== id) {
        failed = true;
        continue;
      }
      const title = (doc.title?.trim() || file.title.trim() || "Google Docs")
        .slice(0, 180)
        .trimEnd();
      if (notesOnly && !meetingTitle.test(title)) continue;
      const excerpt = extract(doc.paragraphs, request ? 6000 : 1100);
      if (excerpt) documents.push({ id, title, excerpt });
    }
    if (failed && !documents.length) return yield* invalid();
    return documents;
  },
  Effect.timeout("25 seconds"),
  Effect.mapError(invalid),
);

export type Cache = Map<string, { at: number; documents: readonly Document[] }>;
export const review = Effect.fn("LinkedDocs.review")(function* (
  reader: Reader,
  selection: Selection,
  unavailable: Set<string>,
  cache?: Cache,
  now = 0,
) {
  const connection = reader.drive
    ? { ...reader, drive: yield* Effect.cached(reader.drive) }
    : reader;
  let checked = false;
  return Effect.fn("LinkedDocs.reviewMessage")(function* (messageId: string) {
    if (!checked) {
      unavailable.delete(selection.address);
      checked = true;
    }
    const key = `${selection.identity}:${selection.mode}:${messageId}`;
    const hit = cache?.get(key);
    if (hit && connection.drive) {
      const verified = yield* connection.drive.pipe(Effect.catch(() => Effect.undefined));
      if (verified?.identity === selection.identity) return hit.documents;
      cache?.delete(key);
      unavailable.add(selection.address);
      return [];
    }
    const documents = yield* read(connection, selection, messageId).pipe(
      Effect.catch(() => Effect.undefined),
    );
    if (!documents) {
      unavailable.add(selection.address);
      return [];
    }
    cache?.set(key, { at: now, documents });
    return documents;
  });
});

export function evidence(documents: readonly Document[]) {
  const [first, ...rest] = documents.map(({ id, title }) => ({ id, title }));
  return first ? { documents: [first, ...rest] as const } : {};
}
