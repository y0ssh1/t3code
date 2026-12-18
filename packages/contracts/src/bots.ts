import * as Schema from "effect/Schema";
import {
  CommandId,
  EnvironmentId,
  IsoDateTime,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { canonicalJsonDigest } from "./canonicalDigest.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { RuntimeMode } from "./providerPolicy.ts";

export const isBotThread = (id: ThreadId) => id.startsWith("personal-bot-");

const BotId = TrimmedNonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,64}$/));

const BotNotes = {
  purpose: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(1500))),
  memory: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(4000))),
};

export const SlackChannelId = Schema.String.check(Schema.isPattern(/^[CG][A-Z0-9]{7,31}$/));
const isChannelId = Schema.is(SlackChannelId);
export const SlackChannelIds = Schema.NonEmptyArray(SlackChannelId).check(
  Schema.makeFilter((ids) => new Set(ids).size === ids.length),
);
export const SlackChannelsInput = Schema.Struct({ instanceId: ProviderInstanceId });
export const SlackChannel = Schema.Struct({
  id: SlackChannelId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  isPrivate: Schema.Boolean,
});
export type SlackChannel = typeof SlackChannel.Type;
export const SlackChannels = Schema.Struct({ channels: Schema.Array(SlackChannel) });
export const SlackTarget = Schema.Union([Schema.Literals(["mentions", "direct"]), SlackChannelId]);
export const SlackReviewLimit = Schema.Literals([0, 6, 12, 24]);
export type SlackReviewLimit = typeof SlackReviewLimit.Type;
export const DEFAULT_SLACK_REVIEW_LIMIT = 12;
export const SlackSource = Schema.Struct({
  target: SlackTarget,
  additionalChannels: Schema.optionalKey(SlackChannelIds),
  modelSelection: ModelSelection,
  locale: Schema.String.check(Schema.isPattern(/^[a-zA-Z-]{2,20}$/)),
  reviewLimit: Schema.optionalKey(SlackReviewLimit),
}).check(
  Schema.makeFilter(
    ({ target, additionalChannels }) =>
      !additionalChannels || (isChannelId(target) && !additionalChannels.includes(target)),
  ),
);
export type SlackSource = typeof SlackSource.Type;

export const slackTargets = (source: SlackSource) => [
  source.target,
  ...(source.additionalChannels ?? []),
];

// Keep the first channel in target so existing single-channel profiles and scope hashes stay intact.
export function slackSelection(ids: typeof SlackChannelIds.Type) {
  const [target, next, ...rest] = ids;
  return next ? { target, additionalChannels: [next, ...rest] as const } : { target };
}

const SlackWorkspaceId = Schema.String.check(Schema.isPattern(/^T[A-Z0-9]{3,31}$/));
const SlackAppId = Schema.String.check(Schema.isPattern(/^A[A-Z0-9]{3,31}$/));
export const SlackAppWorkspace = Schema.Struct({
  teamId: SlackWorkspaceId,
  name: TrimmedNonEmptyString,
});
export type SlackAppWorkspace = typeof SlackAppWorkspace.Type;

export const SlackAppOptions = Schema.Struct({
  modelSelection: ModelSelection,
  instructions: Schema.String.check(Schema.isMaxLength(1500)),
});
export const SlackAppProfile = Schema.Struct({
  ...SlackAppOptions.fields,
  appId: SlackAppId,
  workspace: SlackAppWorkspace,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(35)),
  threadReplies: Schema.Boolean,
});
export type SlackAppProfile = typeof SlackAppProfile.Type;

const SlackAppRef = { botId: BotId, appId: SlackAppId };
export const SlackAppCommand = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("connectWorkspace"),
    token: Schema.RedactedFromValue(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("forgetWorkspace"), teamId: SlackWorkspaceId }),
  Schema.Struct({
    type: Schema.Literal("create"),
    botId: BotId,
    teamId: SlackWorkspaceId,
    name: SlackAppProfile.fields.name,
    threadReplies: Schema.Boolean,
    ...SlackAppOptions.fields,
  }),
  Schema.Struct({
    type: Schema.Literal("install"),
    ...SlackAppRef,
    requestApproval: Schema.Boolean,
  }),
  Schema.Struct({ type: Schema.Literal("pause"), ...SlackAppRef, paused: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("edit"), ...SlackAppRef, ...SlackAppOptions.fields }),
  Schema.Struct({ type: Schema.Literal("disconnect"), ...SlackAppRef }),
]);
export type SlackAppCommand = typeof SlackAppCommand.Type;

