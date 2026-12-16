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

export const isBotThread = (id: ThreadId) => id.startsWith("personal-bot-");

const BotId = TrimmedNonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,64}$/));

const BotNotes = {
  purpose: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(1500))),
  memory: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(4000))),
};

export const BotSources = Schema.Struct({
  ...BotNotes,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  gmail: Schema.optionalKey(
    TrimmedNonEmptyString.check(
      Schema.isMaxLength(254),
      Schema.isPattern(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/),
    ),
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

export const BotProfile = Schema.Struct({
  id: BotId,
  archived: Schema.optionalKey(Schema.Boolean),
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
    }
  }
}
