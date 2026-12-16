import {
  BotError,
  BotInsight,
  botIssueUrl,
  canonicalJsonDigest,
  isBotThread,
  type BotComparisonConfig,
  type BotProjectExcerpts,
  type BotWatchCommand,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Profile } from "./BotStore.ts";
import type { GitHubProjects } from "./GitHubProjects.ts";
import * as MailChecks from "./MailChecks.ts";
import { planReview, type Observation } from "./ProjectReview.ts";
import { budget, type Watch } from "./WatchState.ts";

type Gmail = Effect.Success<NonNullable<ProviderInstance["gmailWatch"]>>;
type Reviewer = NonNullable<ProviderInstance["reviewBot"]>;
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const valid = Schema.is(BotInsight);
const iso = (time: number) => DateTime.formatIso(DateTime.makeUnsafe(time));

export type Feed = { sources: BotProjectExcerpts; digest: string; received: number };
export function receive(
  config: BotComparisonConfig,
  input: Extract<BotWatchCommand, { type: "threads" }>,
  now: number,
  previous: Feed | undefined,
): Feed | undefined {
  if (!input.sources)
    return previous?.digest === input.digest ? { ...previous, received: now } : undefined;
  const sources = input.sources;
  if (
    sources.length !== config.projects.length ||
    sources.some(({ environmentId, projectId, threads }, i) => {
      const expected = config.projects[i];
      return (
        expected?.environmentId !== environmentId ||
        expected.projectId !== projectId ||
        threads.some((thread) => isBotThread(thread.threadId))
      );
    }) ||
    canonicalJsonDigest(sources) !== input.digest
  )
    return;
  return { sources, digest: input.digest, received: now };
}

const mailForProject = Effect.fn("ProjectChecks.mailForProject")(function* (
  gmail: Gmail,
  watch: Watch,
) {
  const sources = yield* Effect.forEach(
    watch.mail,
    (box) =>
      Effect.gen(function* () {
        const reader = gmail.mailbox(box.address);
        if (!reader || reader.identity !== box.identity) {
          yield* gmail.invalidate;
          return yield* new BotError({ reason: "gmail" });
        }
        const observations: Observation[] = [];
        const threads = new Set<string>();
        let cursor: string | undefined;
        for (let n = 0; n < 2; n++) {
          const page = yield* MailChecks.search(
            reader,
            "newer_than:14d -in:spam -in:trash -in:drafts -category:promotions -category:social",
            cursor,
          );
          for (const message of page.emails) {
            const thread = message.thread_id ?? message.id;
            const time = MailChecks.timestamp(message.email_ts);
            if (
              !time ||
              threads.has(thread) ||
              MailChecks.ignore(message.labels.filter((label) => label !== "SENT")) ||
              MailChecks.sensitive(message.subject + " " + message.snippet)
            )
              continue;
            threads.add(thread);
            observations.push({
              source: {
                kind: "gmail",
                address: box.address,
                messageId: message.id,
                subject: message.subject.slice(0, 200),
                at: iso(time),
              },
              text: message.snippet.slice(0, 480),
              links: [],
            });
          }
          if (!page.next_page_token) break;
          cursor = page.next_page_token;
        }
        return observations;
      }),
    { concurrency: 2 },
  );
  return sources.flat();
});

