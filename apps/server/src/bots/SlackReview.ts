import { DEFAULT_SLACK_REVIEW_LIMIT, type SlackSource } from "@t3tools/contracts";
import type { SlackState } from "./BotStore.ts";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const batchSize = 16;
export const queueFull = (state: Pick<SlackState, "queue">) => (state.queue?.length ?? 0) >= 96;

export function nextBatch(
  { queue = [], channelWindows }: Pick<SlackState, "queue" | "channelWindows">,
  now: number,
) {
  const unavailable = new Set(channelWindows?.filter((w) => w.unavailable).map((w) => w.id));
  const blocked = (topic: string) =>
    unavailable.size && Number(unavailable.has(topic.split(":", 1)[0]!));
  return queue
    .filter((row) => !row.recheck || row.recheck.at <= now)
    .toSorted(
      (a, b) =>
        blocked(a.topic) - blocked(b.topic) ||
        Number(b.priority) - Number(a.priority) ||
        a.queuedAt - b.queuedAt,
    )
    .slice(0, batchSize);
}

// Match only an entire acknowledgement. In particular, keep requests that start with thanks.
export function acknowledgement(text: string, user: string) {
  if (text.length > 160) return false;
  const words = text.replaceAll(`<@${user}>`, "").replace(/[\s。.!！、,]+/g, "");
  if (!words) return false;
  const body = words.replace(
    /:(?:\+1|thumbsup|pray|thanks|bow|ok_hand|white_check_mark):|[👍🙏👌🙇✅]\p{Emoji_Modifier}?\uFE0F?/gu,
    "",
  );
  return (
    !body ||
    /^(?:ありがとう(?:ございます|ございました)?|了解(?:です|しました|いたしました)?|承知(?:しました|いたしました)|thanks(?:alot)?|thankyou(?:verymuch)?|thx|gotit)$/i.test(
      body,
    )
  );
}

export function priority(text: string, user: string, target: string) {
  return (
    target === "direct" ||
    text.includes(`<@${user}>`) ||
    /至急|緊急|今日中|本日中|障害発生|期限変更|🚨|\b(?:urgent|asap|blocker|blocked|outage|due today)\b/i.test(
      text,
    )
  );
}

export function reviewPlan(
  state: Pick<SlackState, "queue" | "reviews">,
  limit: SlackSource["reviewLimit"] = DEFAULT_SLACK_REVIEW_LIMIT,
  now: number,
) {
  const queue = (state.queue ?? []).filter((row) => !row.recheck || row.recheck.at <= now);
  const reviews = state.reviews?.filter((r) => r.at > now - day) ?? [];
  const automatic = reviews.filter((r) => !r.manual);
  const waiting = queue.length;
  const full = queueFull(state);
  const stats = {
    reviews,
    automatic: automatic.length,
    waiting,
    full,
    ...(reviews.some((r) => r.tokens !== undefined)
      ? { tokens: reviews.reduce((total, r) => total + (r.tokens ?? 0), 0) }
      : {}),
  };
  if (!limit || !waiting) return { ...stats, nextAt: undefined };
  const urgent = queue.some((c) => c.priority);
  const last = reviews.at(-1)?.at;
  const nextAt = Math.max(
    urgent || waiting >= batchSize ? 0 : Math.min(...queue.map((c) => c.queuedAt)) + 15 * minute,
    last === undefined ? 0 : last + (urgent ? 5 : 15) * minute,
    automatic.length >= 4 ? automatic.at(-4)!.at + hour : 0,
    automatic.length >= limit ? automatic.at(-limit)!.at + day : 0,
  );
  return { ...stats, nextAt };
}
