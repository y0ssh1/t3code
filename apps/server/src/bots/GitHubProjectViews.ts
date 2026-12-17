import { BoardCatalog, BoardStatus, type BotProjectItem } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const catalogQuery = (owner: "organization" | "user") => `
  query PersonalBoardViews($login: String!, $number: Int!) {
    owner: ${owner}(login: $login) {
      projectV2(number: $number) {
        id
        views(first: 100) {
          totalCount
          nodes {
            number name layout filter
            configuration { visibleFields(first: 100) { nodes { ...Field } } }
            groupByFields(first: 1) { nodes { ...Field } }
            verticalGroupByFields(first: 1) { nodes { ...Field } }
            sortByFields(first: 10) { nodes { direction field { ...Field } } }
          }
        }
        fields(first: 100) {
          totalCount
          nodes {
            ... on ProjectV2FieldCommon { name dataType }
            ... on ProjectV2SingleSelectField { options { name color } }
            ... on ProjectV2MultiSelectField { options: multiSelectOptions { name color } }
            ... on ProjectV2IterationField {
              configuration {
                iterations { title startDate duration }
                completedIterations { title startDate duration }
              }
            }
          }
        }
      }
    }
  }
  fragment Field on ProjectV2FieldConfiguration { ... on ProjectV2FieldCommon { name } }
`;

export const filterQuery = (owner: "organization" | "user") => `
  query PersonalBoardMatches($login: String!, $number: Int!, $filter: String!, $after: String) {
    owner: ${owner}(login: $login) {
      projectV2(number: $number) {
        id
        items(first: 100, after: $after, query: $filter) {
          pageInfo { hasNextPage endCursor }
          nodes { id isArchived }
        }
      }
    }
  }
`;

const names = Schema.Struct({
  nodes: Schema.Array(Schema.NullOr(Schema.Struct({ name: Schema.String }))),
});
const iterations = Schema.Array(
  Schema.Struct({ title: Schema.String, startDate: Schema.String, duration: Schema.Int }),
);
const projectResult = <S extends Schema.Top>(projectV2: S) =>
  Schema.decodeUnknownEffect(
    Schema.fromJsonString(
      Schema.Struct({
        data: Schema.Struct({ owner: Schema.Struct({ projectV2 }) }),
        errors: Schema.optionalKey(Schema.Tuple([])),
      }),
    ),
  );

export const decodeMatches = projectResult(
  Schema.Struct({
    id: Schema.String,
    items: Schema.Struct({
      pageInfo: Schema.Struct({
        hasNextPage: Schema.Boolean,
        endCursor: Schema.NullOr(Schema.String),
      }),
      nodes: Schema.Array(
        Schema.NullOr(Schema.Struct({ id: Schema.String, isArchived: Schema.Boolean })),
      ),
    }),
  }),
);

export const decodeViews = projectResult(
  Schema.Struct({
    id: Schema.String,
    views: Schema.Struct({
      totalCount: Schema.Int,
      nodes: Schema.Array(
        Schema.NullOr(
          Schema.Struct({
            number: Schema.Int,
            name: Schema.String,
            layout: Schema.String,
            filter: Schema.NullOr(Schema.String),
            configuration: Schema.NullOr(Schema.Struct({ visibleFields: names })),
            groupByFields: names,
            verticalGroupByFields: names,
            sortByFields: Schema.Struct({
              nodes: Schema.Array(
                Schema.NullOr(
                  Schema.Struct({
                    field: Schema.NullOr(Schema.Struct({ name: Schema.String })),
                    direction: Schema.Literals(["ASC", "DESC"]),
                  }),
                ),
              ),
            }),
          }),
        ),
      ),
    }),
    fields: Schema.Struct({
      totalCount: Schema.Int,
      nodes: Schema.Array(
        Schema.NullOr(
          Schema.Struct({
            name: Schema.String,
            dataType: Schema.String,
            options: Schema.optionalKey(Schema.Array(BoardStatus)),
            configuration: Schema.optionalKey(
              Schema.Struct({ iterations, completedIterations: iterations }),
            ),
          }),
        ),
      ),
    }),
  }),
);

const validCatalog = Schema.is(BoardCatalog);
const fieldNames = (source: typeof names.Type | undefined) =>
  source?.nodes.flatMap((n) => (n ? [n.name] : [])) ?? [];
