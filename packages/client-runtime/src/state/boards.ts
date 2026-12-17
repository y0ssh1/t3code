import {
  botIssueUrl,
  IssueTrackerKind,
  type BotIssue,
  type ServerProvider,
  type ModelSelection,
  type ThreadIssueKey,
  type IssueLinkedThreadsResult,
  type BotInsight,
  type BotProject,
  type BotProjectItem,
  type BoardViewSpec,
  type BoardField,
  type BoardMatches,
  type BoardZoom,
  type BotWatchStatus,
  type BotWatchConfig,
  type ProjectBoard,
} from "@t3tools/contracts";
import {
  boardFields,
  boardGroups,
  boardValues,
  projectViewItems,
} from "@t3tools/shared/boardViews";
import * as DateTime from "effect/DateTime";

export function boardIssueKey(issue: BotIssue): ThreadIssueKey {
  return {
    tracker: IssueTrackerKind.make("github"),
    host: "github.com",
    scope: issue.repository,
    key: String(issue.number),
  };
}

export function issueThreadLabels(threads: IssueLinkedThreadsResult["threads"]) {
  const totals = new Map<string, number>();
  for (const { title } of threads) totals.set(title, (totals.get(title) ?? 0) + 1);
  const remaining = new Map(totals);
  return threads.map((thread) => {
    const count = totals.get(thread.title) ?? 1;
    if (count === 1) return thread;
    const number = remaining.get(thread.title) ?? 1;
    remaining.set(thread.title, number - 1);
    return { ...thread, title: `${thread.title} · ${number}/${count}` };
  });
}

export function boardThreadModel(
  providers: readonly ServerProvider[] | null,
  preferred: ModelSelection | null | undefined,
) {
  const available = (providers ?? []).filter(
    (p) =>
      p.enabled &&
      p.installed &&
      p.availability !== "unavailable" &&
      p.auth.status !== "unauthenticated" &&
      (p.status === "ready" || p.status === "warning"),
  );
  if (
    preferred &&
    available.some(
      (p) =>
        p.instanceId === preferred.instanceId &&
        !p.models.find((m) => m.slug === preferred.model)?.isLegacy,
    )
  )
    return preferred;
  for (const provider of available) {
    const model =
      provider.models.find((m) => !m.isLegacy && m.isDefault) ??
      provider.models.find((m) => !m.isLegacy);
    if (model) return { instanceId: provider.instanceId, model: model.slug };
  }
  return null;
}

export type BoardFinding = {
  botId: string;
  watchId: string;
  config: BotWatchConfig;
  alert: BotInsight;
};

export function boardFindings(board: ProjectBoard, watches: readonly BotWatchStatus[]) {
  const byIssue = new Map<string, BoardFinding[]>();
  for (const { botId, watchId, boardId, details } of watches) {
    if (board.id !== boardId || !board.botIds.includes(botId) || !details) continue;
    for (const alert of details.alerts) {
      const issue = alert.evidence.find((e) => e.kind === "issue");
      if (!issue) continue;
      const url = botIssueUrl(issue);
      const entries = byIssue.get(url) ?? [];
      entries.push({ botId, watchId, config: details.config, alert });
      byIssue.set(url, entries);
    }
  }
  return byIssue;
}

export type BoardFilter = "all" | "open" | "attention";

function filterBoardItems(
  items: readonly BotProjectItem[],
  findings: ReturnType<typeof boardFindings>,
  search: string,
  filter: BoardFilter,
  epic?: string,
) {
  const result: BotProjectItem[] = [];
  const terms = search.trim().normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  for (const item of items) {
    const { issue, status } = item;
    if (epic && item.preview?.epic !== epic) continue;
    if (filter === "open" && issue?.closed) continue;
    if (
      filter === "attention" &&
      (!issue || !findings.get(botIssueUrl(issue))?.some((f) => !f.alert.done))
    )
      continue;
    if (terms.length) {
      const text = [
        item.title,
        item.candidate,
        item.preview?.assignees.map((login) => "@" + login).join(" "),
        item.preview?.summary,
        item.preview?.nextTask,
        item.preview?.epic,
        ...Object.values(item.preview?.values ?? {}).flat(),
        status,
        item.start,
        item.target,
        issue && `${issue.repository}#${issue.number}`,
      ]
        .join(" ")
        .normalize("NFKC")
        .toLowerCase();
      if (!terms.every((term) => text.includes(term))) continue;
    }
    result.push(item);
  }
  return result;
}

