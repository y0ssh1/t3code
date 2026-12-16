import * as Schema from "effect/Schema";
import { CommandId, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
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

export const BotOpenInput = Schema.Struct({
  commandId: CommandId,
  botId: BotId,
  modelSelection: ModelSelection,
  request: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(5000))),
});
export const BotThread = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
});

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  reason: Schema.Literals(["configuration", "missing", "project", "thread", "busy", "scope"]),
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
      case "project":
        return "Could not open the bot's project. Check the folder on this server.";
      case "thread":
        return "Could not start the bot thread. Check the selected provider and project.";
      case "busy":
        return "A review is already running. Open its thread to see progress.";
      case "scope":
        return "The bot's source or workspace changed. Start a separate conversation.";
    }
  }
}