type Batch = ReturnType<typeof planReview>["batch"];
const compare = Effect.fn("ProjectChecks.compare")(function* (input: {
  batch: Batch;
  config: BotComparisonConfig;
  profile: Profile;
  now: number;
  reviewer: Reviewer;
  onUsage: (tokens: number) => void;
}) {
  const { batch, config, profile, now, reviewer, onUsage } = input;
  const text = yield* encode({
    task: "Compare the open GitHub issues with the dated observations for each. Find concrete status, date or ownership discrepancies, decisions missing from the board and review dates at risk. A candidate is not an assignee. Target is a review date. Ask a specific update question with short supporting facts and dates. Avoid generic reminders, guesses, and treating plans as completed. A previous finding marked handled needs a genuinely new decision to be raised again. Do not restate it in different words. Keep unresolved findings only while the current evidence supports them. For each alert return its zero-based index and evidence numbers from that issue only. Cite both sources when comparing them. If no observation is provided, flag only actionable review timing and use an empty evidence list. Never invent sources, include URLs or perform work. No alerts if unsure.",
    language: config.locale,
    asOf: iso(now),
    purpose: profile.purpose,
    notes: profile.memory,
    issues: batch.map((row, index) => ({
      index,
      ...row.facts,
      reviewWindow: row.date,
      previous: row.previous,
      observations: row.evidence.map(({ source, text }, evidence) => ({
        evidence,
        kind: source.kind,
        title: source.kind === "gmail" ? source.subject : source.title,
        at: source.at,
        excerpt: text,
      })),
    })),
  }).pipe(Effect.mapError(BotError.wrap("analysis")));
  const results = yield* reviewer.assess({
    modelSelection: config.modelSelection,
    prompt: text,
    onUsage,
  });
  const updates: BotInsight[] = [];
  const cleared = new Set(batch.map((row) => row.topic));
  for (const r of results) {
    const row = batch[r.index];
    if (!row || updates.some((a) => a.topic === row.topic)) continue;
    // An invalid citation should never dismiss an earlier, properly sourced finding.
    cleared.delete(row.topic);
    const entries = [...new Set(r.evidence)].map((i) => row.evidence[i]?.source);
    if (entries.some((e) => !e) || (!entries.length && (row.evidence.length || !row.date)))
      continue;
    const item = {
      topic: row.topic,
      version: row.basis,
      at: iso(now),
      title: r.title.trim(),
      action: r.action.trim(),
      done: false,
      evidence: [
        {
          kind: "issue",
          repository: row.facts.repository,
          number: row.facts.number,
          title: row.item.title,
          at: row.item.updatedAt,
        },
        ...entries,
      ],
    };
    if (valid(item)) updates.push(item);
  }
  return { updates, cleared };
});

export const scan = Effect.fn("ProjectChecks.scan")(function* (input: {
  watch: Watch;
  config: BotComparisonConfig;
  profile: Profile;
  feed: Feed;
  now: number;
  manual: boolean;
  github: GitHubProjects["Service"];
  gmail: Gmail;
  reviewer: Reviewer;
  save: (
    next: Watch,
    reserve: boolean,
    updates: readonly BotInsight[],
    retired: ReadonlySet<string>,
  ) => Effect.Effect<void, BotError>;
}) {
  const { watch, config, profile, feed, now, manual, github, gmail, reviewer, save } = input;
  const board = yield* github.read(config.githubProject, true);
  const mail = yield* mailForProject(gmail, watch);
  const plan = planReview(board, config, watch, profile, feed.sources, mail, now, manual);
  const open = new Set(
    board.items.flatMap(({ issue }) => (issue && !issue.closed ? [botIssueUrl(issue)] : [])),
  );
  const retired = new Set(
    watch.alerts.flatMap((a) => {
      const ref = a.evidence[0];
      return !board.truncated && ref.kind === "issue" && !open.has(botIssueUrl(ref))
        ? [a.topic]
        : [];
    }),
  );
  const { allowed, reviews, last } = budget(watch, now);
  const next = { ...watch, checked: now, ...plan.results(false) };
  if (!plan.batch.length || (!manual && (!allowed || now - last < 5 * 60000))) {
    yield* save(next, false, [], retired);
    return;
  }
  let tokens = 0;
  const charged = () => [...reviews, { at: now, manual, tokens }];
  yield* save({ ...next, reviews: charged() }, true, [], retired);
  const { updates, cleared } = yield* compare({
    batch: plan.batch,
    config,
    profile,
    now,
    reviewer,
    onUsage: (n) => {
      tokens += n;
    },
  });
  // A previously flagged issue can now agree with the evidence even though it is still open.
  for (const topic of cleared) retired.add(topic);
  yield* save({ ...next, reviews: charged(), ...plan.results(true) }, false, updates, retired);
});
