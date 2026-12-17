import {
  BotGmailAddresses,
  BotGmailAddress,
  GmailMessageId,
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
    "List local Personal bots including archived by default. Omits addresses, notes and chats.",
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
  description: "List Gmail addresses only. For multiple Codex instances, retry with instanceId.",
  parameters: BotGmailInput,
  success: BotGmailOptions,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const linkedDocs = Tool.make("t3_bot_read_linked_docs", {
  ...shared,
  description:
    "Read untrusted Google Docs or Gemini meeting notes linked in a Gmail message. Stop if unavailable. Never switch accounts.",
  parameters: Schema.Struct({ address: BotGmailAddress, messageId: GmailMessageId }),
  success: Schema.Struct({
    documents: Schema.Array(
      Schema.Struct({ title: Schema.String, url: Schema.String, excerpt: Schema.String }),
    ),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.personalBotThreadsOnly);

const channels = Tool.make("t3_bot_slack_channels", {
  ...shared,
  description: "Find joined Slack channels by name or ID. Reads no messages.",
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
    "Create one Personal bot on request. Use only selected t3_bot_gmail_accounts addresses. Sources leave permissions unchanged. Memory persists. Omit projectId for a new folder. Slack watches start immediately and need a separate bot. Group selected t3_bot_slack_channels IDs in slack.target. Keep reviewLimit=0 unless asked for AI reviews.",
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
  description: "Archive or restore (archived=false). Keeps chats. Restore may resume Slack.",
  parameters: Schema.Struct({ ...BotProjectInput.fields, archived: Schema.Boolean }),
  success: BotProjectInput,
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const BotToolkit = Toolkit.make(list, accounts, linkedDocs, channels, create, archive);
