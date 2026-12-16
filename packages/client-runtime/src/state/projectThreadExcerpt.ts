import {
  type BotThreadExcerpt,
  type OrchestrationV2ThreadProjection,
  type ThreadId,
  type ProjectId,
  isBotThread,
  isListedThreadLineage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

// A bounded snapshot may include inherited turns from another project or messages from a side chat.
export function projectThreadExcerpt(
  expected: { threadId: ThreadId; projectId: ProjectId },
  {
    thread,
    visibleTurnItems,
  }: Pick<OrchestrationV2ThreadProjection, "thread" | "visibleTurnItems">,
): BotThreadExcerpt | null {
  if (
    thread.id !== expected.threadId ||
    thread.projectId !== expected.projectId ||
    thread.archivedAt ||
    thread.deletedAt ||
    isBotThread(thread.id) ||
    !isListedThreadLineage(thread.lineage)
  )
    return null;
  const excerpts: string[] = [];
  let at: string | undefined;
  for (let i = visibleTurnItems.length - 1; i >= 0 && excerpts.length < 2; i--) {
    const row = visibleTurnItems[i]!;
    if (
      row.visibility !== "local" ||
      row.sourceThreadId !== thread.id ||
      row.item.threadId !== thread.id
    )
      continue;
    const item = row.item;
    if (item.type === "assistant_message") {
      if (
        item.streaming ||
        item.delivery ||
        (item.phase && item.phase !== "final_answer") ||
        excerpts.length
      )
        continue;
    } else if (item.type === "user_message") {
      if (
        item.senderThreadId ||
        item.linkedSender ||
        item.workflowScript ||
        item.scheduledTaskId ||
        item.idleCompaction
      )
        return null;
    } else continue;
    const text = item.text.replace(/<t3_context\b[^>]*>[\s\S]*?(?:<\/t3_context>|$)/gi, "").trim();
    if (text) {
      const answer = item.type === "assistant_message";
      at ??= DateTime.formatIso(item.updatedAt);
      excerpts.unshift(
        (answer ? "Assistant: " : "User: ") + text.slice(0, answer ? 540 : 330).trimEnd(),
      );
    }
    if (item.type === "user_message") break;
  }
  if (!at) return null;
  return {
    threadId: thread.id,
    title: thread.title.slice(0, 220),
    at,
    text: excerpts.join("\n"),
    issues: (thread.issues ?? [])
      .map((issue) => issue.url)
      .filter(
        (url) =>
          /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+$/.test(url) && url.length <= 320,
      )
      .slice(0, 10),
  };
}