export const SlackAppTopic = Schema.String.check(
  Schema.isPattern(/^A[A-Z0-9]{3,31}:[CG][A-Z0-9]{7,31}:\d{10}\.\d{6}$/),
);
export const SlackAppStatus = Schema.Struct({
  workspaces: Schema.Array(SlackAppWorkspace),
  app: Schema.optionalKey(
    Schema.Struct({
      ...SlackAppProfile.fields,
      status: Schema.Literals([
        "install",
        "approval",
        "pending",
        "denied",
        "connecting",
        "online",
        "offline",
        "paused",
        "uninstalled",
      ]),
      issue: Schema.optionalKey(Schema.Literals(["model", "send", "limited"])),
      conversations: Schema.Array(
        Schema.Struct({ topic: SlackAppTopic, title: Schema.String, updatedAt: IsoDateTime }),
      ),
    }),
  ),
});
export type SlackAppStatus = typeof SlackAppStatus.Type;

export class SlackAppError extends Schema.TaggedError<SlackAppError>()("SlackAppError", {
  reason: Schema.Literals([
    "token",
    "permissions",
    "workspace",
    "name",
    "install",
    "network",
    "provider",
    "instructions",
    "changed",
    "storage",
    "unsupported",
    "limited",
  ]),
}) {
  override get message() {
    switch (this.reason) {
      case "token":
        return "Check the User OAuth Token in the setup app’s OAuth & Permissions page.";
      case "permissions":
        return "This token needs the Slack app creation and managed install permissions. Reinstall the setup app.";
      case "workspace":
        return "Connect the setup app for this workspace first. Organization-wide installs are not supported.";
      case "name":
        return "Slack rejected the app settings. Try another app name.";
      case "install":
        return "Slack did not complete installation. Check the app in Slack, then retry.";
      case "network":
        return "Slack could not be reached. Check the connection and the app in Slack before retrying.";
      case "provider":
        return "Choose an available local Codex model.";
      case "instructions":
        return "Choose a local Codex account without global AGENTS.md or AGENTS.override.md instructions for team replies.";
      case "changed":
        return "The bot or its Slack connection changed. Refresh and try again.";
      case "storage":
        return "The local Slack connection could not be saved or loaded.";
      case "unsupported":
        return "This Slack workspace does not support managed app installation.";
      case "limited":
        return "Slack is rate limiting requests. Try again in a minute.";
    }
  }
}

export const SlackAlert = Schema.Struct({
  topic: Schema.String.check(Schema.isPattern(/^[CDG][A-Z0-9]{7,31}:\d{10}\.\d{6}$/)),
  timestamp: Schema.String.check(Schema.isPattern(/^\d{10}\.\d{6}$/)),
  url: Schema.String.check(
    Schema.isPattern(
      /^https:\/\/[a-z0-9-]+\.slack\.com\/archives\/[CDG][A-Z0-9]{7,31}\/p\d{16}(?:\?thread_ts=\d{10}\.\d{6}&cid=[CDG][A-Z0-9]{7,31})?$/,
    ),
  ),
  source: Schema.String.check(Schema.isMaxLength(120)),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(150)),
  action: TrimmedNonEmptyString.check(Schema.isMaxLength(400)),
  done: Schema.Boolean,
});
export type SlackAlert = typeof SlackAlert.Type;

const Digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{16}$/));
export const GmailMessageId = Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]{6,64}$/));
export const BotGmailAddress = TrimmedNonEmptyString.check(
  Schema.isMaxLength(254),
  Schema.isPattern(/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/),
);

export const BotIssue = Schema.Struct({
  repository: TrimmedNonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/)),
  number: PositiveInt,
  closed: Schema.Boolean,
  parent: Schema.NullOr(PositiveInt),
});
export type BotIssue = typeof BotIssue.Type;

export const BotFollowUp = Schema.Struct({
  id: Digest,
  at: Schema.Int,
  title: SlackAlert.fields.title,
  reason: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  source: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("gmail"),
      address: BotGmailAddress,
      messageId: GmailMessageId,
    }),
    Schema.Struct({
      kind: Schema.Literal("issue"),
      repository: BotIssue.fields.repository,
      number: PositiveInt,
      address: Schema.optionalKey(BotGmailAddress),
    }),
    Schema.Struct({
      kind: Schema.Literal("slack"),
      label: SlackAlert.fields.source,
      url: SlackAlert.fields.url,
    }),
  ]),
});
export type BotFollowUp = typeof BotFollowUp.Type;
const followUps = Schema.optionalKey(Schema.Array(BotFollowUp));