export const catalog = (data: Effect.Success<ReturnType<typeof decodeViews>>) => {
  const { id, views, fields } = data.data.owner.projectV2;
  const normalized: BoardCatalog = {
    fields: fields.nodes.flatMap((field) => {
      if (!field) return [];
      const { configuration, ...rest } = field;
      return [
        {
          ...rest,
          ...(configuration
            ? {
                iterations: [
                  ...configuration.completedIterations,
                  ...configuration.iterations,
                ].sort((a, b) => a.startDate.localeCompare(b.startDate)),
              }
            : {}),
        },
      ];
    }),
    views: views.nodes.flatMap((view) =>
      view
        ? [
            {
              id: "github-" + view.number,
              name: view.name,
              layout:
                view.layout === "BOARD_LAYOUT"
                  ? ("board" as const)
                  : view.layout === "ROADMAP_LAYOUT"
                    ? ("roadmap" as const)
                    : ("table" as const),
              filter: view.filter?.trim() ?? "",
              groupBy: fieldNames(view.groupByFields)[0] ?? null,
              columns: fieldNames(view.verticalGroupByFields)[0] ?? null,
              fields: fieldNames(view.configuration?.visibleFields),
              sort: view.sortByFields.nodes.flatMap((sort) =>
                sort?.field ? [{ field: sort.field.name, direction: sort.direction }] : [],
              ),
            },
          ]
        : [],
    ),
    truncated: views.totalCount > views.nodes.length || fields.totalCount > fields.nodes.length,
  };
  return { id, catalog: validCatalog(normalized) ? normalized : null };
};

const value = Schema.Struct({
  field: Schema.optionalKey(Schema.Struct({ name: Schema.String })),
  date: Schema.optionalKey(Schema.NullOr(Schema.String)),
  text: Schema.optionalKey(Schema.NullOr(Schema.String)),
  number: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  title: Schema.optionalKey(Schema.NullOr(Schema.String)),
  options: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
  pullRequests: Schema.optionalKey(
    Schema.Struct({ nodes: Schema.Array(Schema.NullOr(Schema.Struct({ number: Schema.Int }))) }),
  ),
  reviewers: Schema.optionalKey(
    Schema.Struct({
      nodes: Schema.Array(
        Schema.NullOr(
          Schema.Struct({
            login: Schema.optionalKey(Schema.String),
            slug: Schema.optionalKey(Schema.String),
          }),
        ),
      ),
    }),
  ),
});
export const fieldValues = Schema.optionalKey(
  Schema.Struct({ nodes: Schema.Array(Schema.NullOr(value)) }),
);
export const issueFields = {
  createdAt: Schema.optionalKey(Schema.String),
  closedAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  labels: Schema.optionalKey(names),
  milestone: Schema.optionalKey(Schema.NullOr(Schema.Struct({ title: Schema.String }))),
  subIssuesSummary: Schema.optionalKey(Schema.Struct({ completed: Schema.Int, total: Schema.Int })),
};
type Issue = Schema.Struct.Type<typeof issueFields> & {
  parent: { number: number; title?: string } | null;
};
type Values = NonNullable<NonNullable<BotProjectItem["preview"]>["values"]>;
const standard = new Set(["Title", "Status", "Start", "Target", "Epic", "担当候補"]);

export function itemValues(
  values: typeof fieldValues.Type | undefined,
  issue: Issue | null,
): Values {
  const result = new Map<string, Values[string]>();
  for (const entry of values?.nodes ?? []) {
    if (!entry) continue;
    if (entry.pullRequests)
      result.set(
        "Linked pull requests",
        entry.pullRequests.nodes.flatMap((pr) => (pr ? ["#" + pr.number] : [])),
      );
    if (entry.reviewers)
      result.set(
        "Reviewers",
        entry.reviewers.nodes.flatMap((r) => r?.login ?? r?.slug ?? []),
      );
    const name = entry.field?.name;
    if (!name || standard.has(name)) continue;
    const cell =
      entry.date ??
      entry.name ??
      entry.number ??
      entry.title ??
      entry.text?.slice(0, 512) ??
      entry.options?.map((o) => o.name);
    if (cell !== undefined && cell !== "") result.set(name, cell);
  }
  if (issue?.createdAt) result.set("Created", issue.createdAt.slice(0, 10));
  if (issue?.closedAt) result.set("Closed", issue.closedAt.slice(0, 10));
  if (issue?.labels?.nodes.length) result.set("Labels", fieldNames(issue.labels));
  if (issue?.milestone) result.set("Milestone", issue.milestone.title);
  if (issue?.parent?.title)
    result.set("Parent issue", `#${issue.parent.number} ${issue.parent.title.slice(0, 256)}`);
  const progress = issue?.subIssuesSummary;
  if (progress?.total) result.set("Sub-issues progress", `${progress.completed}/${progress.total}`);
  return Object.fromEntries(result);
}
