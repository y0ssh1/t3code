import { BotError, BotIssue, type BotProject, type BotProjectItem } from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";

const projectQuery = (owner: "organization" | "user") => `
  query PersonalProject($login: String!, $number: Int!, $after: String) {
    owner: ${owner}(login: $login) {
      projectV2(number: $number) {
        title
        items(first: 50, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id isArchived updatedAt
            start: fieldValueByName(name: "Start") { ... on ProjectV2ItemFieldDateValue { date } }
            target: fieldValueByName(name: "Target") { ... on ProjectV2ItemFieldDateValue { date } }
            status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
            candidate: fieldValueByName(name: "担当候補") { ... on ProjectV2ItemFieldTextValue { text } }
            content {
              __typename
              ... on DraftIssue { title updatedAt }
              ... on Issue {
                title number closed updatedAt repository { nameWithOwner }
                parent { number repository { nameWithOwner } }
              }
            }
          }
        }
      }
    }
  }
`;

const dateField = Schema.NullOr(Schema.Struct({ date: Schema.NullishOr(Schema.String) }));
const repository = Schema.Struct({ nameWithOwner: BotIssue.fields.repository });
const issueRef = { number: BotIssue.fields.number, repository };
const Page = Schema.Struct({
  title: Schema.String,
  items: Schema.Struct({
    pageInfo: Schema.Struct({
      hasNextPage: Schema.Boolean,
      endCursor: Schema.NullOr(Schema.String),
    }),
    nodes: Schema.Array(
      Schema.NullOr(
        Schema.Struct({
          id: Schema.String,
          isArchived: Schema.Boolean,
          updatedAt: Schema.String,
          start: dateField,
          target: dateField,
          status: Schema.NullOr(Schema.Struct({ name: Schema.NullishOr(Schema.String) })),
          candidate: Schema.NullOr(Schema.Struct({ text: Schema.NullishOr(Schema.String) })),
          content: Schema.NullOr(
            Schema.Union([
              Schema.Struct({
                __typename: Schema.Literal("Issue"),
                ...issueRef,
                title: Schema.String,
                closed: Schema.Boolean,
                updatedAt: Schema.String,
                parent: Schema.NullOr(Schema.Struct(issueRef)),
              }),
              Schema.Struct({
                __typename: Schema.Literal("DraftIssue"),
                title: Schema.String,
                updatedAt: Schema.String,
              }),
              Schema.Struct({ __typename: Schema.Literal("PullRequest") }),
            ]),
          ),
        }),
      ),
    ),
  }),
});
const encodeRequest = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      query: Schema.String,
      variables: Schema.Struct({
        login: Schema.String,
        number: Schema.Number,
        after: Schema.NullOr(Schema.String),
      }),
    }),
  ),
);
const decodePage = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Struct({ owner: Schema.Struct({ projectV2: Page }) }),
      errors: Schema.optionalKey(Schema.Tuple([])),
    }),
  ),
);

export class GitHubProjects extends Context.Service<
  GitHubProjects,
  {
    readonly read: (url: string, scheduled?: boolean) => Effect.Effect<BotProject, BotError>;
  }
>()("t3/bots/GitHubProjects") {}

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const load = Effect.fn("GitHubProjects.load")(function* (url: string) {
    const [, kind, login, , number] = new URL(url).pathname.split("/");
    const query = projectQuery(kind === "orgs" ? "organization" : "user");
    const items = new Map<string, BotProjectItem>();
    let after: string | null = null;
    let title = "";
    // Bound a manual refresh even if the project contains thousands of archived items.
    for (let page = 0; page < 10; page++) {
      const stdin = yield* encodeRequest({
        query,
        variables: { login: login!, number: Number(number), after },
      }).pipe(Effect.mapError(BotError.wrap("configuration")));
      const response = yield* runner
        .run({
          command: "gh",
          args: ["api", "graphql", "--hostname", "github.com", "--input", "-"],
          stdin,
          maxOutputBytes: 2 * 1024 * 1024,
          timeout: "15 seconds",
        })
        .pipe(Effect.mapError(BotError.wrap("access")));
      if (response.code !== 0) return yield* new BotError({ reason: "access" });
      const {
        data: {
          owner: { projectV2 },
        },
      } = yield* decodePage(response.stdout).pipe(Effect.mapError(BotError.wrap("access")));
      title = projectV2.title;
      for (const row of projectV2.items.nodes) {
        const content = row?.content;
        if (!row || row.isArchived || !content || content.__typename === "PullRequest") continue;
        const issue =
          content.__typename === "Issue"
            ? {
                number: content.number,
                repository: content.repository.nameWithOwner,
                closed: content.closed,
                parent:
                  content.parent?.repository.nameWithOwner === content.repository.nameWithOwner
                    ? content.parent.number
                    : null,
              }
            : null;
        items.set(row.id, {
          id: row.id,
          title: content.title.slice(0, 512),
          issue,
          updatedAt: content.updatedAt > row.updatedAt ? content.updatedAt : row.updatedAt,
          start: row.start?.date ?? null,
          target: row.target?.date ?? null,
          status: row.status?.name ?? null,
          candidate: row.candidate?.text?.slice(0, 240) ?? null,
        });
      }
      const next: typeof Page.Type.items.pageInfo = projectV2.items.pageInfo;
      if (!next.hasNextPage) return { title, items: [...items.values()], truncated: false };
      if (!next.endCursor || next.endCursor === after)
        return yield* new BotError({ reason: "access" });
      after = next.endCursor;
    }
    return { title, items: [...items.values()], truncated: true };
  });

  // Tasks for different issues on the same schedule share one project read.
  const scheduledReads = yield* Cache.make({
    capacity: 16,
    timeToLive: "45 seconds",
    lookup: load,
  });
  return GitHubProjects.of({
    read: Effect.fn("GitHubProjects.read")((url, scheduled) =>
      scheduled ? Cache.get(scheduledReads, url) : load(url),
    ),
  });
});

export const layer = Layer.effect(GitHubProjects, make);
