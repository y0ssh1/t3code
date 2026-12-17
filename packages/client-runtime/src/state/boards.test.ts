import { describe, expect, it } from "@effect/vitest";
import type { BoardViewSpec, BotProjectItem } from "@t3tools/contracts";
import { boardGroups, boardValues, findBoardView } from "@t3tools/shared/boardViews";
import {
  boardCalendarDate,
  boardViewItems,
  boardDate,
  boardDay,
  boardList,
  boardSchedule,
  boardTimeWindow,
} from "./boards.ts";

const item = (id: string, start: string | null, target: string | null): BotProjectItem => ({
  id,
  start,
  target,
  title: id,
  status: null,
  issue: null,
  candidate: null,
  updatedAt: "2026-01-01T00:00:00Z",
});

describe("Project views", () => {
  const view: BoardViewSpec = {
    id: "github-12",
    name: "This week",
    layout: "table",
    filter: "is:open sprint:@current",
    groupBy: "Assignees",
    columns: null,
    fields: ["Title", "Next", "Points"],
    sort: [{ field: "Points", direction: "DESC" }],
  };
  const task = (id: string, assignees: string[], points?: number) => ({
    ...item(id, null, null),
    preview: {
      summary: "",
      nextTask: null,
      completed: 0,
      total: 0,
      epic: null,
      assignees,
      comments: 0,
      values: {
        Next: "Post an update",
        Sprint: "Cycle 1",
        ...(points === undefined ? {} : { Points: points }),
      },
    },
  });
  const fields = [
    { name: "Points", dataType: "NUMBER" },
    {
      name: "Sprint",
      dataType: "ITERATION",
      iterations: [{ title: "Cycle 1", startDate: "2028-02-24", duration: 7 }],
    },
  ];
  const project = {
    title: "Example",
    items: [
      task("none", []),
      task("zero", ["pat"], 0),
      task("other", ["kim"], 60),
      task("shared", ["pat", "kim"], 10),
    ],
    truncated: false,
    catalog: { fields, views: [view], truncated: false },
  };
  const copy = { ...view, id: "local-1111111111111111" };
  const board = {
    id: "0123456789abcdef",
    name: "Launch",
    githubProject: "https://github.com/orgs/example/projects/1",
    botIds: [],
    views: [copy],
  };
  const matches = { ids: ["none", "zero", "shared"], truncated: false };
  it("shows only GitHub matches, keeps missing values last and counts multi-assignee rows once", () => {
    expect(boardViewItems(project, view, null, new Map())).toEqual([]);
    const sorted = boardViewItems(project, view, matches, new Map(), "post update");
    expect(sorted.map((i) => i.id)).toEqual(["shared", "zero", "none"]);
    expect(boardValues(sorted[1]!, "Points")).toEqual(["0"]);
    const list = boardList(project, board, [], "", false, 4, false, view, matches);
    expect(list.total).toBe(3);
    expect(list.rows.map((r) => [r.group, r.item.id, r.heading])).toEqual([
      ["kim", "shared", true],
      ["pat", "shared", true],
      ["pat", "zero", false],
      [null, "none", true],
    ]);
    expect(list.rows[2]?.fields).toEqual([
      { name: "Next", value: "Post an update" },
      { name: "Points", value: "0" },
    ]);
    expect(
      boardGroups(
        sorted,
        [
          {
            name: "Assignees",
            dataType: "SINGLE_SELECT",
            options: [
              { name: "pat", color: "BLUE" },
              { name: "kim", color: "RED" },
            ],
          },
        ],
        "Assignees",
      ).map((g) => g.name),
    ).toEqual(["pat", "kim", null]);
  });
  it("requires an ID for duplicate names and ends iterations on their last calendar day", () => {
    expect(findBoardView(project, board, view.name)).toBeUndefined();
    expect(findBoardView(project, board, copy.id)).toEqual(copy);
    expect(findBoardView(project, board, view.id)).toEqual(view);
    expect(boardDate(project.items[0]!, fields[1], true)).toBe(boardDay("2028-03-01"));
  });
});

describe("Project timeline", () => {
  it("keeps review-only items, starts, and undated drafts when grouping across statuses", () => {
    const items = [
      item("draft", null, null),
      item("starts", "2026-03-09", null),
      item("review", null, "2026-03-08"),
      { ...item("range", "2026-03-08", "2026-03-11"), status: "In progress" },
      item("correction", "2026-03-12", "2026-03-10"),
    ];
    const rows = boardSchedule(items);
    expect(rows.find((r) => r.item.id === "correction")).toMatchObject({
      reversed: true,
      from: boardDay("2026-03-10"),
      to: boardDay("2026-03-10"),
    });
    const board = {
      name: "Work",
      id: "0123456789abcdef",
      githubProject: "https://github.com/orgs/example/projects/1",
      botIds: [],
    };
    const result = boardList(
      { title: board.name, items, truncated: false },
      board,
      [],
      "",
      false,
      5,
      true,
    );
    expect(result.rows.map((r) => [r.item.id, r.group, r.heading])).toEqual([
      ["review", "2026-03-08", true],
      ["range", "2026-03-08", false],
      ["starts", "2026-03-09", true],
      ["correction", "2026-03-10", true],
      ["draft", null, true],
    ]);
  });

  it("fits the last review day even when a long-running item ends after every later start", () => {
    const rows = boardSchedule([
      item("launch", "2026-12-31", "2028-02-29"),
      item("checkpoint", null, "2027-02-15"),
      item("no date", null, null),
    ]);
    const all = boardTimeWindow(rows, boardDay("2027-01-01")!, "all");
    expect(boardCalendarDate(all.start).toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(
      boardCalendarDate(all.end - 1)
        .toISOString()
        .slice(0, 10),
    ).toBe("2028-02-29");
    expect(all.ticks).toContain(boardDay("2027-01-01"));
    expect(boardDay("2027-02-29")).toBeNull();
  });
});
