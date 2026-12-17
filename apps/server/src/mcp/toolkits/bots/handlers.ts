import {
  type BotError,
  canonicalJsonDigest,
  isBotThread,
  botGmailAddresses,
  OrchestratorMcpFailure,
  slackSelection,
  slackTargets,
  type SlackSource,
  DEFAULT_SLACK_REVIEW_LIMIT,
} from "@t3tools/contracts";
import { findBoardView, projectViewItems } from "@t3tools/shared/boardViews";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { PersonalBots } from "../../../bots/PersonalBots.ts";
import { assertNotLinked } from "../../linkOrigin.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { assertBroadestAccess, type Caller } from "../../threadAccess.ts";
import { BotToolkit, type WatchSource } from "./tools.ts";

function slackSource(slack: typeof WatchSource.Type): SlackSource {
  return {
    ...(typeof slack.target === "string" ? { target: slack.target } : slackSelection(slack.target)),
    modelSelection: { instanceId: slack.instanceId, model: slack.model },
    locale: slack.locale ?? "en",
    reviewLimit: slack.reviewLimit ?? 0,
  };
}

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

const first = <A>(stream: Stream.Stream<A, BotError>) =>
  Stream.runHead(stream).pipe(
    Effect.mapError(failure),
    Effect.flatMap(
      Option.match({
        onSome: Effect.succeed,
        onNone: () =>
          Effect.fail(
            new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "The board is unavailable.",
            }),
          ),
      }),
    ),
  );

const boardAccessDenied = () =>
  new OrchestratorMcpFailure({
    code: "capability_denied",
    message:
      "Use a board this bot participates in. Manage board membership from a personal thread.",
  });

const boardDirectory = Effect.fn("BotToolkit.boardDirectory")(function* (
  service: PersonalBots["Service"],
  caller: Caller,
) {
  const directory = yield* first(service.boards.directory);
  const thread = caller.caller;
  if (!thread || !isBotThread(thread.id)) return directory;
  if (thread.archivedAt || caller.scope.thread?.subagent) return yield* boardAccessDenied();
  const { profiles, threads } = yield* service
    .list({ threadId: thread.id })
    .pipe(Effect.mapError(failure));
  const binding = threads.find((t) => t.threadId === thread.id);
  if (!binding || !profiles.some((p) => p.id === binding.botId && !p.archived))
    return yield* boardAccessDenied();
  const boards = directory.boards.filter(
    (board) =>
      !board.archived &&
      (!binding.boardId || board.id === binding.boardId) &&
      board.botIds.includes(binding.botId),
  );
  const ids = new Set(boards.flatMap((board) => board.botIds));
  return { boards, bots: directory.bots.filter((bot) => ids.has(bot.id)) };
});

export const layer = McpToolAccess.toLayer(BotToolkit, {
  t3_board_list: McpToolAccess.actsAsCaller(({ archived }, caller) =>
    Effect.gen(function* () {
      const service = yield* personalBots(caller);
      const data = yield* boardDirectory(service, caller);
      return {
        ...data,
        boards: data.boards.filter((b) => archived === undefined || !!b.archived === archived),
      };
    }),
  ),
  t3_board_read: McpToolAccess.actsAsCaller(({ boardId, view, offset = 0 }, caller) =>
    Effect.gen(function* () {
      const service = yield* personalBots(caller);
      const directory = yield* boardDirectory(service, caller);
      const board = directory.boards.find((entry) => entry.id === boardId);
      if (!board) return yield* boardAccessDenied();
      const project = yield* first(service.boards.observe({ boardId }));
      const currentView = view && findBoardView(project, board, view);
      if (view && !currentView)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Choose an existing view by ID or unique name.",
        });
      const matches =
        currentView && currentView.filter
          ? yield* service.boards
              .match({ boardId, filter: currentView.filter })
              .pipe(Effect.mapError(failure))
          : null;
      const items = currentView ? projectViewItems(project, currentView, matches) : project.items;
      const end = offset + 50;
      return {
        ...project,
        ...(currentView
          ? {
              currentView,
              ...(currentView.id.startsWith("local-")
                ? { revision: canonicalJsonDigest(currentView) }
                : {}),
            }
          : {}),
        items: items.slice(offset, end),
        truncated: project.truncated || !!matches?.truncated,
        nextOffset: end < items.length ? end : null,
      };
    }),
  ),
  t3_board_change: McpToolAccess.actsAsCaller(({ change }, caller) =>
    Effect.gen(function* () {
      const { boards } = yield* personalBots(caller);
      yield* assertBroadestAccess(caller, "manage boards");
      if (caller.caller && isBotThread(caller.caller.id)) return yield* boardAccessDenied();
      return yield* boards.change(change).pipe(Effect.mapError(failure));
    }),
  ),
  t3_bot_list: McpToolAccess.actsAsCaller((input, caller) =>
    Effect.gen(function* () {
      const service = yield* personalBots(caller);
      const { profiles } = yield* service.list({}).pipe(Effect.mapError(failure));
      const { boards } = yield* first(service.boards.directory);
      const members = new Set(boards.flatMap((board) => (board.archived ? [] : board.botIds)));
      return {
        bots: profiles
          .filter((bot) => input.archived === undefined || !!bot.archived === input.archived)
          .map(({ id, name, archived, gmail, slack }) => ({
            botId: id,
            name,
            archived: archived ?? false,
            gmailAccountCount: botGmailAddresses(gmail).length,
            hasGitHubProject: members.has(id),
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
  t3_bot_slack_watch: McpToolAccess.actsAsCaller(({ botId, slack, previousTargets }, caller) =>
    Effect.gen(function* () {
      const service = yield* personalBots(caller);
      yield* assertBroadestAccess(caller, "manage a Slack watch");
      if (caller.caller && isBotThread(caller.caller.id))
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Manage Slack watches from a personal thread.",
        });
      const { profiles } = yield* service.list({}).pipe(Effect.mapError(failure));
      const bot = profiles.find((entry) => entry.id === botId && !entry.archived);
      if (!bot)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Select an active bot.",
        });
      const previous = bot.slack ?? null;
      const source = slack === undefined ? previous : slack && slackSource(slack);
      if (slack !== undefined) {
        if (!Equal.equals(previousTargets ?? [], previous ? slackTargets(previous) : []))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Read this watch again and pass its current targets before changing sources.",
          });
        yield* service
          .change({ type: "setSlack", botId, previous, slack: source })
          .pipe(Effect.mapError(failure));
      }
      return {
        botId,
        targets: source ? slackTargets(source) : [],
        paused: !!source && !!bot.slackPaused,
        slack: source
          ? {
              ...source.modelSelection,
              locale: source.locale,
              reviewLimit: source.reviewLimit ?? DEFAULT_SLACK_REVIEW_LIMIT,
              target: source.additionalChannels
                ? ([source.target, ...source.additionalChannels] as const)
                : source.target,
            }
          : null,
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
          ...(slack ? { slack: slackSource(slack) } : {}),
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
