import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  botMailUrl,
  type BotProfile,
  type BotList,
  type BotInsight,
  type BotWatchCommand,
  type ModelSelection,
  type EnvironmentId,
  type BotOpenInput,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ExternalLinkIcon,
  MailIcon,
  PauseIcon,
  PlayIcon,
  RadioIcon,
  RefreshCwIcon,
  Undo2Icon,
} from "lucide-react";
import { useState } from "react";
import { useOpenLink } from "~/browser/useOpenLink";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogPopup,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { WatchSetup } from "./WatchSetup";

export function WatchInbox({
  bot,
  environmentId,
  threads,
  disabled,
  canOpen,
  onOpen,
}: {
  bot: BotProfile;
  environmentId: EnvironmentId;
  threads: typeof BotList.Type.threads;
  disabled: boolean;
  canOpen: boolean;
  onOpen: (ref: NonNullable<typeof BotOpenInput.Type.insight>, model: ModelSelection) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const openLink = useOpenLink(null);
  const navigate = useNavigate();
  const allowed = useAtomValue(serverEnvironment.changeBotWatch.permissionAtom(environmentId));
  const query = useEnvironmentQuery(
    allowed ? serverEnvironment.botWatches({ environmentId, input: { botId: bot.id } }) : null,
  );
  const change = useAtomCommand(serverEnvironment.changeBotWatch);
  const [dialog, setDialog] = useState<"setup" | "stop" | null>(null);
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
    setDialog(null);
  };
  const watch = query.data?.[0];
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
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 border-y border-border/70 py-4">
        <div className="space-y-1 text-sm">
          <h3 className="font-medium">
            <T>Not watching</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>Get suggestions when new mail needs your attention.</T>
          </p>
        </div>
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            void navigate({
              to: "/bots",
              search: { machine: environmentId, bot: bot.id },
              replace: true,
            });
            show("setup");
          }}
        >
          <RadioIcon />
          <T>Watch Gmail</T>
        </Button>
        {dialog === "setup" && (
          <WatchSetup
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
  const ref = { watchId: watch.watchId, botId: watch.botId };
  const clock = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    day: "numeric",
  });
  const number = new Intl.NumberFormat(locale);
  const issue =
    watch.status === "gmail"
      ? gt`Check the connection for the unavailable Gmail accounts.`
      : watch.status === "analysis" || watch.status === "failed"
        ? gt`Check your local Codex model and connection. The bot will retry.`
        : watch.status === "scope"
          ? gt`The sources have changed. Stop this watch and select them again.`
          : null;
  const disabledReview = busy || checking || paused;
  const row = (alert: BotInsight) => {
    const linked = threads.some(
      (t) => t.insightTopic === alert.topic && t.insightVersion === alert.version,
    );
    const item = { ...ref, topic: alert.topic, version: alert.version };
    return (
      <article key={alert.topic} className="min-w-0 space-y-2 py-4">
        <h4 className="font-medium wrap-anywhere">{alert.title}</h4>
        <p className="text-sm leading-relaxed text-muted-foreground wrap-anywhere">
          {alert.action}
        </p>
        {alert.evidence.map((e) => {
          const url = botMailUrl(e.address, e.messageId);
          return (
            <a
              key={url}
              href={url}
              onClick={(event) => {
                event.preventDefault();
                void openLink(url, { event }).catch(console.error);
              }}
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
            >
              <MailIcon className="size-3.5" />
              <span className="wrap-anywhere">{e.address}</span>
              <span className="min-w-0 truncate">{e.subject}</span>
              <time dateTime={e.at}>{clock.format(Date.parse(e.at))}</time>
              <ExternalLinkIcon className="size-3" />
            </a>
          );
        })}
        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !canOpen}
            onClick={() => onOpen(item, config.modelSelection)}
          >
            {linked ? gt`Open thread` : gt`Investigate in a thread`}
            <ArrowUpRightIcon />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void submit({ type: "resolve", ...item, done: !alert.done })}
          >
            {alert.done ? <Undo2Icon /> : <CheckIcon />}
            {alert.done ? gt`Reopen` : gt`Mark handled`}
          </Button>
        </div>
      </article>
    );
  };
  return (
    <section className="min-w-0 space-y-4">
      <div className="space-y-3 border-y border-border/70 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            <Badge variant={paused ? "secondary" : issue ? "warning" : "success"}>
              {paused
                ? gt`Paused`
                : issue
                  ? gt`Needs attention`
                  : checking
                    ? gt`Checking…`
                    : gt`Active`}
            </Badge>
            <span className="font-medium wrap-anywhere">{config.accounts.join(" · ")}</span>
          </div>
          <div className="flex flex-wrap gap-1">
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
          {details.waiting > 0 && (
            <span>{gt`Waiting for review · ${{ count: details.waiting }}`}</span>
          )}
        </div>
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
            {paused
              ? gt`When you resume, only new messages will be checked.`
              : gt`New requests that need a response will appear here. Open a thread to work on one.`}
          </p>
        )}
      </div>
      {done.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm text-muted-foreground">
            <T>Handled</T> ({done.length})
          </summary>
          <div className="divide-y divide-border/60">{done.map(row)}</div>
        </details>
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
                <T>
                  This clears these findings and the review queue. Your sources and T3 threads stay
                  intact. You can start again with different sources.
                </T>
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
