import { BotGmailAddress } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const validAddress = Schema.is(BotGmailAddress);

function address(value: string) {
  const trimmed = value.trim();
  const email = (/^[^<>]*<([^<>]+)>$/.exec(trimmed)?.[1] ?? trimmed).trim().toLowerCase();
  return validAddress(email) ? email : undefined;
}

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replaceAll(/\s+/g, " ").trim();
}

function caseNumbers(text: string) {
  const pattern =
    /(?:案件|受付|照会|管理|申込(?:み)?|申請|問い?合わ?せ|チケット|\b(?:case|ticket|reference|ref)\b)\s*(?:番号|no\.?|id|#|:)\s*[:#]?\s*([a-z0-9]+(?:[-_][a-z0-9]+)*)/g;
  const numbers = new Set<string>();
  const clean = normalize(text);
  for (const [, number] of clean.matchAll(pattern)) {
    if (number && number.length >= 5 && /\d/.test(number)) numbers.add(number);
  }
  for (const [key] of clean.matchAll(/(?<![a-z0-9_-])[a-z]{2,8}-\d{4,12}(?![a-z0-9_-])/g))
    numbers.add(key);
  return numbers;
}

function subjectKey(subject: string) {
  return normalize(subject)
    .replace(/^(?:(?:re|返信|回答)\s*:\s*|【(?:ご?回答|ご?送付|ご?依頼)】\s*)+/, "")
    .replace(/(?:の件|につきまして|について|に関して)$/, "")
    .replace(/の?ご?(?:依頼|お願い)$/, "")
    .replace(
      /(?:の|を)?ご?(?:回答|送付|提出|確認(?:結果)?|お送り)(?:いたします|します|しました)?$/,
      "",
    )
    .replaceAll(/[\s【】()[\]「」]/g, "");
}

export function target(message: {
  from: string;
  replyTo: string;
  messageId: string;
  subject: string;
  snippet: string;
}) {
  const contact = address(message.replyTo || message.from);
  if (!contact || /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply)@/.test(contact)) return;
  return {
    contact,
    messageId: /^<[^<>\s]+@[^<>\s]+>$/.test(message.messageId) ? message.messageId : undefined,
    cases: caseNumbers(message.subject + " " + message.snippet),
    subject: subjectKey(message.subject),
  };
}

export type Target = NonNullable<ReturnType<typeof target>>;

export function recipients(to: readonly string[] | null | undefined) {
  return new Set(to?.map(address).filter((item) => item !== undefined));
}

export function isForwardOrAutomatic(subject: string) {
  return /^(?:(?:re|返信)\s*:\s*)*(?:(?:fwd?|転送)\s*:|自動返信|自動応答|out of office|automatic reply)/.test(
    normalize(subject),
  );
}

export function parent(headers: { inReplyTo: string; references: string }) {
  // References also lists earlier messages that the sender didn't directly answer.
  return headers.inReplyTo || headers.references.match(/<[^<>\s]+@[^<>\s]+>$/)?.[0];
}

export function answer(sent: { subject: string; snippet: string }) {
  const text = normalize(sent.subject + " " + sent.snippet.slice(0, 550));
  if (
    /(?:回答|送付|提出|添付|お送り)(?:を|の|して)?(?:ご?依頼|お願い|ください|下さい|いただけ|いただきた|お待ち)/.test(
      text,
    )
  )
    return;
  if (
    !/回答|送付|提出|添付|お送り|承知しました|確認(?:結果|しました)|\b(?:answer|attached|response)\b/.test(
      text,
    )
  )
    return;
  const cases = caseNumbers(text);
  if (cases.size > 1) return;
  const subject = subjectKey(sent.subject);
  if (!cases.size && subject.length < (/\d/.test(subject) ? 6 : 8)) return;
  return (target: Target) =>
    cases.size
      ? target.cases.size === 1 && cases.isSubsetOf(target.cases)
      : !target.cases.size && subject === target.subject;
}
