import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  BotError,
  BotGmailAddresses,
  type BotProjectItem,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as BotStore from "./BotStore.ts";
import { needsReview, projectReviewDetails } from "./PersonalBots.ts";

const encodeError = Schema.encodeEffect(Schema.fromJsonString(BotError));
const mail = {
  id: "mail",
  name: "Orders",
  gmail: "orders@example.com",
  gmailLinkId: "link_orders",
  memory: "Use the order date.",
};
const other = {
  id: "other",
  name: "Shipping",
  gmail: "shipping@example.com",
  gmailLinkId: "link_shipping",
  memory: "Use the dispatch date.",
};
const thread = {
  botId: mail.id,
  revision: BotStore.scopeRevision(mail),
  projectId: ProjectId.make("project"),
  threadId: ThreadId.make("personal-bot-test"),
};

describe("Bot scope", () => {
  it.effect(
    "loads just this bot's current notes across turns and rejects changes to the source or project",
    () =>
      Effect.gen(function* () {
        const store = yield* BotStore.makeWriter();
        const start = () => store.binding(thread.threadId, thread.projectId);
        yield* store.save({ profiles: [other, mail], threads: [thread] });
        const first = BotStore.botContext(yield* start());
        for (const expected of [mail.memory, mail.gmail, mail.gmailLinkId])
          assert.include(first, expected);
        for (const excluded of [other.memory, other.gmail, other.gmailLinkId])
          assert.notInclude(first, excluded);
        const edited = { ...mail, memory: "Only report unpaid orders." };
        yield* store.save({ profiles: [edited, other], threads: [thread] });
        const second = BotStore.botContext(yield* start());
        assert.include(second, edited.memory);
        assert.notInclude(second, mail.memory);
        assert.equal(
          (yield* store.binding(thread.threadId, ProjectId.make("another")).pipe(Effect.flip))
            .reason,
          "scope",
        );
        for (const replacement of [
          { ...mail, gmail: other.gmail },
          { ...mail, gmailLinkId: other.gmailLinkId },
          { ...mail, githubProject: "https://github.com/users/example/projects/3" },
        ]) {
          yield* store.save({ profiles: [replacement], threads: [thread] });
          assert.equal((yield* start().pipe(Effect.flip)).reason, "scope");
        }
        const instanceId = ProviderInstanceId.make("work");
        const selected = {
          id: mail.id,
          name: mail.name,
          gmail: { accounts: [mail.gmail, "billing@example.com"], instanceId },
        } as const;
        const bound = { ...thread, revision: BotStore.scopeRevision(selected) };
        yield* store.save({ profiles: [selected, other], threads: [bound] });
        const context = BotStore.botContext(
          yield* store.binding(thread.threadId, thread.projectId, instanceId),
        );
        for (const address of selected.gmail.accounts) assert.include(context, address);
        for (const unrelated of [other.gmail, other.memory, mail.gmailLinkId])
          assert.notInclude(context, unrelated);
        yield* store.save({ profiles: [selected], threads: [{ ...bound, mailbox: mail.gmail }] });
        const handoff = BotStore.botContext(yield* start());
        assert.include(handoff, mail.gmail);
        assert.notInclude(handoff, "billing@example.com");
        yield* store.save({ profiles: [selected], threads: [{ ...bound, mailbox: other.gmail }] });
        assert.equal((yield* start().pipe(Effect.flip)).reason, "scope");
        yield* store.save({ profiles: [selected], threads: [bound] });
        const wrongProvider = yield* store
          .binding(thread.threadId, thread.projectId, ProviderInstanceId.make("other"))
          .pipe(Effect.flip);
        assert.equal(wrongProvider.reason, "scope");
        yield* store.save({
          profiles: [{ ...selected, gmail: { accounts: [mail.gmail, other.gmail], instanceId } }],
          threads: [bound],
        });
        assert.equal((yield* start().pipe(Effect.flip)).reason, "scope");
        const valid = Schema.is(BotGmailAddresses);
        assert.isFalse(valid([]));
        assert.isFalse(valid([mail.gmail, mail.gmail.toUpperCase()]));
        assert.isFalse(valid([mail.gmail, "oops"]));
        yield* store.save({ profiles: [mail, mail], threads: [thread] });
        assert.equal((yield* start().pipe(Effect.flip)).reason, "configuration");
        const fs = yield* FileSystem.FileSystem;
        yield* fs.writeFileString(store.filePath, mail.gmail + "invalid");
        const error = yield* start().pipe(Effect.flip);
        const wire = yield* encodeError(error);
        assert.notInclude(wire, mail.gmail);
        assert.equal(error.reason, "configuration");
      }).pipe(
        Effect.provide(
          ServerConfig.layerTest(".", { prefix: "t3-bot-scope-" }).pipe(
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      ),
  );
});

describe("GitHub Project checks", () => {
  const now = DateTime.makeZonedUnsafe("2026-12-15T15:30:00Z", { timeZone: "Asia/Tokyo" });
  const item: BotProjectItem = {
    id: "item",
    title: "Review",
    start: null,
    status: null,
    candidate: null,
    issue: { repository: "example/demo", number: 2, parent: 1, closed: false },
    updatedAt: "2026-12-01T03:00:00Z",
    target: "2026-12-17",
  };
  const previous = { lastRunAt: "2026-12-15T14:45:00Z", lastRunStatus: "succeeded" } as const;
  it("uses local calendar days for reminders and still picks up later issue changes", () => {
    const sameDay = { ...previous, lastRunAt: "2026-12-15T15:05:00Z" };
    assert.isTrue(needsReview(item, previous, now));
    assert.isFalse(needsReview(item, sameDay, now));
    assert.isFalse(needsReview({ ...item, target: "2026-12-18" }, previous, now));
    assert.isTrue(needsReview({ ...item, target: "2026-12-01" }, previous, now));
    assert.isFalse(needsReview({ ...item, target: null }, previous, now));
    assert.isTrue(
      needsReview({ ...item, target: null, updatedAt: "2026-12-15T15:10:00Z" }, sameDay, now),
    );
  });
  it("keeps a project check to the selected open issues, without copying titles or drafts", () => {
    const project = "https://github.com/orgs/example/projects/1";
    const board = {
      title: "Review",
      truncated: false,
      items: [
        { ...item, title: "Untrusted external text" },
        { ...item, issue: null },
        { ...item, issue: { ...item.issue!, number: 3, closed: true } },
        { ...item, target: null, issue: { ...item.issue!, number: 4 } },
      ],
    };
    const details = projectReviewDetails(project, board, (entry) =>
      needsReview(entry, previous, now),
    );
    assert.equal(
      details,
      `GitHub Project: ${project}\nhttps://github.com/example/demo/issues/2\nProject Target: 2026-12-17 • Start: unset • Updated: 2026-12-01T03:00:00Z`,
    );
    assert.equal(
      projectReviewDetails(project, board, () => false),
      null,
    );
    const manual = projectReviewDetails(project, board, () => true)!;
    assert.include(manual, "/issues/4");
    assert.notInclude(manual, "/issues/3");
  });
  it("checks a new or failed task, never a draft or closed issue", () => {
    const fresh = { lastRunAt: null, lastRunStatus: "never" } as const;
    assert.isTrue(needsReview({ ...item, target: null }, fresh, now));
    assert.isTrue(
      needsReview({ ...item, target: null }, { ...previous, lastRunStatus: "failed" }, now),
    );
    assert.isFalse(needsReview({ ...item, issue: null }, fresh, now));
    assert.isFalse(needsReview({ ...item, issue: { ...item.issue!, closed: true } }, fresh, now));
  });
});