export const SlackWatchInput = Schema.Struct({ botId: Schema.optionalKey(BotId) });
export const SlackWatchStatus = Schema.Struct({
  pending: Schema.Int,
  latest: Schema.NullOr(SlackAlert.fields.timestamp),
  botId: BotId,
  checkedAt: Schema.NullOr(IsoDateTime),
  status: Schema.Literals(["watching", "checking", "paused", "unavailable", "failed", "scope"]),
  alerts: Schema.Array(SlackAlert),
  unavailableChannels: Schema.optionalKey(Schema.Array(SlackChannelId)),
  review: Schema.optionalKey(
    Schema.Struct({
      followUps,
      waiting: Schema.Int,
      automatic: Schema.Int,
      tokens: Schema.optionalKey(Schema.Int),
      nextAt: Schema.optionalKey(IsoDateTime),
      full: Schema.optionalKey(Schema.Boolean),
      sources: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            source: SlackAlert.fields.source,
            timestamp: SlackAlert.fields.timestamp,
            url: SlackAlert.fields.url,
          }),
        ),
      ),
    }),
  ),
});
export type SlackWatchStatus = typeof SlackWatchStatus.Type;
export const SlackWatchList = Schema.Array(SlackWatchStatus);

export const BotGmailAddresses = Schema.NonEmptyArray(BotGmailAddress).check(
  Schema.isMaxLength(32),
  Schema.makeFilter(
    (addresses) => new Set(addresses.map((email) => email.toLowerCase())).size === addresses.length,
  ),
);
export const BotGmailInput = Schema.Struct({
  instanceId: Schema.optionalKey(ProviderInstanceId),
});
export const BotGmailOptions = Schema.Struct({
  instances: Schema.Array(
    Schema.Struct({ instanceId: ProviderInstanceId, displayName: Schema.String }),
  ),
  ...BotGmailInput.fields,
  accounts: Schema.Array(
    Schema.Struct({ email: BotGmailAddress, label: Schema.optionalKey(TrimmedNonEmptyString) }),
  ),
});
export type BotGmailOptions = typeof BotGmailOptions.Type;

export const BotDriveInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  accounts: BotGmailAddresses,
});
const DriveAccount = Schema.Struct({ address: BotGmailAddress, identity: Digest });
export const BotDriveAccounts = Schema.Array(DriveAccount);
export const BotDrive = Schema.Struct({
  instanceId: ProviderInstanceId,
  accounts: Schema.NonEmptyArray(
    Schema.Struct({ ...DriveAccount.fields, mode: Schema.Literals(["meet", "docs"]) }),
  ).check(
    Schema.isMaxLength(32),
    Schema.makeFilter(
      (rows) => new Set(rows.map((r) => r.address.toLowerCase())).size === rows.length,
    ),
  ),
});
export type BotDrive = typeof BotDrive.Type;
const DriveChange = { type: Schema.Literal("drive"), drive: Schema.NullOr(BotDrive) };

export const GitHubProjectUrl = TrimmedNonEmptyString.check(
  Schema.isPattern(
    /^https:\/\/github\.com\/(?:orgs|users)\/[a-zA-Z0-9-]{1,100}\/projects\/[1-9]\d{0,8}$/,
  ),
);
export const projectBoardId = (url: string) => canonicalJsonDigest(url.toLowerCase());

export const projectBoardUrl = (url: string) =>
  url
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/(?:\/views\/\d+)?\/?$/, "");

