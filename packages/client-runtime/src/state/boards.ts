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
) {
  const columns = new Map<string | null, BoardColumn>();
  for (const { name, color } of project.statuses ?? [])
    columns.set(name, { status: name, color, items: [] });
  const terms = search.trim().normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  for (const item of project.items) {
    const { issue, status } = item;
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

export function boardList(
  project: BotProject | null | undefined,
  board: ProjectBoard,
  watches: readonly BotWatchStatus[] | null | undefined,
  search: string,
  attention: boolean,
  limit: number,
) {
  const findings = boardFindings(board, watches ?? []);
  const items = project
    ? boardColumns(project, findings, search, attention ? "attention" : "all").flatMap(
        (c) => c.items,
      )
    : [];
  return {
    more: items.length > limit,
    rows: items.slice(0, limit).map((item, index) => {
      const entries = item.issue ? (findings.get(botIssueUrl(item.issue)) ?? []) : [];
      return {
        item,
        entries,
        heading: index === 0 || items[index - 1]?.status !== item.status,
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
