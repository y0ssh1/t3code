import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  botMailUrl,
  botDocumentUrl,
  botIssueUrl,
  type BotProfile,
  type BotList,
  type BotInsight,
  type BotWatchCommand,
  type BotWatchConfig,
  type ModelSelection,
  type EnvironmentId,
  type BotOpenInput,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ExternalLinkIcon,
  FileTextIcon,
  HistoryIcon,
  MailIcon,
  MessageSquareIcon,
  CircleDotIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RadioIcon,
  RefreshCwIcon,
  Undo2Icon,
} from "lucide-react";
import { useState } from "react";
import { useOpenLink } from "~/browser/useOpenLink";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { FollowUps } from "./FollowUps";
import { MailHistoryDialog } from "./MailHistoryDialog";
import { DriveButton } from "./DriveButton";
import { Badge } from "../ui/badge";
import { Button, InlineButton } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogPopup,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { useProjectGrant } from "./ProjectFeed";
import { WatchSetup } from "./WatchSetup";

export function WatchInbox({
  bot,
  supportsDrive,
  boardId,
  mailOnly,
  environmentId,
  threads,
  disabled,
  canOpen,
  onOpen,
}: {
  bot: BotProfile;
  supportsDrive: boolean;
  boardId?: string;
  mailOnly?: boolean;
  environmentId: EnvironmentId;
  threads: typeof BotList.Type.threads;
  disabled: boolean;
  canOpen: boolean;
  onOpen: (ref: NonNullable<typeof BotOpenInput.Type.insight>, model: ModelSelection) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const project = !mailOnly && bot.githubProject;
  const navigate = useNavigate();
  const allowed = useAtomValue(serverEnvironment.changeBotWatch.permissionAtom(environmentId));
  const query = useEnvironmentQuery(
    allowed
      ? serverEnvironment.botWatches({
          environmentId,
          input: { botId: bot.id, ...(boardId ? { boardId } : {}) },
        })
      : null,
  );
  const change = useAtomCommand(serverEnvironment.changeBotWatch);
  const [grant, setGrant] = useProjectGrant(environmentId, bot.id, boardId);
  const [dialog, setDialog] = useState<"setup" | "compare" | "stop" | "history" | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const busy = disabled || pending;
  const show = (value: typeof dialog) => {
    setError(undefined);
    setDialog(value);
  };
  const submit = async (input: BotWatchCommand) => {
    if (!allowed || busy) return;
    setPending(true);
    setError(undefined);
    const result = await change({ environmentId, input });
    setPending(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setError(String(squashAtomCommandFailure(result)));
      return;
    }
    if (input.type === "start" && input.config.kind === "project") {
      const [first, ...rest] = input.config.projects;
      if (first) setGrant({ watchId: input.config.approvalId, projects: [first, ...rest] });
    }
    if (input.type === "stop" && grant?.watchId === input.watchId) setGrant(null);
    if (input.type !== "recordInputs") setDialog(null);
  };
  const watch = query.data?.find((w) => !mailOnly || w.details?.config.kind === "gmail");
  const details = watch?.details;
  if (!allowed) return null;
  if (query.error)
    return (
      <p className="text-sm text-destructive" role="alert">
        {query.error}
      </p>
    );
  if (!query.data)
    return (
      <p className="text-sm text-muted-foreground">
        <T>Loading…</T>
      </p>
    );
  if (!watch || !details) {
    const choose = (kind: "setup" | "compare") => {
      if (!boardId)
        void navigate({
          to: "/bots",
          search: { machine: environmentId, bot: bot.id },
          replace: true,
        });
      show(kind);
    };
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 border-y border-border/70 py-4">
        <div className="space-y-1 text-sm">
          <h3 className="flex items-center gap-2 font-medium">
            {mailOnly ? (
              <>
                <MailIcon className="size-4" />
                <T>Gmail</T>
              </>
            ) : (
              <T>Not watching</T>
            )}
          </h3>
          <p className="text-xs text-muted-foreground">
            {boardId ? (
              <T>Choose what this bot checks and how often it can review issues.</T>
            ) : project ? (
              <T>Check for gaps between issues, T3 conversations and email.</T>
            ) : (
              <T>Get suggestions when new mail needs your attention.</T>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!boardId && bot.gmail && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => choose("setup")}>
              <PlusIcon />
              <T>Watch Gmail</T>
            </Button>
          )}
          {project && (
            <Button size="sm" disabled={busy} onClick={() => choose("compare")}>
              <RadioIcon />
              <T>Watch project</T>
            </Button>
          )}
        </div>
        {(dialog === "setup" || dialog === "compare") && (
          <WatchSetup
            comparison={dialog === "compare"}
            boardId={boardId}
            bot={bot}
            environmentId={environmentId}
            busy={busy}
            error={error}
            onClose={() => show(null)}
            onStart={(config) => void submit({ type: "start", botId: bot.id, config })}
          />
        )}
      </section>
    );
  }
  const active = details.alerts.filter((a) => !a.done);
  const done = details.alerts.filter((a) => a.done);
  const paused = watch.status === "paused";
  const checking = watch.status === "checking";
  const { config } = details;
  const hasHistory = config.kind === "gmail" && details.recordInputs !== undefined;
  const ref = { watchId: watch.watchId, botId: watch.botId };
  const clock = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    day: "numeric",
  });
  const number = new Intl.NumberFormat(locale);
  const waiting = watch.status === "sources";
  const issue =
    watch.status === "access"
      ? gt`Check GitHub Project access on this server.`
      : watch.status === "gmail"
        ? gt`Check the connection for the unavailable Gmail accounts.`
        : watch.status === "analysis" || watch.status === "failed"
          ? gt`Check your local Codex model and connection. The bot will retry.`
          : watch.status === "scope"
            ? gt`The sources have changed. Stop this watch and select them again.`
            : null;
  const disabledReview = busy || checking || paused || waiting;
  const row = (alert: BotInsight) => {
    const linked = threads.some(
      (t) => t.insightTopic === alert.topic && t.insightVersion === alert.version,
    );
    const item = { ...ref, topic: alert.topic, version: alert.version };
    return (
      <WatchFinding
        key={alert.topic}
        alert={alert}
        linked={linked}
        config={config}
        canOpen={canOpen}
        busy={busy}
        onOpen={() => onOpen(item, config.modelSelection)}
        onResolve={() => void submit({ type: "resolve", ...item, done: !alert.done })}
      />
    );
  };
  return (
    <section className="min-w-0 space-y-4">
      <div className="space-y-3 border-y border-border/70 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            {config.kind !== "project" && <MailIcon className="size-4" aria-label={gt`Gmail`} />}
            <Badge variant={paused || waiting ? "secondary" : issue ? "warning" : "success"}>
              {paused
                ? gt`Paused`
                : waiting
                  ? gt`Waiting for T3`
                  : issue
                    ? gt`Needs attention`
                    : checking
                      ? gt`Checking…`
                      : gt`Active`}
            </Badge>
            <span className="font-medium wrap-anywhere">
              {config.kind === "project" ? gt`Project review` : config.accounts.join(" · ")}
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {supportsDrive && !bot.gmail && config.kind === "project" && (
              <DriveButton
                {...ref}
                environmentId={environmentId}
                instanceId={config.modelSelection.instanceId}
                addresses={config.accounts}
                current={details.drive}
                disabled={busy}
              />
            )}
            {!paused && (
              <Button
                size="sm"
                variant="ghost"
                disabled={disabledReview}
                title={gt`Review one batch with AI outside the automatic limit.`}
                onClick={() => void submit({ type: "review", ...ref })}
              >
                <RefreshCwIcon />
                <T>Review now with AI</T>
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void submit({ type: "pause", ...ref, paused: !paused })}
            >
              {paused ? <PlayIcon /> : <PauseIcon />}
              {paused ? gt`Resume` : gt`Pause`}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => show("stop")}>
              <T>Stop watching</T>
            </Button>
          </div>
        </div>
        {config.kind === "project" && (
          <div className="space-y-1 text-xs text-muted-foreground wrap-anywhere">
            {config.projects.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <MessageSquareIcon className="size-3.5 shrink-0" />
                {config.projects.map((p) => `${p.name} (${p.machine})`).join(" · ")}
              </div>
            )}
            {config.includeSlack && (
              <span>
                <T>Slack</T>
              </span>
            )}
            {(!bot.slack || !!config.accounts.length) && (
              <div className="flex flex-wrap items-center gap-x-1.5">
                <MailIcon className="size-3.5 shrink-0" />
                {config.accounts.join(" · ") || gt`No email selected`}
              </div>
            )}
            {waiting && (
              <p role="status">
                <T>Keep the client that started this watch connected to all selected projects.</T>
              </p>
            )}
            {details.syncedAt && (
              <p>{gt`T3 threads · ${{ count: details.threadCount ?? 0 }} · Synced ${{ time: clock.format(Date.parse(details.syncedAt)) }}`}</p>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {details.checkedAt && (
            <span>{gt`Last checked ${{ time: clock.format(Date.parse(details.checkedAt)) }}`}</span>
          )}
          <span>{config.modelSelection.model}</span>
          <span>
            {config.limit
              ? gt`${{ used: details.automatic }} of ${{ limit: config.limit }} automatic reviews · 24h`
              : gt`Manual only`}
          </span>
          {details.tokens > 0 && (
            <span>{gt`${{ count: number.format(details.tokens) }} tokens`}</span>
          )}
          {details.waiting > 0 &&
            (hasHistory ? (
              <InlineButton aria-haspopup="dialog" onClick={() => show("history")}>
                {gt`Waiting for review · ${{ count: details.waiting }}`}
              </InlineButton>
            ) : (
              <span>{gt`Waiting for review · ${{ count: details.waiting }}`}</span>
            ))}
          {hasHistory && (
            <InlineButton tone="muted" aria-haspopup="dialog" onClick={() => show("history")}>
              <HistoryIcon className="mr-1 size-3.5" />
              <T>Review history</T>
            </InlineButton>
          )}
          {details.recordInputs && (
            <span>
              <T>Saving review inputs</T>
            </span>
          )}
        </div>
        {!!details.driveUnavailable?.length && (
          <p role="status" className="text-xs text-muted-foreground wrap-anywhere">
            <T>Some linked documents could not be read. Check Drive access.</T>{" "}
            {details.driveUnavailable.join(", ")}
          </p>
        )}
        {details.full && (
          <p role="alert" className="text-xs text-muted-foreground">
            <T>A mailbox queue is full. Review waiting messages to continue checking it.</T>
          </p>
        )}
        {issue && (
          <p role="alert" className="text-xs text-destructive wrap-anywhere">
            {issue} {details.unavailable.join(", ")}
          </p>
        )}
        {!dialog && error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      <div>
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <T>Needs attention</T>
          <Badge variant="secondary">{active.length}</Badge>
        </h3>
        {active.length ? (
          <div className="divide-y divide-border/60">{active.map(row)}</div>
        ) : (
          <p className="py-4 text-sm text-muted-foreground">
            {config.kind === "project"
              ? gt`Suggested changes and discrepancies will appear here with their sources.`
              : paused
                ? gt`When you resume, only new messages will be checked.`
                : gt`New requests that need a response will appear here. Open a thread to work on one.`}
          </p>
        )}
      </div>
      <FollowUps
        items={details.followUps}
        disabled={busy}
        cancel={(id) => void submit({ type: "cancelFollowUp", ...ref, id })}
      />
      {done.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm text-muted-foreground">
            <T>Handled</T> ({done.length})
          </summary>
          <div className="divide-y divide-border/60">{done.map(row)}</div>
        </details>
      )}
      {dialog === "history" && hasHistory && (
        <MailHistoryDialog
          {...ref}
          environmentId={environmentId}
          accounts={config.accounts}
          recording={!!details.recordInputs}
          busy={busy}
          error={error}
          onChange={(enabled) => void submit({ type: "recordInputs", ...ref, enabled })}
          onClose={() => show(null)}
        />
      )}
      {dialog === "stop" && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) show(null);
          }}
        >
          <DialogPopup className="max-w-md">
            <DialogHeader>
              <DialogTitle>
                <T>Stop watching?</T>
              </DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <p className="text-sm">
                {hasHistory ? (
                  <T>
                    This clears the queue, findings, review history and saved inputs. Your mail and
                    T3 threads stay intact.
                  </T>
                ) : (
                  <T>
                    This clears these findings and the review queue. Your sources and T3 threads
                    stay intact. You can start again with different sources.
                  </T>
                )}
              </p>
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => show(null)}>
                <T>Cancel</T>
              </Button>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void submit({ type: "stop", ...ref })}
              >
                <T>Stop watching</T>
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </section>
  );
}

