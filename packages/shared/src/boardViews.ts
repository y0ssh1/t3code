import type {
  BoardField,
  BoardMatches,
  BoardViewSpec,
  BotProject,
  BotProjectItem,
  ProjectBoard,
} from "@t3tools/contracts";

export function boardViews(project: BotProject | null | undefined, board: ProjectBoard) {
  return [...(project?.catalog?.views ?? []), ...(board.views ?? [])];
}

export function githubViewUrl(board: ProjectBoard, viewId: string | undefined) {
  return viewId?.startsWith("github-")
    ? board.githubProject + "/views/" + viewId.slice(7)
    : board.githubProject;
}

export function findBoardView(project: BotProject, board: ProjectBoard, key: string) {
  const views = boardViews(project, board);
  const byId = views.find((entry) => entry.id === key);
  if (byId) return byId;
  const byName = views.filter((entry) => entry.name === key);
  return byName.length === 1 ? byName[0] : undefined;
}

export function boardValues(item: BotProjectItem, name: string): readonly string[] {
  const { preview, issue } = item;
  let value: string | number | readonly string[] | null | undefined;
  switch (name) {
    case "Title":
      return [item.title];
    case "Status":
      value = item.status;
      break;
    case "Epic":
      value = preview?.epic;
      break;
    case "Start":
      value = item.start;
      break;
    case "Target":
      value = item.target;
      break;
    case "担当候補":
      value = item.candidate;
      break;
    case "Assignees":
      return preview?.assignees ?? [];
    case "Repository":
      value = issue?.repository;
      break;
    case "Updated":
      value = item.updatedAt.slice(0, 10);
      break;
    default:
      value =
        preview?.values && Object.hasOwn(preview.values, name) ? preview.values[name] : undefined;
      if (name === "Parent issue" && !value && issue?.parent) value = "#" + issue.parent;
  }
  if (value == null || value === "") return [];
  return typeof value === "object" ? value : [String(value)];
}

export function boardFields(project: BotProject): readonly BoardField[] {
  return (
    project.catalog?.fields ?? [
      { name: "Title", dataType: "TITLE" },
      { name: "Status", dataType: "SINGLE_SELECT", options: project.statuses ?? [] },
      { name: "Assignees", dataType: "ASSIGNEES" },
      { name: "Start", dataType: "DATE" },
      { name: "Target", dataType: "DATE" },
      { name: "Epic", dataType: "SINGLE_SELECT" },
      { name: "Parent issue", dataType: "PARENT_ISSUE" },
      { name: "担当候補", dataType: "TEXT" },
    ]
  );
}

export function boardVisibleFields(view: BoardViewSpec, fields: readonly BoardField[]) {
  const names = view.fields.length
    ? view.fields
    : ["Title", "Assignees", "Status", "Start", "Target"];
  return [...new Set(["Title", ...names])].flatMap((name) =>
    fields.filter((field) => field.name === name),
  );
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
function fieldCompare(field: BoardField | undefined) {
  const names =
    field?.options?.map((option) => option.name) ??
    field?.iterations?.map((entry) => entry.title) ??
    [];
  const rank = new Map(names.map((name, i) => [name, i]));
  return (a: string | null, b: string | null, descending = false) => {
    if (a === b) return 0;
    if (a === null || b === null) return a === null ? 1 : -1;
    const order = (rank.get(a) ?? names.length) - (rank.get(b) ?? names.length);
    const comparison =
      order || (field?.dataType === "NUMBER" ? Number(a) - Number(b) : collator.compare(a, b));
    return descending ? -comparison : comparison;
  };
}

export type BoardGroup = { name: string | null; color: string; items: BotProjectItem[] };

export function boardGroups(
  items: readonly BotProjectItem[],
  fields: readonly BoardField[],
  groupBy: string | null,
  emptyColumns = false,
): BoardGroup[] {
  if (!groupBy) return [{ name: null, color: "GRAY", items: [...items] }];
  const field = fields.find((f) => f.name === groupBy);
  const groups = new Map<string | null, BoardGroup>();
  const colors = new Map(field?.options?.map((o) => [o.name, o.color]));
  if (emptyColumns)
    for (const [name, color] of colors) groups.set(name, { name, color, items: [] });
  for (const item of items) {
    const names = boardValues(item, groupBy);
    for (const name of names.length ? names : [null]) {
      const group = groups.get(name) ?? {
        name,
        color: name ? (colors.get(name) ?? "GRAY") : "GRAY",
        items: [],
      };
      group.items.push(item);
      groups.set(name, group);
    }
  }
  const compare = fieldCompare(field);
  return [...groups.values()].sort((a, b) => compare(a.name, b.name));
}

export function projectViewItems(
  project: BotProject,
  view: BoardViewSpec,
  matches: BoardMatches | null,
) {
  const ids = view.filter.trim() ? new Set(matches?.ids) : null;
  const items = ids ? project.items.filter((item) => ids.has(item.id)) : [...project.items];
  if (!view.sort.length) return items;
  const fields = boardFields(project);
  const sorts = view.sort.map(({ field, direction }) => ({
    field,
    descending: direction === "DESC",
    compare: fieldCompare(fields.find((f) => f.name === field)),
  }));
  return items.sort((a, b) => {
    for (const sort of sorts) {
      const result = sort.compare(
        boardValues(a, sort.field)[0] ?? null,
        boardValues(b, sort.field)[0] ?? null,
        sort.descending,
      );
      if (result) return result;
    }
    return 0;
  });
}
