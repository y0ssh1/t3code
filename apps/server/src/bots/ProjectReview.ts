import {
  botIssueUrl,
  canonicalJsonDigest,
  type BotEvidence,
  type BotProjectItem,
  type BotProjectExcerpts,
  type BotComparisonConfig,
  type BotProject,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as FollowUps from "./FollowUps.ts";
import type { Profile } from "./BotStore.ts";
import type * as MailContext from "./MailContext.ts";
import { previousFinding, type Watch } from "./WatchState.ts";

type Source = Exclude<BotEvidence, { kind: "issue" }>;
export type Observation = {
  source: Source;
  text: string;
  links: readonly string[];
  mail?: ReturnType<typeof MailContext.headers>;
  linkedDocs?: readonly { title: string; excerpt: string }[];
};
const normalize = (text: string) => text.normalize("NFKC").toLowerCase();
const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
const common = new Set(
  (
    "確認 対応 開発 依頼 予定 状況 共有 完了 検討 相談 お願い について タスク 作業 変更 更新 設定 報告 連絡 必要 修正 問題 事項 準備 整理 こちら さん です ない ある する した ます いる " +
    "from with into that this the for and issue project review update status check task please request deadline follow fix add code"
  ).split(" "),
);
function searchable(entry: Observation) {
  const source = entry.source;
  const text = normalize(
    [
      source.kind === "gmail" ? source.subject : source.title,
      entry.text,
      ...(entry.linkedDocs?.map((doc) => `${doc.title} ${doc.excerpt}`) ?? []),
    ].join(" "),
  );
  return {
    entry,
    text,
    referencesIssue:
      entry.links.length > 0 || /#\d+|github\.com\/[^/\s]+\/[^/\s]+\/issues\/\d+/.test(text),
    links: entry.links.map(normalize),
  };
}

function keywords(title: string) {
  const keys = new Set<string>();
  for (const { segment, isWordLike } of segmenter.segment(normalize(title))) {
    if (!isWordLike || common.has(segment) || /^\d+$/.test(segment)) continue;
    if (segment.length < (/[a-z]/.test(segment) ? 3 : 2)) continue;
    keys.add(segment);
  }
  return [...keys].slice(0, 12);
}

function rank(
  item: BotProjectItem,
  uniqueNumber: boolean,
  observations: readonly ReturnType<typeof searchable>[],
) {
  const issue = item.issue!;
  const url = normalize(botIssueUrl(issue));
  const key = normalize(`${issue.repository}#${issue.number}`);
  const title = normalize(item.title.trim());
  const terms = keywords(title);
  const short = new RegExp(`(^|[\\s(（、・:])#${issue.number}(?!\\d)`, "u");
  return observations
    .flatMap(({ entry, text, links, referencesIssue }) => {
      let score = 0;
      if (
        links.includes(url) ||
        [url, key].some((prefix) => {
          const i = text.indexOf(prefix);
          return i >= 0 && !/\d/.test(text[i + prefix.length] ?? "");
        })
      )
        score = 100;
      else if (uniqueNumber && short.test(text)) score = 60;
      else if (title.length >= 4 && text.includes(title)) score = 50;
      else {
        // Shared words like "launch" must not move a promise from one issue to another.
        if (referencesIssue) return [];
        let matches = 0;
        for (const term of terms) {
          if (!text.includes(term)) continue;
          matches++;
          score += Math.min(term.length, 8);
        }
        if (matches < 2 && score < 4) return [];
      }
      return [{ entry, score }];
    })
    .sort((a, b) => b.score - a.score || b.entry.source.at.localeCompare(a.entry.source.at));
}

function observations(sources: readonly BotProjectExcerpts[number][]): Observation[] {
  return sources.flatMap(({ environmentId, projectId, threads }) =>
    threads.map(({ text, issues, ...ref }) => ({
      source: { kind: "thread" as const, environmentId, projectId, ...ref },
      links: issues,
      text,
    })),
  );
}
const day = 86400000;
const localDate = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
function timing(item: BotProjectItem, now: number) {
  if (!item.target) return null;
  const today = localDate.format(now);
  if (item.target < today) return "past";
  if (item.target === today) return "today";
  if (item.target <= localDate.format(now + day)) return "tomorrow";
  if (item.target <= localDate.format(now + 7 * day)) return "this week";
  return null;
}

export function planReview(
  board: BotProject,
  config: BotComparisonConfig,
  watch: Watch,
  profile: Profile,
  threads: readonly BotProjectExcerpts[number][],
  mail: readonly Observation[],
  now: number,
  manual: boolean,
) {
  const slack: Observation[] =
    config.includeSlack && !profile.slackPaused
      ? (profile.slackState?.alerts ?? [])
          .filter((alert) => !alert.done)
          .slice(0, 40)
          .map((alert) => ({
            source: {
              kind: "slack",
              url: alert.url,
              title: alert.title,
              at: DateTime.formatIso(DateTime.makeUnsafe(Number(alert.timestamp) * 1000)),
            },
            text: alert.action,
            links: [],
          }))
      : [];
  const recent = [...observations(threads), ...mail, ...slack].map(searchable);
  const previous = new Map(watch.compared?.map((r) => [r.topic, r]));
  const open = board.items.filter((item) => item.issue && !item.issue.closed);
  const numbers = new Map<number, number>();
  for (const { issue } of open) numbers.set(issue!.number, (numbers.get(issue!.number) ?? 0) + 1);
  const notes = canonicalJsonDigest([profile.purpose, profile.memory]);
  const rows = open
    .flatMap((item) => {
      const issue = item.issue!;
      const ranked = rank(item, numbers.get(issue.number) === 1, recent);
      const date = timing(item, now);
      if (!ranked.length && !date) return [];
      const conversations = ranked.filter((r) => r.entry.source.kind !== "gmail").slice(0, 2);
      const accounts = config.accounts.filter((address) =>
        ranked.some(
          ({ entry: { source } }) => source.kind === "gmail" && source.address === address,
        ),
      );
      const groups: readonly (string | null)[] = accounts.length ? accounts : [null];
      return groups.map((address) => {
        const evidence = [
          ...conversations,
          ...ranked
            .filter(
              ({ entry: { source } }) => source.kind === "gmail" && source.address === address,
            )
            .slice(0, 2),
        ].map((r) => r.entry);
        const topic = canonicalJsonDigest([watch.watchId, botIssueUrl(issue), address]);
        const facts = {
          repository: issue.repository,
          number: issue.number,
          parent: issue.parent,
          title: item.title,
          status: item.status,
          start: item.start,
          target: item.target,
          candidate: item.candidate,
        };
        const excerpts = evidence.map(({ source, text, linkedDocs }) =>
          linkedDocs ? [source, text, linkedDocs] : [source, text],
        );
        const basis = canonicalJsonDigest([notes, facts, date, excerpts]);
        const revision = canonicalJsonDigest([notes, facts, excerpts]);
        const seen = previous.get(topic);
        const recheck = seen?.recheck;
        // A calendar rollover alone shouldn't wake a check planned for later that day.
        const changed = recheck ? seen.revision !== revision : seen?.basis !== basis;
        if (recheck && !changed && seen.basis !== basis) previous.set(topic, { ...seen, basis });
        const due = !!recheck && recheck.at <= now;
        return {
          recheck,
          changed,
          revision,
          due,
          item,
          facts,
          basis,
          topic,
          previous: previousFinding(watch, topic),
          address,
          evidence,
          date,
          score: (ranked[0]?.score ?? 0) + (date ? 8 : 0) + (due ? 200 : 0),
        };
      });
    })
    .sort((a, b) => b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt));
  const remaining = rows.filter((row) => row.changed || row.due);
  const queue = manual && !remaining.length ? rows.filter((row) => !row.recheck) : remaining;
  const batch = queue.filter((row) => row.address === queue[0]?.address).slice(0, 8);
  const allowed = new Set(rows.map((row) => row.topic));
  const slots = config.limit
    ? FollowUps.limit -
      FollowUps.pending(watch.compared ?? []).length +
      batch.filter((row) => row.recheck).length
    : 0;
  const results = (scheduled?: ReadonlyMap<string, FollowUps.FollowUp>) => {
    if (scheduled) {
      for (const { topic, basis, revision } of batch) {
        const recheck = scheduled.get(topic);
        previous.set(topic, { topic, basis, ...(recheck ? { recheck, revision } : {}) });
      }
    }
    return {
      compared: [...previous.values()].filter((r) => allowed.has(r.topic)),
      pendingComparisons: Math.max(0, remaining.length - (scheduled ? batch.length : 0)),
    };
  };
  return { batch, slots, results };
}
