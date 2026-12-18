import { uniiincFingerprint, type UniiincRequest, type UniiincResult } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

type Check = Extract<UniiincRequest["action"], { type: "check" }>;
const decode = Schema.decodeUnknownOption(
  Schema.Struct({
    sender: Schema.String.check(Schema.isMaxLength(100)),
    rows: Schema.Array(
      Schema.Struct({
        time: Schema.String,
        side: Schema.Literals(["left", "right", "other"]),
        message: Schema.String.check(Schema.isMaxLength(64_000)),
      }),
    ).check(Schema.isMaxLength(200)),
  }),
);

// UNIIINC labels bubbles with MM/DD HH:mm in Japan. Resolve the year around the notification.
const minute = 60_000;
function timestamp(time: string, receivedAt: number) {
  const match = /^(\d\d)\/(\d\d) (\d\d):(\d\d)$/.exec(time);
  if (!match) return;
  const [, month, day, hour, min] = match.map(Number);
  const japan = 9 * 60 * minute;
  const { year } = DateTime.toPartsUtc(DateTime.makeUnsafe(receivedAt + japan));
  for (const y of [year, year + 1, year - 1]) {
    const date = DateTime.makeUnsafe({
      year: y,
      month: month!,
      day: day!,
      hour: hour!,
      minute: min!,
    });
    const parts = DateTime.toPartsUtc(date);
    if (parts.month !== month || parts.day !== day || parts.hour !== hour || parts.minute !== min)
      continue;
    const at = DateTime.toEpochMillis(date) - japan;
    if (Math.abs(at - receivedAt) < 180 * 24 * 60 * minute) return at;
  }
}

export function replyStatus(check: Check, snapshot: unknown, now: number): UniiincResult {
  const decoded = decode(snapshot);
  if (decoded._tag === "None" || now - check.receivedAt >= 180 * 24 * 60 * minute)
    return "unavailable";
  const { sender, rows } = decoded.value;
  const times = rows.map((row) => timestamp(row.time, check.receivedAt));
  const matches = rows.flatMap((row, i) => {
    const at = times[i];
    return row.side === "left" &&
      at !== undefined &&
      at <= check.receivedAt &&
      check.receivedAt - at <= 10 * minute &&
      uniiincFingerprint(sender, row.message) === check.fingerprint
      ? [i]
      : [];
  });
  if (matches.length !== 1) return "unavailable";
  const start = matches[0]!;
  for (let i = start + 1; i < rows.length; i++) {
    const row = rows[i]!;
    const at = times[i];
    // A new incoming message or proposal could start another request in the same chat.
    if (
      row.side !== "right" ||
      !row.message.trim() ||
      at === undefined ||
      at < times[start]! ||
      at > now
    )
      break;
    if (check.reopenedAt === undefined || at > check.reopenedAt) return "answered";
  }
  return "unanswered";
}

// Runs in an isolated world. Use the timestamp's rendered edge, never names written inside a bubble.
// The list of other chats, proposed introductions and the editable message are outside this scan.
export const readChat = String.raw`
new Promise(resolve => {
  const read = () => {
    const input = document.querySelector('textarea[placeholder^="メッセージを入力"]');
    if (!input) return;
    let pane = input.parentElement;
    while (pane && !pane.querySelector('h3')) pane = pane.parentElement;
    if (!pane || pane.querySelectorAll('h3').length !== 1) return;
    const sender = pane.querySelector('h3').innerText.trim();
    const bounds = input.getBoundingClientRect();
    if (!sender || bounds.width < 300) return;
    const rows = [];
    const walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const time = node.textContent.trim();
      if (!/^\d\d\/\d\d \d\d:\d\d$/.test(time)) continue;
      if (!(node.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      let stamp = node.parentElement;
      if (stamp.innerText.trim() !== time) continue;
      while (stamp !== pane && !stamp.previousElementSibling) stamp = stamp.parentElement;
      const bubble = stamp !== pane && stamp.previousElementSibling;
      const box = bubble && bubble.getBoundingClientRect();
      let side = 'other';
      if (box && box.width && box.height && box.bottom <= rect.top + 3 &&
          !bubble.querySelector('button, input, textarea, [contenteditable=true]')) {
        if (rect.left < bounds.left + bounds.width * .18 && Math.abs(box.left - rect.left) < 32)
          side = 'left';
        if (rect.right > bounds.right - bounds.width * .18 && Math.abs(box.right - rect.right) < 32)
          side = 'right';
      }
      rows.push({ time, side, message: side === 'other' ? '' : bubble.innerText.trim().slice(0,64001) });
    }
    if (rows.length) {
      observer.disconnect();
      resolve({sender, rows: rows.slice(-200)});
    }
  };
  const observer = new MutationObserver(read);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  read();
})`;
