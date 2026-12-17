import { describe, expect, it } from "@effect/vitest";
import type { BotProjectItem } from "@t3tools/contracts";
import {
  boardCalendarDate,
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
    const all = boardTimeWindow(rows, boardDay("2027-01-01")!, "all", 0);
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
