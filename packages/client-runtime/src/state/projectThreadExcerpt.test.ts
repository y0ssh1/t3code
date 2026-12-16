import {
  MessageId,
  ProjectId,
  ThreadId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  v2MessageRow,
  v2Now,
  v2Project,
  v2Projection,
  v2ThreadId,
} from "./orchestrationV2TestFixtures.ts";
import { projectThreadExcerpt } from "./projectThreadExcerpt.ts";

const expected = { projectId: v2Project.id, threadId: v2ThreadId };
const other = ThreadId.make("other");
const question = v2MessageRow('Launch? <t3_context version="1">Private attachment</t3_context>', 1);
const answer = v2MessageRow("Friday", 2);
if (answer.item.type !== "user_message") throw new Error("Expected a user message fixture");
const final = {
  ...answer,
  item: {
    ...answer.item,
    type: "assistant_message",
    messageId: MessageId.make("reply"),
    phase: "final_answer",
    text: "Friday",
    streaming: false,
  },
} as const;
const excerpt = (...visibleTurnItems: OrchestrationV2ProjectedTurnItem[]) =>
  projectThreadExcerpt(expected, { thread: v2Projection.thread, visibleTurnItems });

describe("Project watch source boundaries", () => {
  it("takes only the local exchange and omits attached context, inherited history and interim output", () => {
    const foreign = v2MessageRow("Private", 3);
    expect(
      excerpt(
        v2MessageRow("Previous exchange", 0),
        question,
        final,
        { ...foreign, visibility: "inherited" },
        { ...foreign, sourceThreadId: other },
        { ...foreign, item: { ...foreign.item, threadId: other } },
        { ...final, item: { ...final.item, phase: "commentary", text: "Commentary" } },
        { ...final, item: { ...final.item, streaming: true, text: "Unfinished" } },
      )?.text,
    ).toBe("User: Launch?\nAssistant: Friday");
    expect(excerpt({ ...foreign, visibility: "synthetic" })).toBeNull();
    expect(excerpt(v2MessageRow("a".repeat(329) + " b", 4))?.text).toBe("User: " + "a".repeat(329));
    if (question.item.type !== "user_message") throw new Error("Expected a user message");
    expect(
      excerpt({ ...question, item: { ...question.item, senderThreadId: other } }, final),
    ).toBeNull();
  });

  it("rejects a moved, archived, hidden or bot conversation even after it was selected", () => {
    const { thread } = v2Projection;
    for (const current of [
      { ...thread, projectId: ProjectId.make("outside") },
      { ...thread, archivedAt: v2Now },
      { ...thread, deletedAt: v2Now },
      { ...thread, lineage: { ...thread.lineage, sideChat: true } },
      { ...thread, id: ThreadId.make("personal-bot-test") },
    ]) {
      const id = current.id;
      const row = { ...question, sourceThreadId: id, item: { ...question.item, threadId: id } };
      expect(
        projectThreadExcerpt(
          { ...expected, threadId: id },
          { thread: current, visibleTurnItems: [row] },
        ),
      ).toBeNull();
    }
  });
});
