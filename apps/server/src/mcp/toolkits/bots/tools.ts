import {
  BotGmailAddresses,
  BotGmailInput,
  BotGmailOptions,
  BotProjectInput,
  BotSources,
  OrchestratorMcpFailure,
  ProjectId,
  ProviderInstanceId,
  SlackChannelIds,
  SlackChannels,
  SlackChannelsInput,
  SlackSource,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import { PersonalBots } from "../../../bots/PersonalBots.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    PersonalBots,
  ],
};

const list = Tool.make("t3_bot_list", {
  ...shared,
  description:
    "List Personal bots on this server. Omit archived to include both active and archived bots. Omits addresses, notes and conversations.",
  parameters: Schema.Struct({ archived: Schema.optionalKey(Schema.Boolean) }),
  success: Schema.Struct({
    bots: Schema.Array(
      Schema.Struct({
        ...BotProjectInput.fields,
        name: BotSources.fields.name,
        archived: Schema.Boolean,
        gmailAccountCount: Schema.Int,
        hasGitHubProject: Schema.Boolean,
        hasSlack: Schema.Boolean,
      }),
    ),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const accounts = Tool.make("t3_bot_gmail_accounts", {
  ...shared,
  description:
    "Find connected Gmail addresses for a Personal bot without reading mail. If multiple Codex instances are listed, repeat with the chosen instanceId.",
  parameters: BotGmailInput,
  success: BotGmailOptions,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const channels = Tool.make("t3_bot_slack_channels", {
  ...shared,
  description:
    "Find joined Slack channels for a Personal bot. Optional query matches a channel name or ID. Reads no messages.",
  parameters: Schema.Struct({
    ...SlackChannelsInput.fields,
    query: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  success: SlackChannels,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const create = Tool.make("t3_bot_create", {
  ...shared,
  description:
    "Create one Personal bot when asked. Use only selected addresses from t3_bot_gmail_accounts. Sources guide future requests and do not restrict permissions. Notes persist across requests. Omit projectId for a separate folder. Slack must stand alone and starts watching immediately. For multiple channels pass only the requested IDs from t3_bot_slack_channels in one slack.target array. Leave reviewLimit at 0 unless automatic AI reviews were requested.",
  parameters: Schema.Struct({
    name: BotSources.fields.name,
    purpose: BotSources.fields.purpose,
    memory: BotSources.fields.memory,
    projectId: Schema.optionalKey(ProjectId),
    githubProject: BotSources.fields.githubProject,
    gmail: Schema.optionalKey(
      Schema.Struct({ instanceId: ProviderInstanceId, accounts: BotGmailAddresses }),
    ),
    slack: Schema.optionalKey(
      Schema.Struct({
        target: Schema.Union([SlackSource.fields.target, SlackChannelIds]),
        instanceId: ProviderInstanceId,
        model: TrimmedNonEmptyString,
        locale: Schema.optionalKey(SlackSource.fields.locale),
        reviewLimit: SlackSource.fields.reviewLimit,
      }),
    ),
  }),
  success: BotProjectInput,
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const archive = Tool.make("t3_bot_archive", {
  ...shared,
  description:
    "Archive a Personal bot or restore it with archived=false. Keeps conversations. Restoring can resume a Slack watch.",
  parameters: Schema.Struct({ ...BotProjectInput.fields, archived: Schema.Boolean }),
  success: BotProjectInput,
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const BotToolkit = Toolkit.make(list, accounts, channels, create, archive);