const BoardName = TrimmedNonEmptyString.check(Schema.isMaxLength(120));
const FieldName = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
const LocalViewId = Schema.String.check(Schema.isPattern(/^local-[a-f0-9]{16}$/));
export const BoardViewId = Schema.String.check(
  Schema.isPattern(/^(?:github-[1-9]\d*|local-[a-f0-9]{16}|board|list|timeline)$/),
);
export const BoardLayout = Schema.Literals(["table", "board", "roadmap"]);
export const BoardZoom = Schema.Literals(["month", "quarter", "year", "all"]);
const BoardFilterText = Schema.String.check(Schema.isMaxLength(2048));
export const BoardViewSpec = Schema.Struct({
  id: BoardViewId,
  name: BoardName,
  layout: BoardLayout,
  filter: BoardFilterText,
  groupBy: Schema.NullOr(FieldName),
  columns: Schema.NullOr(FieldName),
  fields: Schema.Array(FieldName).check(Schema.isMaxLength(100)),
  sort: Schema.Array(
    Schema.Struct({
      field: FieldName,
      direction: Schema.Literals(["ASC", "DESC"]),
    }),
  ).check(Schema.isMaxLength(10)),
  startField: Schema.optionalKey(Schema.NullOr(FieldName)),
  endField: Schema.optionalKey(Schema.NullOr(FieldName)),
  zoom: Schema.optionalKey(BoardZoom),
  markers: Schema.optionalKey(Schema.Boolean),
});
export type BoardViewSpec = typeof BoardViewSpec.Type;
const LocalView = Schema.Struct({ ...BoardViewSpec.fields, id: LocalViewId });
export const BoardStatus = Schema.Struct({ name: Schema.String, color: Schema.String });
export const BoardField = Schema.Struct({
  name: Schema.String,
  dataType: Schema.String,
  options: Schema.optionalKey(Schema.Array(BoardStatus)),
  iterations: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        title: Schema.String,
        startDate: Schema.String,
        duration: Schema.Int,
      }),
    ),
  ),
});
export type BoardField = typeof BoardField.Type;
export const BoardCatalog = Schema.Struct({
  views: Schema.Array(BoardViewSpec),
  fields: Schema.Array(BoardField),
  truncated: Schema.Boolean,
});
export type BoardCatalog = typeof BoardCatalog.Type;
export const ProjectBoard = Schema.Struct({
  id: Digest,
  name: BoardName,
  githubProject: GitHubProjectUrl,
  botIds: Schema.Array(BotId),
  views: Schema.optionalKey(Schema.Array(LocalView).check(Schema.isMaxLength(50))),
  archived: Schema.optionalKey(Schema.Boolean),
});
export type ProjectBoard = typeof ProjectBoard.Type;

export const BoardDirectory = Schema.Struct({
  boards: Schema.Array(ProjectBoard),
  bots: Schema.Array(
    Schema.Struct({
      id: BotId,
      name: TrimmedNonEmptyString,
      archived: Schema.Boolean,
    }),
  ),
});
export type BoardDirectory = typeof BoardDirectory.Type;

export const BoardRef = Schema.Struct({ boardId: Digest });
export const BoardMatchInput = Schema.Struct({ ...BoardRef.fields, filter: BoardFilterText });
export const BoardMatches = Schema.Struct({
  ids: Schema.Array(Schema.String),
  truncated: Schema.Boolean,
});
export type BoardMatches = typeof BoardMatches.Type;
export const BoardChange = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("duplicateView"),
    ...BoardRef.fields,
    source: BoardName,
    name: BoardName,
  }),
  Schema.Struct({
    type: Schema.Literal("saveView"),
    ...BoardRef.fields,
    view: LocalView,
    previous: Schema.NullOr(Digest),
  }),
  Schema.Struct({
    type: Schema.Literal("deleteView"),
    ...BoardRef.fields,
    id: LocalViewId,
    previous: Digest,
  }),
  Schema.Struct({ type: Schema.Literal("add"), githubProject: GitHubProjectUrl }),
  Schema.Struct({ type: Schema.Literal("rename"), ...BoardRef.fields, name: BoardName }),
  Schema.Struct({ type: Schema.Literal("archive"), ...BoardRef.fields, archived: Schema.Boolean }),
  Schema.Struct({
    type: Schema.Literal("member"),
    ...BoardRef.fields,
    botId: BotId,
    joined: Schema.Boolean,
  }),
]);
export type BoardChange = typeof BoardChange.Type;
const boardItem = {
  ...BoardRef.fields,
  itemId: TrimmedNonEmptyString.check(Schema.isMaxLength(180)),
};
export const BoardItemInput = Schema.Struct({
  ...boardItem,
  before: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(1024))),
});
export type BoardItemInput = typeof BoardItemInput.Type;

export const BoardItemDetail = Schema.Struct({
  body: Schema.String,
  comments: Schema.Array(
    Schema.Struct({
      url: Schema.String,
      author: Schema.NullOr(Schema.String),
      createdAt: IsoDateTime,
      body: Schema.String,
    }),
  ),
  older: Schema.NullOr(Schema.String),
});
export type BoardItemDetail = typeof BoardItemDetail.Type;

