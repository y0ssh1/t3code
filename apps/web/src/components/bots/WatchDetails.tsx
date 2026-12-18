import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { type BotProfile, type BotWatchCommand, type EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import {
  HistoryIcon,
  MailIcon,
  MessageSquareIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RadioIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useState } from "react";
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

export function useBotWatch(
  environmentId: EnvironmentId,
  target: { botId: string; boardId?: string; mailOnly?: boolean } | null,
) {
  const allowed = useAtomValue(serverEnvironment.changeBotWatch.permissionAtom(environmentId));
  const enabled = allowed && target !== null;
  const boardId = target?.boardId;
  const mailOnly = target?.mailOnly;
  const query = useEnvironmentQuery(
    enabled
      ? serverEnvironment.botWatches({
          environmentId,
          input: { botId: target.botId, ...(boardId ? { boardId } : {}) },
        })
      : null,
  );
  return {
    enabled,
    boardId,
    mailOnly,
    watch: query.data?.find((w) => !mailOnly || w.details?.config.kind === "gmail"),
    loading: enabled && !query.data && !query.error,
    error: query.error,
  };
}

export function WatchDetails({
  bot,
  supportsDrive,
  environmentId,
  query,
  disabled,
}: {
  bot: BotProfile;
  supportsDrive: boolean;
  environmentId: EnvironmentId;
  query: ReturnType<typeof useBotWatch>;
  disabled: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { boardId, mailOnly, watch } = query;
  const project = !mailOnly && bot.githubProject;
  const navigate = useNavigate();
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
    if (!query.enabled || busy) return;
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
  const details = watch?.details;
  if (!query.enabled) return null;
  if (query.error)
    return (
      <p className="text-sm text-destructive" role="alert">
        {query.error}
      </p>
    );
  if (query.loading)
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
      <section className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-4">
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
  return (
    <section className="min-w-0 space-y-4">
      <div className="space-y-3 border-t border-border/70 pt-4">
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
        {details.uniiinc?.map(({ address, status }) => (
          <div key={address} className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 basis-60 space-y-1 text-xs wrap-anywhere">
              <p className="font-medium">{gt`UNIIINC · ${{ address }}`}</p>
              <p role="status" className="text-muted-foreground">
                {status === "off"
                  ? gt`Sign in on the desktop running this bot to check replies. Opening chats may mark them as read.`
                  : status === "signIn"
                    ? gt`Finish signing in on the desktop running this bot.`
                    : status === "unavailable"
                      ? gt`Couldn’t verify the conversation. The bot will try again.`
                      : gt`A reply in the chat moves the request to Handled.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {status !== "active" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || paused || watch.status === "scope"}
                  onClick={() => void submit({ type: "uniiinc", ...ref, address, enabled: true })}
                >
                  <T>Sign in to UNIIINC</T>
                </Button>
              )}
              {status !== "off" && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void submit({ type: "uniiinc", ...ref, address, enabled: false })}
                >
                  <T>Disconnect</T>
                </Button>
              )}
            </div>
          </div>
        ))}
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
      <FollowUps
        items={details.followUps}
        disabled={busy}
        cancel={(id) => void submit({ type: "cancelFollowUp", ...ref, id })}
      />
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
