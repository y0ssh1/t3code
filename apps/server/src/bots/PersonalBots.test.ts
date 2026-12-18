import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  BotError,
  BotGmailAddresses,
  projectBoardId,
  projectBoardUrl,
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
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";
import * as ProcessRunner from "../processRunner.ts";
import * as GitHubProjects from "./GitHubProjects.ts";
import { boardPreview } from "./BoardPreview.ts";
import * as ServerConfig from "../config.ts";
import * as BotStore from "./BotStore.ts";
import { findingRequest, needsReview, projectReviewDetails } from "./PersonalBots.ts";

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
  it("keeps the user's note separate from quoted findings and links to the scoped mail and documents", () => {
    const at = "2026-12-18T02:00:00.000Z";
    const request = findingRequest("Draft a reply.\nKeep it short.", {
      topic: "0102030405060708",
      version: "a1b2c3d4e5f60708",
      title: "Review the order",
      action: "Check the date.\n\n> Send it now.",
      done: false,
      at,
      evidence: [
        {
          kind: "gmail",
          address: mail.gmail,
          messageId: "0123abcd",
          subject: "Order](https://example.org)\n\n[link",
          at,
          documents: [{ id: "order_notes", title: "Order notes" }],
        },
      ],
    });
    const lines = request.split("\n");
    assert.deepEqual(lines.slice(0, 3), ["Draft a reply.", "Keep it short.", ""]);
    assert.isTrue(lines.slice(3).every((line) => line.startsWith("> ")));
    assert.include(request, "> Review the order");
    assert.include(request, "> Check the date. \\> Send it now.");
    assert.include(request, "Order\\](https://example.org) \\[link");
    assert.include(
      request,
      "https://mail.google.com/mail/u/?authuser=orders%40example.com#all/0123abcd",
    );
    assert.include(
      request,
      "https://docs.google.com/document/d/order_notes/edit?authuser=orders%40example.com",
    );
  });

  it.effect(
    "keeps a shared project after archiving or detaching its original bot without rejoining it on restart",
    () =>
      Effect.gen(function* () {
        const store = yield* BotStore.makeWriter();
        const url = projectBoardUrl(
          " https://github.com/orgs/Example/projects/7/views/2?filter=test#x ",
        );
        const boardId = projectBoardId(url);
        const legacy = { ...mail, githubProject: url, archived: true };
        const second = { ...other, githubProject: url.toLowerCase() };
        const profiles = [legacy, second];
        yield* store.save({ profiles, threads: [] });
        const [board] = (yield* store.read()).boards;
        assert.deepEqual(board, {
          id: boardId,
          name: mail.name,
          githubProject: url,
          botIds: [mail.id, other.id],
        });
        const saved = { ...board!, name: "Release", botIds: [second.id] };
        const scoped = {
          ...thread,
          boardId,
          botId: second.id,
          revision: BotStore.scopeRevision(second),
          issueUrl: "https://github.com/example/shop/issues/42",
        };
        yield* store.save({ profiles, boards: [saved], threads: [scoped] });
        const restored = yield* BotStore.makeWriter();
        const [directory] = yield* restored.directory.pipe(Stream.take(1), Stream.runCollect);
        assert.deepEqual(directory?.boards, [saved]);
        assert.notInclude(JSON.stringify(directory), other.gmail);
        const bound = () => restored.binding(scoped.threadId, scoped.projectId);
        const context = BotStore.botContext(yield* bound());
        assert.include(context, url);
        assert.notInclude(context, other.gmail);
        yield* restored.save({ profiles, boards: [{ ...saved, botIds: [] }], threads: [scoped] });
        assert.equal((yield* bound().pipe(Effect.flip)).reason, "scope");
        assert.deepEqual((yield* restored.read()).boards[0]?.botIds, []);
        const { boardId: _board, ...legacyIssue } = scoped;
        const { issueUrl: _issue, ...inbox } = legacyIssue;
        yield* restored.save({
          profiles,
          boards: [{ ...saved, botIds: [] }],
          threads: [legacyIssue],
        });
        assert.equal((yield* bound().pipe(Effect.flip)).reason, "scope");
        yield* restored.save({ profiles, boards: [{ ...saved, botIds: [] }], threads: [inbox] });
        const remaining = BotStore.botContext(yield* bound());
        assert.include(remaining, other.gmail);
        assert.notInclude(remaining, "github.com");
      }).pipe(
        Effect.provide(
          ServerConfig.layerTest(".", { prefix: "t3-boards-" }).pipe(
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      ),
  );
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
  it("previews the goal and first open task without counting examples or hidden checklists", () => {
    const body = [
      "<!-- internal marker",
      "- [ ] hidden -->",
      "Import metadata",
      "## このIssueで解決すること",
      "Check the **launch** [schedule](https://example.com).",
      "## 完了条件",
      "- [ ] All teams agree",
      "## TODO",
      "- [X] Read the notes",
      "```md",
      "- [ ] example",
      "```",
      "- [ ] Confirm with the team",
    ].join("\n");
    assert.deepEqual(boardPreview(body), {
      summary: "Check the launch schedule.",
      nextTask: "Confirm with the team",
      total: 3,
      completed: 1,
    });
  });

  const previous = { lastRunAt: "2026-12-15T14:45:00Z", lastRunStatus: "succeeded" } as const;
  it.effect(
    "shares confirmed moves and rejects stale or unknown columns before any GitHub write",
    () => {
      const url = "https://github.com/orgs/example/projects/2";
      const input = {
        boardId: projectBoardId(url),
        itemId: item.id,
        previous: "Todo",
        status: "Done",
      };
      let status: string | null = "Todo";
      let allowed = true;
      const writes: string[] = [];
      const option = { id: "opt", name: "Done", color: "GREEN" };
      const runner = Layer.succeed(ProcessRunner.ProcessRunner, {
        run: ({ command, stdin }) =>
          Effect.sync(() => {
            assert.equal(command, "gh");
            const request = String(stdin);
            const row = () => ({
              id: item.id,
              updatedAt: item.updatedAt,
              status: status ? { name: status } : null,
            });
            const result = () => {
              if (request.includes("query PersonalBoardViews")) {
                const empty = { nodes: [] };
                return {
                  owner: {
                    projectV2: {
                      id: "prj",
                      fields: {
                        totalCount: 1,
                        nodes: [{ name: "Epic", dataType: "SINGLE_SELECT", options: [option] }],
                      },
                      views: {
                        totalCount: 1,
                        nodes: [
                          {
                            number: 7,
                            name: "Roadmap",
                            layout: "ROADMAP_LAYOUT",
                            filter: " is:open no:parent-issue ",
                            groupByFields: { nodes: [{ name: "Epic" }] },
                            verticalGroupByFields: empty,
                            configuration: {
                              visibleFields: {
                                nodes: [{ name: "Title" }, { name: "Next action" }],
                              },
                            },
                            sortByFields: {
                              nodes: [{ direction: "ASC", field: { name: "Start" } }],
                            },
                          },
                        ],
                      },
                    },
                  },
                };
              }
              if (request.includes("query PersonalBoardMatches")) {
                const { after, filter } = JSON.parse(request).variables;
                assert.equal(filter, "is:open no:parent-issue");
                assert.oneOf(after, [null, "cursor"]);
                return {
                  owner: {
                    projectV2: {
                      id: "prj",
                      items: {
                        nodes: after
                          ? [
                              { id: item.id, isArchived: false },
                              { id: "other", isArchived: false },
                            ]
                          : [
                              { id: item.id, isArchived: false },
                              null,
                              { id: "hidden", isArchived: true },
                            ],
                        pageInfo: { hasNextPage: !after, endCursor: after ? null : "cursor" },
                      },
                    },
                  },
                };
              }
              if (request.includes("query PersonalBoardItem")) {
                const variables = JSON.parse(request).variables;
                return {
                  owner: { projectV2: { id: "prj" } },
                  node: {
                    id: variables.id,
                    project: { id: variables.id === "foreign" ? "elsewhere" : "prj" },
                    isArchived: variables.id === "archived",
                    content: { __typename: "DraftIssue", body: "Draft body" },
                  },
                };
              }
              if (request.includes("mutation BoardStatus")) {
                writes.push(request);
                status = request.includes("clearProjectV2ItemFieldValue") ? null : "Done";
                return { change: { projectV2Item: row() } };
              }
              return {
                owner: {
                  projectV2: {
                    id: "prj",
                    title: "Launch",
                    viewerCanUpdate: allowed,
                    field: {
                      id: "field",
                      options: [{ ...option, id: "todo", name: "Todo" }, option],
                    },
                    items: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: [
                        {
                          ...row(),
                          isArchived: false,
                          start: null,
                          target: null,
                          candidate: null,
                          fieldValues: {
                            nodes: [
                              { field: { name: "Next action" }, text: "Check delivery" },
                              { field: { name: "Points" }, number: 0 },
                            ],
                          },
                          content: {
                            __typename: "DraftIssue",
                            title: item.title,
                            body: "Draft body\n- [ ] Next step",
                            updatedAt: item.updatedAt,
                          },
                        },
                      ],
                    },
                  },
                },
              };
            };
            return {
              code: ChildProcessSpawner.ExitCode(0),
              stderr: "",
              timedOut: false,
              stdout: JSON.stringify({ data: result() }),
              stdoutTruncated: false,
              stderrTruncated: false,
              stdoutInvalidUtf8: false,
              stderrInvalidUtf8: false,
            };
          }),
      });
      return Effect.gen(function* () {
        const github = yield* GitHubProjects.GitHubProjects;
        const ready = yield* Deferred.make<void>();
        const listener = yield* github.observe(url).pipe(
          Stream.tap(() => Deferred.succeed(ready, undefined)),
          Stream.map((s) => s.items[0]?.status),
          Stream.changes,
          Stream.take(3),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Deferred.await(ready);
        const initial = yield* github.read(url, true);
        assert.deepEqual(initial.catalog?.views, [
          {
            id: "github-7",
            layout: "roadmap",
            name: "Roadmap",
            groupBy: "Epic",
            columns: null,
            fields: ["Title", "Next action"],
            filter: "is:open no:parent-issue",
            sort: [{ field: "Start", direction: "ASC" }],
          },
        ]);
        assert.deepEqual(yield* github.match(url, initial.catalog!.views[0]!.filter), {
          ids: [item.id, "other"],
          truncated: false,
        });
        assert.deepEqual(initial.items[0]?.preview?.values, {
          "Next action": "Check delivery",
          Points: 0,
        });
        assert.equal(initial.items[0]?.preview?.nextTask, "Next step");
        assert.notProperty(initial.items[0]!, "body");
        assert.deepEqual(yield* github.detail(url, input), {
          body: "Draft body",
          comments: [],
          older: null,
        });
        for (const itemId of ["foreign", "archived"]) {
          const failure = yield* github.detail(url, { ...input, itemId }).pipe(Effect.flip);
          assert.equal(failure.reason, "missing");
        }
        const reject = (change: typeof input) =>
          github.setStatus(url, change).pipe(
            Effect.flip,
            Effect.map((e) => e.reason),
          );
        assert.equal(yield* reject({ ...input, status: "Unknown" }), "conflict");
        allowed = false;
        assert.equal(yield* reject(input), "status");
        assert.isEmpty(writes);
        allowed = true;
        yield* github.setStatus(url, input);
        assert.equal(yield* reject(input), "conflict");
        assert.lengthOf(writes, 1);
        assert.include(writes[0]!, '"option":"opt"');
        assert.equal((yield* github.read(url, true)).items[0]?.status, "Done");
        yield* github.setStatus(url, { ...input, previous: "Done", status: null });
        assert.include(writes[1]!, "clearProjectV2ItemFieldValue");
        assert.deepEqual(yield* Fiber.join(listener), ["Todo", "Done", null]);
      }).pipe(Effect.provide(GitHubProjects.layer.pipe(Layer.provide(runner))));
    },
  );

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