export const BoardStatusChange = Schema.Struct({
  ...boardItem,
  previous: Schema.NullOr(Schema.String),
  status: Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
});
export type BoardStatusChange = typeof BoardStatusChange.Type;
export const BoardOpenInput = Schema.Struct({
  ...boardItem,
  creationSource: Schema.optionalKey(Schema.Literals(["web", "mobile"])),
  commandId: CommandId,
  projectId: Schema.optionalKey(ProjectId),
  modelSelection: ModelSelection,
});

// Keep old addresses byte-for-byte so the scope hashes of existing threads stay valid.
const GmailSource = Schema.Union([
  TrimmedNonEmptyString.check(
    Schema.isMaxLength(254),
    Schema.isPattern(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/),
  ),
  Schema.Struct({ accounts: BotGmailAddresses, ...BotGmailInput.fields }),
]);
const BotFields = Schema.Struct({
  ...BotNotes,
  slack: Schema.optionalKey(SlackSource),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  gmail: Schema.optionalKey(GmailSource),
});
export const BotSources = Schema.Struct({
  ...BotFields.fields,
  githubProject: Schema.optionalKey(GitHubProjectUrl),
});
export type BotSources = typeof BotSources.Type;

export function botFields({
  name,
  purpose,
  memory,
  gmail,
  slack,
}: BotSources): typeof BotFields.Type {
  return {
    name,
    ...(purpose && { purpose }),
    ...(memory && { memory }),
    ...(gmail && { gmail }),
    ...(slack && { slack }),
  };
}

export const botGmailAddresses = (gmail: BotSources["gmail"]): readonly string[] =>
  typeof gmail === "string" ? [gmail] : (gmail?.accounts ?? []);

export const BotProfile = Schema.Struct({
  id: BotId,
  drive: Schema.optionalKey(BotDrive),
  slackChannelNames: Schema.optionalKey(Schema.Record(SlackChannelId, TrimmedNonEmptyString)),
  archived: Schema.optionalKey(Schema.Boolean),
  slackPaused: Schema.optionalKey(Schema.Boolean),
  ...BotSources.fields,
  workspaceRoot: Schema.optionalKey(TrimmedNonEmptyString),
});
export type BotProfile = typeof BotProfile.Type;

export const BotListInput = Schema.Struct({ threadId: Schema.optionalKey(ThreadId) });
export const BotList = Schema.Struct({
  profiles: Schema.Array(BotProfile),
  threads: Schema.Array(
    Schema.Struct({
      botId: BotId,
      threadId: ThreadId,
      projectId: ProjectId,
      boardId: Schema.optionalKey(Digest),
      issueUrl: Schema.optionalKey(TrimmedNonEmptyString),
      insightTopic: Schema.optionalKey(TrimmedNonEmptyString),
      insightVersion: Schema.optionalKey(TrimmedNonEmptyString),
      slackTopic: Schema.optionalKey(SlackAlert.fields.topic),
      slackTimestamp: Schema.optionalKey(SlackAlert.fields.timestamp),
    }),
  ),
});

const BotEdit = Schema.Struct({
  type: Schema.Literal("edit"),
  botId: BotId,
  previous: BotFields,
  next: BotFields,
  watch: Schema.optionalKey(
    Schema.Struct({
      watchId: BotId,
      previous: BotGmailAddresses,
      accounts: Schema.NullOr(BotGmailAddresses),
    }),
  ),
});
export type BotEdit = typeof BotEdit.Type;

export const BotChange = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("create"),
    ...BotSources.fields,
    projectId: Schema.optionalKey(ProjectId),
  }),
  Schema.Struct({ type: Schema.Literal("archive"), botId: BotId, archived: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("notes"), botId: BotId, ...BotNotes }),
  BotEdit,
  Schema.Struct({ ...DriveChange, botId: BotId }),
  Schema.Struct({
    type: Schema.Literal("setSlack"),
    botId: BotId,
    previous: Schema.NullOr(SlackSource),
    slack: Schema.NullOr(SlackSource),
  }),
  Schema.Struct({ type: Schema.Literal("pauseSlack"), botId: BotId, paused: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("checkSlack"), botId: BotId }),
  Schema.Struct({ type: Schema.Literal("cancelSlackFollowUp"), botId: BotId, id: Digest }),
  Schema.Struct({ type: Schema.Literal("slackLimit"), botId: BotId, limit: SlackReviewLimit }),
  Schema.Struct({
    type: Schema.Literal("resolveSlack"),
    botId: BotId,
    topic: SlackAlert.fields.topic,
    timestamp: SlackAlert.fields.timestamp,
    done: Schema.Boolean,
  }),
]);

