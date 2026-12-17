import {
  type BotError,
  isBotThread,
  botGmailAddresses,
  OrchestratorMcpFailure,
  slackSelection,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { PersonalBots } from "../../../bots/PersonalBots.ts";
import { assertNotLinked } from "../../linkOrigin.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { assertBroadestAccess, type Caller } from "../../threadAccess.ts";
import { BotToolkit } from "./tools.ts";

const personalBots = Effect.fn("BotToolkit.personalBots")(function* (caller: Caller) {
  if (!caller.scope.capabilities.has("orchestration")) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "This credential cannot manage personal bots.",
    });
  }
  yield* assertNotLinked(caller, "manage personal bots");
  return yield* PersonalBots;
});

const failure = (error: BotError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "configuration" ? "orchestration_error" : "invalid_request",
    message: error.message,
  });

export const layer = McpToolAccess.toLayer(BotToolkit, {
  t3_bot_list: McpToolAccess.actsAsCaller((input, caller) =>
    Effect.gen(function* () {
      const service = yield* personalBots(caller);
      const { profiles } = yield* service.list({}).pipe(Effect.mapError(failure));
      return {
        bots: profiles
          .filter((bot) => input.archived === undefined || !!bot.archived === input.archived)
          .map(({ id, name, archived, gmail, githubProject, slack }) => ({
            botId: id,
            name,
            archived: archived ?? false,
            gmailAccountCount: botGmailAddresses(gmail).length,
            hasGitHubProject: !!githubProject,
            hasSlack: !!slack,
          })),
      };
    }),
  ),
  t3_bot_gmail_accounts: McpToolAccess.actsAsCaller((input, caller) =>
    Effect.gen(function* () {
      const service = yield* personalBots(caller);
      return yield* service.gmailAccounts(input).pipe(Effect.mapError(failure));
    }),
  ),
  t3_bot_read_linked_docs: McpToolAccess.actsAsCaller(({ address, messageId }, caller) =>
    Effect.gen(function* () {
      const service = yield* personalBots(caller);
      const thread = caller.caller;
      const origin = caller.scope.thread;
      if (!origin || origin.subagent || !thread || !isBotThread(thread.id) || thread.archivedAt)
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Open this request in the Personal bot thread that has the selected mailbox.",
        });
      return yield* service
        .readLinkedDocs({
          threadId: thread.id,
          projectId: thread.projectId,
          instanceId: origin.providerInstanceId,
          address,
          messageId,
        })
        .pipe(Effect.mapError(failure));
    }),
  ),
  t3_bot_slack_channels: McpToolAccess.actsAsCaller(({ instanceId, query }, caller) =>
    Effect.gen(function* () {
      const service = yield* personalBots(caller);
      const { channels } = yield* service
        .slackChannels({ instanceId })
        .pipe(Effect.mapError(failure));
      const filter = query?.toLowerCase().replace(/^#/, "");
      return {
        channels: filter
          ? channels.filter(
              ({ name, id }) =>
                name.toLowerCase().includes(filter) || id.toLowerCase().includes(filter),
            )
          : channels,
      };
    }),
  ),
  t3_bot_create: McpToolAccess.actsAsCaller(({ slack, ...sources }, caller) =>
    Effect.gen(function* () {
      const service = yield* personalBots(caller);
      if (slack) yield* assertBroadestAccess(caller, "start a Slack watch");
      return yield* service
        .change({
          type: "create",
          ...sources,
          ...(slack
            ? {
                slack: {
                  ...(typeof slack.target === "string"
                    ? { target: slack.target }
                    : slackSelection(slack.target)),
                  modelSelection: { instanceId: slack.instanceId, model: slack.model },
                  locale: slack.locale ?? "en",
                  reviewLimit: slack.reviewLimit ?? 0,
                },
              }
            : {}),
        })
        .pipe(Effect.mapError(failure));
    }),
  ),
  t3_bot_archive: McpToolAccess.actsAsCaller((input, caller) =>
    Effect.gen(function* () {
      const service = yield* personalBots(caller);
      if (!input.archived) {
        const { profiles } = yield* service.list({}).pipe(Effect.mapError(failure));
        if (profiles.find((bot) => bot.id === input.botId)?.slack)
          yield* assertBroadestAccess(caller, "resume a Slack watch");
      }
      return yield* service.change({ type: "archive", ...input }).pipe(Effect.mapError(failure));
    }),
  ),
});