export function boardViewItems(
  project: BotProject,
  view: BoardViewSpec,
  matches: BoardMatches | null,
  findings: ReturnType<typeof boardFindings>,
  search = "",
  filter: BoardFilter = "all",
  epic?: string,
) {
  const items = projectViewItems(project, view, matches);
  if (!search.trim() && filter === "all" && !epic) return items;
  return filterBoardItems(items, findings, search, filter, epic);
}

export function boardDateFields(view: BoardViewSpec, fields: readonly BoardField[]) {
  const dates = fields.filter((f) => f.dataType === "DATE" || f.dataType === "ITERATION");
  const pick = (
    name: string | null | undefined,
    standard: string,
    defaultField: BoardField | undefined,
  ) =>
    name === undefined
      ? (dates.find((d) => d.name === standard) ?? defaultField)
      : dates.find((d) => d.name === name);
  const start = pick(view.startField, "Start", dates.length > 1 ? dates[0] : undefined);
  const end = pick(
    view.endField,
    "Target",
    dates.find((d) => d !== start),
  );
  return { dates, start, end };
}

export function boardDate(item: BotProjectItem, field: BoardField | undefined, end: boolean) {
  if (!field) return null;
  const value = boardValues(item, field.name)[0];
  if (!value) return null;
  if (field.dataType !== "ITERATION") return boardDay(value);
  const iteration = field.iterations?.find((it) => it.title === value);
  const day = boardDay(iteration?.startDate ?? null);
  return iteration && day !== null ? day + (end ? iteration.duration - 1 : 0) : null;
}

const DAY_MS = 86_400_000;

// Project dates are calendar days. Never offset a midnight timestamp by the device's time zone.
export function boardDay(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && DateTime.formatIsoDate(DateTime.makeUnsafe(ms)) === value
    ? ms / DAY_MS
    : null;
}

export function boardCalendarDate(day: number) {
  return DateTime.toDateUtc(DateTime.makeUnsafe(day * DAY_MS));
}

export function boardSchedule(items: readonly BotProjectItem[]) {
  return items
    .map((item) => {
      const start = boardDay(item.start);
      const target = boardDay(item.target);
      const reversed = start !== null && target !== null && target < start;
      return {
        item,
        from: reversed ? target : (start ?? target),
        to: target ?? start,
        reversed,
      };
    })
    .sort(
      (a, b) =>
        (a.from ?? Infinity) - (b.from ?? Infinity) || (a.to ?? Infinity) - (b.to ?? Infinity),
    );
}