export const BotProjectInput = Schema.Struct({ botId: BotId });
export const BotProjectItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  updatedAt: IsoDateTime,
  start: Schema.NullOr(Schema.String),
  target: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  candidate: Schema.NullOr(Schema.String),
  preview: Schema.optionalKey(
    Schema.Struct({
      summary: Schema.String,
      nextTask: Schema.NullOr(Schema.String),
      completed: Schema.Number,
      total: Schema.Number,
      epic: Schema.NullOr(Schema.String),
      assignees: Schema.Array(Schema.String),
      comments: Schema.Number,
      values: Schema.optionalKey(
        Schema.Record(
          Schema.String,
          Schema.Union([Schema.String, Schema.Number, Schema.Array(Schema.String)]),
        ),
      ),
    }),
  ),
  issue: Schema.NullOr(BotIssue),
});
export type BotProjectItem = typeof BotProjectItem.Type;
export const BotProject = Schema.Struct({
  catalog: Schema.optionalKey(Schema.NullOr(BoardCatalog)),
  statuses: Schema.optionalKey(Schema.Array(BoardStatus)),
  canUpdate: Schema.optionalKey(Schema.Boolean),
  title: Schema.String,
  items: Schema.Array(BotProjectItem),
  truncated: Schema.Boolean,
});
export type BotProject = typeof BotProject.Type;

export const botIssueUrl = (issue: Pick<BotIssue, "repository" | "number">) =>
  `https://github.com/${issue.repository}/issues/${issue.number}`;

export const BotDocument = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{10,160}$/)),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(180)),
});
export type BotDocument = typeof BotDocument.Type;
export const botDocumentUrl = (address: string, id: string) =>
  `https://docs.google.com/document/d/${encodeURIComponent(id)}/edit?authuser=${encodeURIComponent(address)}`;

const GmailEvidence = Schema.Struct({
  kind: Schema.Literal("gmail"),
  address: BotGmailAddress,
  messageId: GmailMessageId,
  subject: Schema.String.check(Schema.isMaxLength(200)),
  documents: Schema.optionalKey(Schema.NonEmptyArray(BotDocument).check(Schema.isMaxLength(2))),
  at: IsoDateTime,
});
const ProjectRef = { environmentId: EnvironmentId, projectId: ProjectId };
const SourceLabel = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
export const BotProjectSource = Schema.Struct({
  ...ProjectRef,
  name: SourceLabel,
  machine: SourceLabel,
});
export type BotProjectSource = typeof BotProjectSource.Type;
const ThreadSource = {
  threadId: ThreadId,
  title: Schema.String.check(Schema.isMaxLength(220)),
  at: IsoDateTime,
};
export const BotEvidence = Schema.Union([
  GmailEvidence,
  Schema.Struct({
    kind: Schema.Literal("slack"),
    url: SlackAlert.fields.url,
    title: SlackAlert.fields.title,
    at: IsoDateTime,
  }),
  Schema.Struct({ kind: Schema.Literal("thread"), ...ProjectRef, ...ThreadSource }),
  Schema.Struct({
    kind: Schema.Literal("issue"),
    repository: BotIssue.fields.repository,
    number: PositiveInt,
    title: BotProjectItem.fields.title.check(Schema.isMaxLength(512)),
    at: IsoDateTime,
  }),
]);
export type BotEvidence = typeof BotEvidence.Type;
export const BotThreadExcerpt = Schema.Struct({
  ...ThreadSource,
  issues: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(320))).check(
    Schema.isMaxLength(10),
  ),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(900)),
});
export type BotThreadExcerpt = typeof BotThreadExcerpt.Type;
export const BotProjectExcerpts = Schema.NonEmptyArray(
  Schema.Struct({
    ...ProjectRef,
    threads: Schema.Array(BotThreadExcerpt).check(Schema.isMaxLength(6)),
  }),
).check(Schema.isMaxLength(4));
export type BotProjectExcerpts = typeof BotProjectExcerpts.Type;

export const botMailUrl = (address: string, messageId: string) =>
  `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(address)}#all/${messageId}`;

