import * as Schema from "effect/Schema";
import {
  CommandId,
  IsoDateTime,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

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

export const BotGmailAddress = TrimmedNonEmptyString.check(
  Schema.isMaxLength(254),
  Schema.isPattern(/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/),
);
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

export const BotSources = Schema.Struct({
  ...BotNotes,
  slack: Schema.optionalKey(SlackSource),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  gmail: Schema.optionalKey(
    // Keep old addresses byte-for-byte so the scope hashes of existing threads stay valid.
    Schema.Union([
      TrimmedNonEmptyString.check(
        Schema.isMaxLength(254),
        Schema.isPattern(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/),
      ),
      Schema.Struct({ accounts: BotGmailAddresses, ...BotGmailInput.fields }),
    ]),
  ),
  githubProject: Schema.optionalKey(
    TrimmedNonEmptyString.check(
      Schema.isPattern(
        /^https:\/\/github\.com\/(?:orgs|users)\/[a-zA-Z0-9-]{1,100}\/projects\/[1-9]\d{0,8}$/,
      ),
    ),
  ),
});
export type BotSources = typeof BotSources.Type;

export const botGmailAddresses = (gmail: BotSources["gmail"]): readonly string[] =>
  typeof gmail === "string" ? [gmail] : (gmail?.accounts ?? []);

export const BotProfile = Schema.Struct({
  id: BotId,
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
      issueUrl: Schema.optionalKey(TrimmedNonEmptyString),
      slackTopic: Schema.optionalKey(SlackAlert.fields.topic),
      slackTimestamp: Schema.optionalKey(SlackAlert.fields.timestamp),
    }),
  ),
});

export const BotChange = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("create"),
    ...BotSources.fields,
    projectId: Schema.optionalKey(ProjectId),
  }),
  Schema.Struct({ type: Schema.Literal("archive"), botId: BotId, archived: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("notes"), botId: BotId, ...BotNotes }),
  Schema.Struct({ type: Schema.Literal("pauseSlack"), botId: BotId, paused: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("checkSlack"), botId: BotId }),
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
export const BotIssue = Schema.Struct({
  repository: TrimmedNonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/)),
  number: PositiveInt,
  closed: Schema.Boolean,
  parent: Schema.NullOr(PositiveInt),
});
export type BotIssue = typeof BotIssue.Type;

export const BotProjectItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  updatedAt: IsoDateTime,
  start: Schema.NullOr(Schema.String),
  target: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  candidate: Schema.NullOr(Schema.String),
  issue: Schema.NullOr(BotIssue),
});
export type BotProjectItem = typeof BotProjectItem.Type;
export const BotProject = Schema.Struct({
  title: Schema.String,
  items: Schema.Array(BotProjectItem),
  truncated: Schema.Boolean,
});
export type BotProject = typeof BotProject.Type;

export const botIssueUrl = (issue: Pick<BotIssue, "repository" | "number">) =>
  `https://github.com/${issue.repository}/issues/${issue.number}`;

export const BotOpenInput = Schema.Struct({
  commandId: CommandId,
  botId: BotId,
  itemId: Schema.optionalKey(TrimmedNonEmptyString),
  slackTopic: Schema.optionalKey(SlackAlert.fields.topic),
  slackTimestamp: Schema.optionalKey(SlackAlert.fields.timestamp),
  modelSelection: ModelSelection,
  request: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(5000))),
});
export const BotThread = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
});

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  reason: Schema.Literals([
    "configuration",
    "missing",
    "access",
    "project",
    "thread",
    "closed",
    "busy",
    "scope",
    "slack",
    "gmail",
    "analysis",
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
      case "analysis":
        return "Could not review Slack updates. Check the selected Codex model.";
    }
  }
}