export function boardTimeWindow(
  rows: readonly { from: number | null; to: number | null }[],
  today: number,
  zoom: typeof BoardZoom.Type,
  anchor?: number,
) {
  const monday = (day: number) => day - ((((day + 3) % 7) + 7) % 7);
  const scheduled = rows.filter((r) => r.from !== null && r.to !== null);
  const first = scheduled.length ? Math.min(...scheduled.map((r) => r.from!)) : today;
  const last = scheduled.length ? Math.max(...scheduled.map((r) => r.to!)) : today;
  const focus = anchor ?? Math.max(first, Math.min(today, last));
  const [period, span] = zoom === "year" ? [365, 730] : zoom === "quarter" ? [91, 365] : [30, 180];
  const fit = zoom === "all";
  const monthly = zoom === "year" || (fit && last - first > 77);
  const step = zoom === "month" ? 1 : 7;
  const start = fit
    ? monday(first)
    : monday(Math.max(focus - span, Math.min(focus - period, first - 14)));
  const end = fit
    ? Math.max(start + 14, monday(last) + 7)
    : monday(Math.min(focus + span, Math.max(focus + period, last + 14))) + 7;
  const month = (day: number) => {
    const date = boardCalendarDate(day);
    return date.getUTCFullYear() * 12 + date.getUTCMonth();
  };
  const monthStart = (n: number) => {
    const date = boardCalendarDate(0);
    date.setUTCFullYear(Math.floor(n / 12), n % 12, 1);
    return date.getTime() / DAY_MS;
  };
  const firstMonth = month(fit && monthly ? first : start);
  const count = month(fit && monthly ? last : end - 1) - firstMonth + 1;
  const stride = fit ? Math.ceil(count / 18) : 1;
  const months = Array.from({ length: Math.ceil(count / stride) }, (_, i) =>
    monthStart(firstMonth + i * stride),
  );
  const ticks = monthly
    ? months
    : Array.from({ length: Math.ceil((end - start) / step) }, (_, i) => start + i * step);
  return {
    start: fit && monthly ? monthStart(firstMonth) : start,
    end: fit && monthly ? monthStart(firstMonth + count) : end,
    focus,
    months,
    ticks,
    monthly,
    step,
  };
}

export function boardCommentExcerpt(body: string) {
  return body
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/!?\[([^\]\n]+)\]\([^)\n]*\)/g, "$1")
    .replace(/(\*\*|__|~~|`)/g, "")
    .trim();
}

export function boardList(
  project: BotProject | null | undefined,
  board: ProjectBoard,
  watches: readonly BotWatchStatus[] | null | undefined,
  search: string,
  attention: boolean,
  limit: number,
  timeline = false,
  view?: BoardViewSpec,
  matches: BoardMatches | null = null,
) {
  const findings = boardFindings(board, watches ?? []);
  const items =
    project && view
      ? boardViewItems(project, view, matches, findings, search, attention ? "attention" : "all")
      : project
        ? filterBoardItems(project.items, findings, search, attention ? "attention" : "all")
        : [];
  const groupBy = view
    ? view.layout === "board"
      ? (view.columns ?? "Status")
      : view.groupBy
    : timeline
      ? null
      : "Status";
  const fields = project ? boardFields(project) : [];
  const calendar = timeline && view ? boardDateFields(view, fields) : null;
  const extra = new Set(view?.fields);
  if (calendar?.start) extra.add(calendar.start.name);
  if (calendar?.end) extra.add(calendar.end.name);
  for (const name of [
    "Title",
    "Status",
    "Start",
    "Target",
    "Assignees",
    "担当候補",
    "Epic",
    "Repository",
    groupBy,
  ]) {
    if (name) extra.delete(name);
  }
  const ordered =
    !view && timeline
      ? boardSchedule(items).map(({ item, from }) => ({
          item,
          group: from === null ? null : boardCalendarDate(from).toISOString().slice(0, 10),
        }))
      : boardGroups(items, fields, groupBy).flatMap((group) =>
          group.items.map((item) => ({ item, group: group.name })),
        );
  return {
    groupBy,
    total: items.length,
    more: ordered.length > limit,
    rows: ordered.slice(0, limit).map(({ item, group }, index) => {
      const entries = item.issue ? (findings.get(botIssueUrl(item.issue)) ?? []) : [];
      return {
        item,
        entries,
        group,
        fields: Array.from(extra).flatMap((name) => {
          const values = boardValues(item, name);
          return values.length ? [{ name, value: values.join(", ") }] : [];
        }),
        assignees: item.preview?.assignees.map((a) => "@" + a).join(", "),
        progress: item.preview?.total ? item.preview.completed + "/" + item.preview.total : null,
        heading: (!view || !!groupBy) && (index === 0 || ordered[index - 1]?.group !== group),
        needsAttention: entries.some(({ alert }) => !alert.done),
      };
    }),
  };
}

export function resolveBoardFinding({ botId, watchId, alert }: BoardFinding) {
  return {
    type: "resolve" as const,
    botId,
    watchId,
    topic: alert.topic,
    version: alert.version,
    done: !alert.done,
  };
}