const InsightRef = { topic: Digest, version: Digest };
export const BotInsight = Schema.Struct({
  ...InsightRef,
  at: IsoDateTime,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(150)),
  action: TrimmedNonEmptyString.check(Schema.isMaxLength(550)),
  evidence: Schema.NonEmptyArray(BotEvidence).check(Schema.isMaxLength(5)),
  done: Schema.Boolean,
});
export type BotInsight = typeof BotInsight.Type;

const ReviewSettings = {
  modelSelection: ModelSelection,
  locale: Schema.String.check(Schema.isPattern(/^[a-zA-Z-]{2,20}$/)),
  limit: SlackReviewLimit,
};
export const BotComparisonConfig = Schema.Struct({
  ...ReviewSettings,
  kind: Schema.Literal("project"),
  approvalId: BotId,
  boardId: Schema.optionalKey(Digest),
  includeSlack: Schema.optionalKey(Schema.Boolean),
  githubProject: GitHubProjectUrl,
  accounts: Schema.Union([Schema.Tuple([]), BotGmailAddresses]).check(Schema.isMaxLength(8)),
  projects: Schema.Array(BotProjectSource).check(
    Schema.isMaxLength(4),
    Schema.makeFilter((projects) =>
      projects.every(
        (p, i) =>
          projects.findIndex(
            (q) => q.environmentId === p.environmentId && q.projectId === p.projectId,
          ) === i,
      ),
    ),
  ),
});
export type BotComparisonConfig = typeof BotComparisonConfig.Type;
export const BotWatchConfig = Schema.Union([
  Schema.Struct({ ...ReviewSettings, kind: Schema.Literal("gmail"), accounts: BotGmailAddresses }),
  BotComparisonConfig,
]);
export type BotWatchConfig = typeof BotWatchConfig.Type;
const WatchRef = { botId: BotId, watchId: BotId };
export const BotMailHistoryInput = Schema.Struct({
  ...WatchRef,
  accounts: Schema.optionalKey(Schema.Array(BotGmailAddress)),
});
const MailRef = {
  messageId: GmailMessageId,
  receivedAt: Schema.Int,
};
export const BotMailReview = Schema.Struct({
  type: Schema.Literal("review"),
  at: Schema.Int,
  mailbox: Schema.Int,
  manual: Schema.Boolean,
  tokens: Schema.Int,
  items: Schema.Array(
    Schema.Struct({
      ...MailRef,
      outcome: Schema.Literals([
        "alert",
        "follow-up",
        "skipped",
        "invalid",
        "limit",
        "retry",
        "expired",
        "superseded",
        "filtered",
        "sensitive",
        "failed",
      ]),
      dueAt: Schema.optionalKey(Schema.Int),
    }),
  ).check(Schema.isMaxLength(12)),
});
export type BotMailReview = typeof BotMailReview.Type;
export const BotMailHistory = Schema.Struct({
  waitingCount: Schema.Int,
  waiting: Schema.Array(Schema.Struct({ ...MailRef, mailbox: Schema.Int })).check(
    Schema.isMaxLength(12),
  ),
  reviews: Schema.Array(BotMailReview).check(Schema.isMaxLength(20)),
});
export const BotWatchCommand = Schema.Union([
  Schema.Struct({ type: Schema.Literal("start"), botId: BotId, config: BotWatchConfig }),
  Schema.Struct({
    type: Schema.Literal("threads"),
    ...WatchRef,
    digest: Digest,
    sources: Schema.optionalKey(BotProjectExcerpts),
  }),
  Schema.Struct({ type: Schema.Literal("stop"), ...WatchRef }),
  Schema.Struct({ type: Schema.Literal("pause"), ...WatchRef, paused: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("review"), ...WatchRef }),
  Schema.Struct({ type: Schema.Literal("recordInputs"), ...WatchRef, enabled: Schema.Boolean }),
  Schema.Struct({
    type: Schema.Literal("uniiinc"),
    ...WatchRef,
    address: BotGmailAddress,
    enabled: Schema.Boolean,
  }),
  Schema.Struct({ ...DriveChange, ...WatchRef }),
  Schema.Struct({ type: Schema.Literal("cancelFollowUp"), ...WatchRef, id: Digest }),
  Schema.Struct({
    type: Schema.Literal("resolve"),
    ...WatchRef,
    ...InsightRef,
    done: Schema.Boolean,
  }),
]);
export type BotWatchCommand = typeof BotWatchCommand.Type;
export const BotWatchInput = Schema.Struct({
  botId: Schema.optionalKey(BotId),
  boardId: Schema.optionalKey(Digest),
});
export const BotWatchStatus = Schema.Struct({
  boardId: Schema.optionalKey(Digest),
  ...WatchRef,
  status: Schema.Literals([
    "watching",
    "checking",
    "paused",
    "sources",
    "access",
    "scope",
    "gmail",
    "analysis",
    "failed",
  ]),
  pending: Schema.Int,
  latest: Schema.NullOr(IsoDateTime),
  feed: Schema.optionalKey(Schema.Struct({ digest: Schema.NullOr(Digest) })),
  details: Schema.optionalKey(
    Schema.Struct({
      config: BotWatchConfig,
      drive: Schema.optionalKey(BotDrive),
      driveUnavailable: Schema.optionalKey(Schema.Array(BotGmailAddress)),
      syncedAt: Schema.optionalKey(IsoDateTime),
      threadCount: Schema.optionalKey(Schema.Int),
      checkedAt: Schema.NullOr(IsoDateTime),
      alerts: Schema.Array(BotInsight),
      followUps,
      waiting: Schema.Int,
      recordInputs: Schema.optionalKey(Schema.Boolean),
      uniiinc: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            address: BotGmailAddress,
            status: Schema.Literals(["off", "signIn", "active", "unavailable"]),
          }),
        ),
      ),
      full: Schema.Boolean,
      automatic: Schema.Int,
      tokens: Schema.Int,
      unavailable: Schema.Array(BotGmailAddress),
    }),
  ),
});
export type BotWatchStatus = typeof BotWatchStatus.Type;
export const BotWatchList = Schema.Array(BotWatchStatus);

