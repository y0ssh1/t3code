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
import * as FollowUps from "./FollowUps.ts";
import * as MailChecks from "./MailChecks.ts";
import * as LinkedDocs from "./LinkedDocs.ts";
import * as MailContext from "./MailContext.ts";
import { planReview, type Observation } from "./ProjectReview.ts";
import { budget, type Watch } from "./WatchState.ts";

type Gmail = Effect.Success<NonNullable<ProviderInstance["gmailWatch"]>>;
type Reviewer = NonNullable<ProviderInstance["reviewBot"]>;
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const valid = Schema.is(BotInsight);
const iso = (time: number) => DateTime.formatIso(DateTime.makeUnsafe(time));

export type Feed = {
  sources: readonly BotProjectExcerpts[number][];
  digest: string;
  received: number;
};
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
  profile: Profile,
  driveErrors: Set<string>,
  cache: LinkedDocs.Cache,
  now: number,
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
        const selection = LinkedDocs.selected(profile, watch, box.address);
        const candidates: { index: number; priority: number }[] = [];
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
            if (selection) {
              const priority = LinkedDocs.candidate(
                selection.mode,
                message.from_,
                message.subject,
                message.snippet,
              );
              if (priority) candidates.push({ index: observations.length, priority });
            }
            observations.push({
              source: {
                kind: "gmail",
                address: box.address,
                messageId: message.id,
                subject: message.subject.slice(0, 200),
                at: iso(time),
              },
              mail: MailContext.headers(
                MailContext.searchHeaders(box.address, message),
                message.labels.includes("SENT"),
              ),
              text: message.snippet.slice(0, 480),
              links: [],
            });
          }
          if (!page.next_page_token) break;
          cursor = page.next_page_token;
        }
        if (selection && candidates.length) {
          const linked = yield* LinkedDocs.review(reader, selection, driveErrors, cache, now);
          yield* Effect.forEach(
            candidates.sort((a, b) => b.priority - a.priority).slice(0, 6),
            ({ index }) =>
              Effect.gen(function* () {
                const row = observations[index]!;
                if (row.source.kind !== "gmail") return;
                const documents = yield* linked(row.source.messageId);
                if (documents.length) {
                  row.source = { ...row.source, ...LinkedDocs.evidence(documents) };
                  row.linkedDocs = documents.map(({ title, excerpt }) => ({
                    title,
                    excerpt: excerpt.slice(0, documents.length === 1 ? 1100 : 600),
                  }));
                }
              }),
            { concurrency: 2, discard: true },
          );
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
  slots: number;
  config: BotComparisonConfig;
  profile: Profile;
  gmail: Gmail;
  now: number;
  reviewer: Reviewer;
  onUsage: (tokens: number) => void;
}) {
  const { batch, config, profile, now, reviewer, onUsage } = input;
  const recipient = batch[0]?.address;
  const text = yield* encode({
    task: "Compare each open GitHub issue with its dated observations. Target is a review date, not the due date of every intermediate step. Candidate is not an assignee. Choose LATER for a promised future update that fits before the review. Check at that milestone. It is normal for the issue to still be in progress. Do not ask for confirmation early. Choose NOW for a real conflict, a decision missing from the board, a review date at risk or a reported completion still marked in progress. Ask a specific question with facts and dates. Never treat a plan as completion. Omit resolved findings. A handled item needs a new decision to resurface. Use the zero-based index and evidence numbers from this issue only. Cite both sources when comparing. Without observations flag only actionable review timing and use empty evidence. No URLs, guesses or actions.",
    ...FollowUps.policy(now, input.slots > 0),
    language: config.locale,
    purpose: profile.purpose,
    notes: profile.memory,
    ...(recipient && {
      recipient,
      recipientName: input.gmail.mailbox(recipient)?.profileName,
      ownership: MailContext.ownership,
    }),
    issues: batch.map((row, index) => ({
      index,
      ...row.facts,
      reviewWindow: row.date,
      previous: row.previous,
      followUp: FollowUps.context(row.recheck),
      observations: row.evidence.map(({ source, text, linkedDocs, mail }, evidence) => ({
        evidence,
        kind: source.kind,
        ...mail,
        title: source.kind === "gmail" ? source.subject : source.title,
        at: FollowUps.localTime(source.at),
        excerpt: text,
        ...(linkedDocs ? { linkedDocs } : {}),
      })),
    })),
  }).pipe(Effect.mapError(BotError.wrap("analysis")));
  const results = yield* reviewer.assess({
    modelSelection: config.modelSelection,
    prompt: text,
    onUsage,
  });
  const updates: BotInsight[] = [];
  const scheduled = new Map<string, FollowUps.FollowUp>();
  const cleared = new Set(batch.map((row) => row.topic));
  for (const r of results) {
    const row = batch[r.index];
    if (!row || scheduled.has(row.topic) || updates.some((a) => a.topic === row.topic)) continue;
    // An invalid citation should never dismiss an earlier, properly sourced finding.
    cleared.delete(row.topic);
    const entries = [...new Set(r.evidence)].map((i) => row.evidence[i]?.source);
    if (entries.some((e) => !e) || (!entries.length && (row.evidence.length || !row.date)))
      continue;
    if (r.recheckAt != null) {
      if (scheduled.size >= input.slots) continue;
      const check = FollowUps.plan(
        r,
        {
          kind: "issue",
          repository: row.facts.repository,
          number: row.facts.number,
          ...(row.address ? { address: row.address } : {}),
        },
        now,
        row.changed ? undefined : row.recheck,
      );
      if (check) scheduled.set(row.topic, check);
      continue;
    }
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
  return { updates, cleared, scheduled };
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
  driveErrors: Set<string>;
  cache: LinkedDocs.Cache;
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
  const mail = yield* mailForProject(gmail, watch, profile, input.driveErrors, input.cache, now);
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
  const next = { ...watch, checked: now, ...plan.results() };
  if (!plan.batch.length || (!manual && (!allowed || now - last < 5 * 60000))) {
    yield* save(next, false, [], retired);
    return;
  }
  let tokens = 0;
  const charged = () => [...reviews, { at: now, manual, tokens }];
  yield* save({ ...next, reviews: charged() }, true, [], retired);
  const { updates, cleared, scheduled } = yield* compare({
    slots: plan.slots,
    batch: plan.batch,
    config,
    profile,
    gmail,
    now,
    reviewer,
    onUsage: (n) => {
      tokens += n;
    },
  });
  // A previously flagged issue can now agree with the evidence even though it is still open.
  for (const topic of cleared) retired.add(topic);
  yield* save({ ...next, reviews: charged(), ...plan.results(scheduled) }, false, updates, retired);
});