export function WatchFinding({
  alert,
  linked,
  config,
  canOpen,
  busy,
  onOpen,
  onResolve,
}: {
  alert: BotInsight;
  linked: boolean;
  config: BotWatchConfig;
  canOpen: boolean;
  busy: boolean;
  onOpen: () => void;
  onResolve: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const openLink = useOpenLink(null);
  const clock = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    day: "numeric",
  });
  return (
    <article className="min-w-0 space-y-2 py-4">
      <h4 className="font-medium wrap-anywhere">{alert.title}</h4>
      <p className="text-sm leading-relaxed text-muted-foreground wrap-anywhere">{alert.action}</p>
      {alert.evidence.map((e) => {
        const linkClass =
          "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-0.5 text-xs text-muted-foreground hover:text-foreground hover:underline";
        const at = <time dateTime={e.at}>{clock.format(Date.parse(e.at))}</time>;
        if (e.kind === "thread") {
          const project =
            config.kind === "project"
              ? config.projects.find(
                  (p) => p.environmentId === e.environmentId && p.projectId === e.projectId,
                )
              : undefined;
          const target = scopeThreadRef(e.environmentId, e.threadId);
          return (
            <Link
              key={`${e.environmentId}:${e.threadId}`}
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(target)}
              className={linkClass}
            >
              <MessageSquareIcon className="size-3.5" />
              {project && <span className="truncate">{project.name}</span>}
              <span className="min-w-0 truncate">{e.title}</span>
              {at}
              <ArrowUpRightIcon className="size-3" />
            </Link>
          );
        }
        const url =
          e.kind === "issue"
            ? botIssueUrl(e)
            : e.kind === "slack"
              ? e.url
              : botMailUrl(e.address, e.messageId);
        return (
          <div key={url}>
            <a
              href={url}
              onClick={(event) => {
                event.preventDefault();
                void openLink(url, { event }).catch(console.error);
              }}
              className={linkClass}
            >
              {e.kind === "issue" ? (
                <CircleDotIcon className="size-3.5" />
              ) : e.kind === "slack" ? (
                <MessageSquareIcon className="size-3.5" />
              ) : (
                <MailIcon className="size-3.5" />
              )}
              <span className="wrap-anywhere">
                {e.kind === "issue"
                  ? `${e.repository}#${e.number}`
                  : e.kind === "slack"
                    ? gt`Slack`
                    : e.address}
              </span>
              <span className="min-w-0 truncate">
                {e.kind === "issue" || e.kind === "slack" ? e.title : e.subject}
              </span>
              {at}
              <ExternalLinkIcon className="size-3" />
            </a>
            {e.kind === "gmail" &&
              e.documents?.map((d) => {
                const href = botDocumentUrl(e.address, d.id);
                return (
                  <a
                    className={linkClass}
                    key={d.id}
                    href={href}
                    onClick={(event) => {
                      event.preventDefault();
                      void openLink(href, { event }).catch(console.error);
                    }}
                  >
                    <FileTextIcon className="size-3.5" />
                    <span>
                      <T>Google Docs</T>
                    </span>
                    <span className="min-w-0 truncate">{d.title}</span>
                    <ExternalLinkIcon className="size-3" />
                  </a>
                );
              })}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" variant="outline" disabled={busy || !canOpen} onClick={() => onOpen()}>
          {linked ? gt`Open thread` : gt`Investigate in a thread`}
          <ArrowUpRightIcon />
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onResolve()}>
          {alert.done ? <Undo2Icon /> : <CheckIcon />}
          {alert.done ? gt`Reopen` : gt`Mark handled`}
        </Button>
      </div>
    </article>
  );
}