export const BotOpenInput = Schema.Struct({
  boardId: Schema.optionalKey(Digest),
  commandId: CommandId,
  botId: BotId,
  itemId: Schema.optionalKey(TrimmedNonEmptyString),
  insight: Schema.optionalKey(Schema.Struct({ watchId: BotId, ...InsightRef })),
  slackAppTopic: Schema.optionalKey(SlackAppTopic),
  slackTopic: Schema.optionalKey(SlackAlert.fields.topic),
  slackTimestamp: Schema.optionalKey(SlackAlert.fields.timestamp),
  modelSelection: ModelSelection,
  runtimeMode: Schema.optionalKey(RuntimeMode),
  request: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(5000))),
});
export const BotThread = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
});

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  reason: Schema.Literals([
    "configuration",
    "status",
    "conflict",
    "missing",
    "access",
    "project",
    "thread",
    "closed",
    "busy",
    "scope",
    "slack",
    "gmail",
    "drive",
    "analysis",
    "watch",
  ]),
}) {
  // Keep local diagnostics off the wire. A schema failure can contain the entire settings file.
  static wrap(reason: BotError["reason"]) {
    return (cause: unknown) => {
      const error = new BotError({ reason });
      error.cause = cause;
      return error;
    };
  }
  override get message() {
    switch (this.reason) {
      case "configuration":
        return "Could not read or save the local bot settings. Check personal-bots.json.";
      case "conflict":
        return "The board changed. Refresh and check the current status before trying again.";
      case "status":
        return "Could not change the GitHub Project status. Check project write access on this server and refresh.";
      case "missing":
        return "This bot or project item is no longer available. Refresh the list.";
      case "access":
        return "Could not read GitHub Projects. Check gh auth status and read:project access on this server.";
      case "project":
        return "Could not open the bot's project. Check the folder on this server.";
      case "thread":
        return "Could not start the bot thread. Check the selected provider and project.";
      case "closed":
        return "Only open issues can start reviews.";
      case "busy":
        return "A review is already running. Open its thread to see progress.";
      case "scope":
        return "The bot's source or workspace changed. Start a separate conversation.";
      case "slack":
        return "Could not read Slack. Check the selected local Codex connection and channel access.";
      case "gmail":
        return "Check the Gmail accounts connected to this Codex instance and try again.";
      case "drive":
        return "Check Google Drive for this Gmail address in Codex, then select it again in the bot.";
      case "watch":
        return "Check the selected sources and local Codex model. Refresh if this watch changed.";
      case "analysis":
        return "Could not review Slack updates. Check the selected Codex model.";
    }
  }
}
