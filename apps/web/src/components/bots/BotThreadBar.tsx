import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { botGmailAddresses, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { BotIcon, CalendarClockIcon, KanbanIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { T, useGT } from "gt-react";

import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const Schedule = lazy(() => import("./BotSchedule"));

export function BotThreadBar({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const allowed = useAtomValue(serverEnvironment.upsertScheduledTask.permissionAtom(environmentId));
  const { data, error } = useEnvironmentQuery(
    serverEnvironment.personalBots({ environmentId, input: { threadId } }),
  );
  const binding = data?.threads.find((t) => t.threadId === threadId);
  const bot = data?.profiles.find((b) => b.id === binding?.botId);
  const tasks = useEnvironmentQuery(
    allowed && bot && !binding?.slackTopic && !bot.archived
      ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} })
      : null,
  );
  const task = tasks.data?.tasks.find((t) => t.threadId === threadId);
  if (!bot || !binding)
    return error || data ? (
      <p className="mb-1.5 text-xs text-destructive" role="alert">
        {error ?? gt`The bot source changed. Start a new request.`}
      </p>
    ) : null;
  const issue = binding.issueUrl?.replace("https://github.com/", "").replace("/issues/", "#");
  const source = [bot.name, ...botGmailAddresses(bot.gmail), issue].filter(Boolean).join(" · ");
  return (
    <div className="mb-1 flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
      <Link
        to="/bots"
        search={{ machine: environmentId, bot: bot.id }}
        className="flex min-w-0 items-center gap-1.5 hover:text-foreground"
      >
        <BotIcon className="size-3.5 shrink-0" />
        <Tooltip>
          <TooltipTrigger render={<span className="truncate" />}>{source}</TooltipTrigger>
          <TooltipPopup>{source}</TooltipPopup>
        </Tooltip>
      </Link>
      {binding.boardId && (
        <Link
          to="/boards"
          search={{ machine: environmentId, board: binding.boardId }}
          className="flex shrink-0 items-center gap-1 hover:text-foreground"
        >
          <KanbanIcon className="size-3.5" />
          <T>Board</T>
        </Link>
      )}
      <div className="ml-auto shrink-0">
        {bot.archived ? (
          <T>Bot archived</T>
        ) : binding.slackTopic ? null : task ? (
          <Link
            to="/settings/scheduled-tasks"
            search={{ environmentId, taskId: task.id }}
            className="flex items-center gap-1 hover:text-foreground"
          >
            <CalendarClockIcon className="size-3.5" />
            {task.enabled ? gt`Scheduled` : gt`Paused`}
          </Link>
        ) : allowed ? (
          <Button variant="ghost" size="xs" disabled={!tasks.data} onClick={() => setEditing(true)}>
            <CalendarClockIcon />
            <T>Schedule a check</T>
          </Button>
        ) : null}
      </div>
      {editing && !bot.archived && (
        <Suspense fallback={null}>
          <Schedule
            environmentId={environmentId}
            threadId={threadId}
            projectId={binding.projectId}
            name={bot.name}
            issue={issue}
            onClose={() => setEditing(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
