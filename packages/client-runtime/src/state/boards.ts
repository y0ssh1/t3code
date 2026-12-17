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
  type BotWatchStatus,
  type BotWatchConfig,
  type ProjectBoard,
} from "@t3tools/contracts";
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
export type BoardColumn = { status: string | null; color: string; items: BotProjectItem[] };

export function boardColumns(
  project: BotProject,
  findings: ReturnType<typeof boardFindings>,
  search: string,
  filter: BoardFilter,
  epic?: string,
) {
  const columns = new Map<string | null, BoardColumn>();
  for (const { name, color } of project.statuses ?? [])
    columns.set(name, { status: name, color, items: [] });
  const terms = search.trim().normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  for (const item of project.items) {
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
    const column = columns.get(status) ?? { status, color: "GRAY", items: [] };
    column.items.push(item);
    columns.set(status, column);
  }
  return [...columns.values()];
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

export type BoardTimeScale = "days" | "weeks" | "all";
export function boardTimeWindow(
  rows: ReturnType<typeof boardSchedule>,
  today: number,
  scale: BoardTimeScale,
  offset: number,
) {
  const monday = (day: number) => day - ((((day + 3) % 7) + 7) % 7);
  const scheduled = rows.filter((r) => r.from !== null && r.to !== null);
  const first = scheduled[0]?.from ?? today;
  const last = Math.max(first, ...scheduled.map((r) => r.to ?? first));
  const focus = Math.max(first, Math.min(today, last));
  const anchor = focus + offset;
  let start = monday(anchor) - 14;
  let step = 7;
  let count = 8;
  if (scale === "days") {
    start = anchor - 5;
    step = 1;
    count = 14;
  } else if (scale === "all") {
    if (last - first > 77) {
      const month = (day: number) => {
        const d = boardCalendarDate(day);
        return d.getUTCFullYear() * 12 + d.getUTCMonth();
      };
      const startMonth = month(first);
      const months = month(last) - startMonth + 1;
      const stride = Math.ceil(months / 18);
      const monthStart = (n: number) => Date.UTC(Math.floor(n / 12), n % 12, 1) / DAY_MS;
      return {
        start: monthStart(startMonth),
        end: monthStart(startMonth + months),
        focus,
        ticks: Array.from({ length: Math.ceil(months / stride) }, (_, i) =>
          monthStart(startMonth + i * stride),
        ),
      };
    }
    start = monday(first);
    count = Math.max(2, Math.ceil((last - start + 1) / step));
  }
  const end = start + count * step;
  return { start, end, focus, ticks: Array.from({ length: count }, (_, i) => start + i * step) };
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
) {
  const findings = boardFindings(board, watches ?? []);
  const items = project
    ? boardColumns(project, findings, search, attention ? "attention" : "all").flatMap(
        (c) => c.items,
      )
    : [];
  const ordered = timeline
    ? boardSchedule(items).map(({ item, from }) => ({
        item,
        group: from === null ? null : boardCalendarDate(from).toISOString().slice(0, 10),
      }))
    : items.map((item) => ({ item, group: item.status }));
  return {
    more: ordered.length > limit,
    rows: ordered.slice(0, limit).map(({ item, group }, index) => {
      const entries = item.issue ? (findings.get(botIssueUrl(item.issue)) ?? []) : [];
      return {
        item,
        entries,
        group,
        assignees: item.preview?.assignees.map((a) => "@" + a).join(", "),
        progress: item.preview?.total ? item.preview.completed + "/" + item.preview.total : null,
        heading: index === 0 || ordered[index - 1]?.group !== group,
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
