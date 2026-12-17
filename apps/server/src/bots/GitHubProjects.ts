import {
  BotError,
  BotIssue,
  type BoardItemDetail,
  type BoardMatches,
  type BoardItemInput,
  type BoardStatusChange,
  type BotProject,
  type BotProjectItem,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Equal from "effect/Equal";
import * as RcMap from "effect/RcMap";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";
import { boardPreview } from "./BoardPreview.ts";
import * as Views from "./GitHubProjectViews.ts";

const projectQuery = (owner: "organization" | "user") => `
  query PersonalProject($login: String!, $number: Int!, $after: String, $first: Int!, $preview: Boolean!) {
    owner: ${owner}(login: $login) {
      projectV2(number: $number) {
        id title viewerCanUpdate
        field(name: "Status") {
          ... on ProjectV2SingleSelectField { id options { id name color } }
        }
        items(first: $first, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id isArchived updatedAt
            start: fieldValueByName(name: "Start") { ... on ProjectV2ItemFieldDateValue { date } }
            target: fieldValueByName(name: "Target") { ... on ProjectV2ItemFieldDateValue { date } }
            status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
            candidate: fieldValueByName(name: "担当候補") { ... on ProjectV2ItemFieldTextValue { text } }
            epic: fieldValueByName(name: "Epic") @include(if: $preview) { ... on ProjectV2ItemFieldSingleSelectValue { name } }
            fieldValues(first: 50) @include(if: $preview) {
              nodes {
                ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2FieldCommon { name } } }
                ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2FieldCommon { name } } }
                ... on ProjectV2ItemFieldNumberValue { number field { ... on ProjectV2FieldCommon { name } } }
                ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2FieldCommon { name } } }
                ... on ProjectV2ItemFieldMultiSelectValue { options { name } field { ... on ProjectV2FieldCommon { name } } }
                ... on ProjectV2ItemFieldIterationValue { title field { ... on ProjectV2FieldCommon { name } } }
                ... on ProjectV2ItemFieldPullRequestValue { pullRequests(first: 10) { nodes { number } } }
                ... on ProjectV2ItemFieldReviewerValue { reviewers(first: 10) { nodes { ... on User { login } ... on Team { slug } } } }
              }
            }
            content {
              __typename
              ... on DraftIssue {
                title updatedAt
                body @include(if: $preview)
                assignees(first: 10) @include(if: $preview) { nodes { login } }
              }
              ... on Issue {
                title number closed updatedAt repository { nameWithOwner }
                body @include(if: $preview)
                assignees(first: 10) @include(if: $preview) { nodes { login } }
                comments(first: 1) @include(if: $preview) { totalCount }
                createdAt @include(if: $preview)
                closedAt @include(if: $preview)
                labels(first: 20) @include(if: $preview) { nodes { name } }
                milestone @include(if: $preview) { title }
                subIssuesSummary @include(if: $preview) { completed total }
                parent { number title @include(if: $preview) repository { nameWithOwner } }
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
const StatusField = Schema.Struct({
  id: Schema.String,
  options: Schema.Array(
    Schema.Struct({ id: Schema.String, name: Schema.String, color: Schema.String }),
  ),
});
const previewFields = {
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
  assignees: Schema.optionalKey(
    Schema.Struct({
      nodes: Schema.Array(Schema.NullOr(Schema.Struct({ login: Schema.String }))),
    }),
  ),
};
const Page = Schema.Struct({
  id: Schema.String,
  viewerCanUpdate: Schema.Boolean,
  field: Schema.NullOr(StatusField),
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
          epic: Schema.optionalKey(
            Schema.NullOr(Schema.Struct({ name: Schema.NullishOr(Schema.String) })),
          ),
          fieldValues: Views.fieldValues,
          content: Schema.NullOr(
            Schema.Union([
              Schema.Struct({
                __typename: Schema.Literal("Issue"),
                ...issueRef,
                ...previewFields,
                comments: Schema.optionalKey(Schema.Struct({ totalCount: Schema.Number })),
                title: Schema.String,
                closed: Schema.Boolean,
                updatedAt: Schema.String,
                ...Views.issueFields,
                parent: Schema.NullOr(
                  Schema.Struct({ ...issueRef, title: Schema.optionalKey(Schema.String) }),
                ),
              }),
              Schema.Struct({
                __typename: Schema.Literal("DraftIssue"),
                ...previewFields,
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
        first: Schema.Number,
        preview: Schema.Boolean,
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

const itemQuery = (owner: "organization" | "user") => `
  query PersonalBoardItem($login: String!, $number: Int!, $id: ID!, $before: String) {
    owner: ${owner}(login: $login) { projectV2(number: $number) { id } }
    node(id: $id) {
      ... on ProjectV2Item {
        id isArchived project { id }
        content {
          __typename
          ... on DraftIssue { body }
          ... on Issue {
            body
            comments(last: 5, before: $before) {
              pageInfo { hasPreviousPage startCursor }
              nodes { body createdAt url author { login } }
            }
          }
        }
      }
    }
  }
`;
const idOnly = Schema.Struct({ id: Schema.String });
const decodeDetail = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Struct({
        owner: Schema.Struct({ projectV2: idOnly }),
        node: Schema.NullOr(
          Schema.Struct({
            id: Schema.String,
            project: idOnly,
            isArchived: Schema.Boolean,
            content: Schema.NullOr(
              Schema.Union([
                Schema.Struct({
                  __typename: Schema.Literal("DraftIssue"),
                  body: Schema.NullOr(Schema.String),
                }),
                Schema.Struct({
                  __typename: Schema.Literal("Issue"),
                  body: Schema.String,
                  comments: Schema.Struct({
                    pageInfo: Schema.Struct({
                      hasPreviousPage: Schema.Boolean,
                      startCursor: Schema.NullOr(Schema.String),
                    }),
                    nodes: Schema.Array(
                      Schema.NullOr(
                        Schema.Struct({
                          url: Schema.String,
                          author: Schema.NullOr(Schema.Struct({ login: Schema.String })),
                          createdAt: Schema.String,
                          body: Schema.String,
                        }),
                      ),
                    ),
                  }),
                }),
              ]),
            ),
          }),
        ),
      }),
      errors: Schema.optionalKey(Schema.Tuple([])),
    }),
  ),
);

const changeMutation = (clear: boolean) => `
  mutation BoardStatus($project: ID!, $item: ID!, $field: ID!${clear ? "" : ", $option: String!"}) {
    change: ${clear ? "clearProjectV2ItemFieldValue" : "updateProjectV2ItemFieldValue"}(input: {
      projectId: $project itemId: $item fieldId: $field
      ${clear ? "" : "value: { singleSelectOptionId: $option }"}
    }) {
      projectV2Item {
        id updatedAt
        status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
      }
    }
  }
`;
const encodeGraphQL = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeChange = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Struct({
        change: Schema.Struct({
          projectV2Item: Schema.Struct({
            id: Schema.String,
            updatedAt: Schema.String,
            status: Schema.NullOr(Schema.Struct({ name: Schema.String })),
          }),
        }),
      }),
      errors: Schema.optionalKey(Schema.Tuple([])),
    }),
  ),
);

export class GitHubProjects extends Context.Service<
  GitHubProjects,
  {
    readonly read: (url: string, scheduled?: boolean) => Effect.Effect<BotProject, BotError>;
    readonly match: (url: string, filter: string) => Effect.Effect<BoardMatches, BotError>;
    readonly observe: (url: string) => Stream.Stream<BotProject, BotError>;
    readonly detail: (
      url: string,
      input: BoardItemInput,
    ) => Effect.Effect<BoardItemDetail, BotError>;
    readonly setStatus: (url: string, input: BoardStatusChange) => Effect.Effect<void, BotError>;
  }
>()("t3/bots/GitHubProjects") {}

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const request = Effect.fn("GitHubProjects.request")(function* (
    stdin: string,
    reason: "status" | "access",
  ) {
    const response = yield* runner
      .run({
        command: "gh",
        args: ["api", "graphql", "--hostname", "github.com", "--input", "-"],
        stdin,
        maxOutputBytes: 2 * 1024 * 1024,
        timeout: "15 seconds",
      })
      .pipe(Effect.mapError(BotError.wrap(reason)));
    if (response.code !== 0) return yield* new BotError({ reason });
    return response;
  });
  const views = Effect.fn("GitHubProjects.views")(function* (url: string) {
    const [, kind, login, , number] = new URL(url).pathname.split("/");
    const stdin = yield* encodeGraphQL({
      query: Views.catalogQuery(kind === "orgs" ? "organization" : "user"),
      variables: { login, number: Number(number) },
    }).pipe(Effect.mapError(BotError.wrap("configuration")));
    const response = yield* request(stdin, "access");
    return Views.catalog(
      yield* Views.decodeViews(response.stdout).pipe(Effect.mapError(BotError.wrap("access"))),
    );
  });
  const match = Effect.fn("GitHubProjects.match")(function* (url: string, filter: string) {
    const [, kind, login, , number] = new URL(url).pathname.split("/");
    const query = Views.filterQuery(kind === "orgs" ? "organization" : "user");
    const ids = new Set<string>();
    let after: string | null = null;
    let projectId = "";
    for (let page = 0; page < 5; page++) {
      const stdin: string = yield* encodeGraphQL({
        query,
        variables: { login, number: Number(number), filter, after },
      }).pipe(Effect.mapError(BotError.wrap("configuration")));
      const response = yield* request(stdin, "access");
      const {
        data: {
          owner: { projectV2 },
        },
      } = yield* Views.decodeMatches(response.stdout).pipe(
        Effect.mapError(BotError.wrap("access")),
      );
      if (projectId && projectV2.id !== projectId)
        return yield* new BotError({ reason: "conflict" });
      projectId = projectV2.id;
      for (const item of projectV2.items.nodes) if (item && !item.isArchived) ids.add(item.id);
      const pageInfo = projectV2.items.pageInfo;
      if (!pageInfo.hasNextPage) return { ids: [...ids], truncated: false };
      if (!pageInfo.endCursor || pageInfo.endCursor === after)
        return yield* new BotError({ reason: "access" });
      after = pageInfo.endCursor;
    }
    return { ids: [...ids], truncated: true };
  });
  const detail = Effect.fn("GitHubProjects.detail")(function* (url: string, input: BoardItemInput) {
    const [, kind, login, , number] = new URL(url).pathname.split("/");
    const stdin = yield* encodeGraphQL({
      query: itemQuery(kind === "orgs" ? "organization" : "user"),
      variables: { login, number: Number(number), id: input.itemId, before: input.before ?? null },
    }).pipe(Effect.mapError(BotError.wrap("configuration")));
    const response = yield* request(stdin, "access");
    const {
      data: { owner, node },
    } = yield* decodeDetail(response.stdout).pipe(Effect.mapError(BotError.wrap("access")));
    // Node IDs are global. Never return another project's content to a client with a stale or forged item ID.
    if (
      !node?.content ||
      node.id !== input.itemId ||
      node.project.id !== owner.projectV2.id ||
      node.isArchived
    )
      return yield* new BotError({ reason: "missing" });
    const comments = node.content.__typename === "Issue" ? node.content.comments : null;
    return {
      body: node.content.body ?? "",
      comments: (comments?.nodes ?? [])
        .flatMap((entry) => (entry ? [{ ...entry, author: entry.author?.login ?? null }] : []))
        .reverse(),
      older: comments?.pageInfo.hasPreviousPage ? comments.pageInfo.startCursor : null,
    };
  });
  const load = Effect.fn("GitHubProjects.load")(function* (url: string, preview: boolean) {
    const [, kind, login, , number] = new URL(url).pathname.split("/");
    const query = projectQuery(kind === "orgs" ? "organization" : "user");
    const items = new Map<string, BotProjectItem>();
    let after: string | null = null;
    let projectId = "";
    let title = "";
    let canUpdate = false;
    let field: typeof Page.Type.field = null;
    let truncated = true;
    let first = 50;
    for (let scanned = 0; scanned < 500;) {
      first = Math.min(first, 500 - scanned);
      const stdin = yield* encodeRequest({
        query,
        variables: { login: login!, number: Number(number), after, first, preview },
      }).pipe(Effect.mapError(BotError.wrap("configuration")));
      const response = yield* request(stdin, "access");
      // Large Markdown bodies can exceed the process output cap. Retry the same cursor with fewer cards.
      if (response.stdoutTruncated && first > 1) {
        first = Math.ceil(first / 2);
        continue;
      }
      scanned += first;
      const {
        data: {
          owner: { projectV2 },
        },
      } = yield* decodePage(response.stdout).pipe(Effect.mapError(BotError.wrap("access")));
      if (projectId && projectId !== projectV2.id)
        return yield* new BotError({ reason: "conflict" });
      projectId = projectV2.id;
      title = projectV2.title;
      canUpdate = projectV2.viewerCanUpdate;
      field = projectV2.field;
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
          ...(preview
            ? {
                preview: {
                  ...boardPreview(content.body ?? ""),
                  values: Views.itemValues(
                    row.fieldValues,
                    content.__typename === "Issue" ? content : null,
                  ),
                  epic: row.epic?.name ?? null,
                  assignees:
                    content.assignees?.nodes.flatMap((account) =>
                      account ? [account.login] : [],
                    ) ?? [],
                  comments:
                    content.__typename === "Issue" ? (content.comments?.totalCount ?? 0) : 0,
                },
              }
            : {}),
        });
      }
      const next: typeof Page.Type.items.pageInfo = projectV2.items.pageInfo;
      if (!next.hasNextPage) {
        truncated = false;
        break;
      }
      if (!next.endCursor || next.endCursor === after)
        return yield* new BotError({ reason: "access" });
      after = next.endCursor;
    }
    return {
      projectId,
      field,
      snapshot: {
        title,
        items: [...items.values()],
        truncated,
        canUpdate,
        statuses: field?.options.map(({ name, color }) => ({ name, color })) ?? [],
      },
    };
  });

  // Every viewer and watch of a project shares one ordered stream. Idle boards stop retaining data.
  const channels = yield* RcMap.make({
    idleTimeToLive: "45 seconds",
    lookup: Effect.fn("GitHubProjects.channel")(function* (url: string) {
      const lock = yield* Semaphore.make(1);
      const latest = yield* SubscriptionRef.make<BotProject | null>(null);
      let fetched = -Infinity;
      let catalog: BotProject["catalog"];
      const publish = Effect.fn("GitHubProjects.publish")(function* (data: BotProject) {
        const snapshot = catalog === undefined ? data : { ...data, catalog };
        fetched = yield* Clock.currentTimeMillis;
        if (!Equal.equals(yield* SubscriptionRef.get(latest), snapshot))
          yield* SubscriptionRef.set(latest, snapshot);
        return snapshot;
      });
      let includePreview = false;
      const read = Effect.fn("GitHubProjects.refresh")(function* (
        scheduled: boolean,
        viewing = false,
      ) {
        if (viewing) includePreview = true;
        const current = yield* SubscriptionRef.get(latest);
        if (scheduled && current && (yield* Clock.currentTimeMillis) - fetched < 45_000)
          return current;
        if (!viewing) return yield* publish((yield* load(url, includePreview)).snapshot);
        const [items, config] = yield* Effect.all(
          [load(url, true), views(url).pipe(Effect.orElseSucceed(() => null))],
          { concurrency: 2 },
        );
        catalog = config?.id === items.projectId ? config.catalog : null;
        return yield* publish(items.snapshot);
      }, lock.withPermit);
      const setStatus = Effect.fn("GitHubProjects.update")(function* (input: BoardStatusChange) {
        // Resolve GitHub node IDs on this server. A stale drag must not overwrite a coworker's move.
        const { projectId, field, snapshot } = yield* load(url, includePreview);
        yield* publish(snapshot);
        const item = snapshot.items.find((i) => i.id === input.itemId);
        if (!item || item.status !== input.previous)
          return yield* new BotError({ reason: "conflict" });
        if (!snapshot.canUpdate || !field) return yield* new BotError({ reason: "status" });
        if (item.status === input.status) return;
        const option = field.options.find((o) => o.name === input.status);
        if (input.status !== null && !option) return yield* new BotError({ reason: "conflict" });
        const stdin = yield* encodeGraphQL({
          query: changeMutation(input.status === null),
          variables: {
            project: projectId,
            item: item.id,
            field: field.id,
            ...(option ? { option: option.id } : {}),
          },
        }).pipe(Effect.mapError(BotError.wrap("status")));
        fetched = -Infinity;
        const response = yield* request(stdin, "status");
        const {
          data: {
            change: { projectV2Item: result },
          },
        } = yield* decodeChange(response.stdout).pipe(Effect.mapError(BotError.wrap("status")));
        if (result.id !== item.id || (result.status?.name ?? null) !== input.status)
          return yield* new BotError({ reason: "conflict" });
        yield* publish({
          ...snapshot,
          items: snapshot.items.map((i) =>
            i === item
              ? {
                  ...item,
                  status: input.status,
                  updatedAt: result.updatedAt > item.updatedAt ? result.updatedAt : item.updatedAt,
                }
              : i,
          ),
        });
      }, lock.withPermit);
      return { read, setStatus, latest };
    }),
  });
  return GitHubProjects.of({
    detail,
    match,
    read: Effect.fn("GitHubProjects.read")(function* (url, scheduled) {
      return yield* (yield* RcMap.get(channels, url.toLowerCase())).read(!!scheduled);
    }, Effect.scoped),
    observe: (url) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const channel = yield* RcMap.get(channels, url.toLowerCase());
          yield* channel.read(false, true);
          return SubscriptionRef.changes(channel.latest).pipe(Stream.filter((s) => s !== null));
        }),
      ),
    setStatus: Effect.fn("GitHubProjects.setStatus")(function* (url, input) {
      yield* (yield* RcMap.get(channels, url.toLowerCase())).setStatus(input);
    }, Effect.scoped),
  });
});

export const layer = Layer.effect(GitHubProjects, make);
