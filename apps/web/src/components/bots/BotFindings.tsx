import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveBoardFinding, type BoardFinding } from "@t3tools/client-runtime/state/boards";
import {
  botDocumentUrl,
  botIssueUrl,
  botMailUrl,
  DEFAULT_RUNTIME_MODE,
  projectBoardId,
  type BotList,
  type BotProfile,
  type BotWatchStatus,
  type EnvironmentId,
  type ModelSelection,
  type RuntimeMode,
  type SlackAlert,
  type SlackWatchStatus,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  CircleDotIcon,
  CircleIcon,
  ExternalLinkIcon,
  FileTextIcon,
  MailIcon,
  MessageSquareIcon,
  Undo2Icon,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import { useOpenLink } from "~/browser/useOpenLink";
import { useClientSettings } from "~/hooks/useSettings";
import { useQuietThreadShell, useServerConfigs } from "~/state/entities";
import { useManagedPolicy } from "~/state/managedPolicy";
import { runtimeModeLimitsTarget, useProviderRuntimeModeLimits } from "~/state/runtimeModeLimits";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatDayAwareTimestamp } from "~/timestampFormat";
import { ComposerFooterModeControls } from "../chat/ComposerFooterControls";
import { resolveCompatibleRuntimeMode, resolveRuntimeModeOptions } from "../chat/runtimeModeConfig";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useBotThreadModel, type useBotThread } from "./useBotThread";

type Finding = BoardFinding | { botId: string; alert: SlackAlert; modelSelection: ModelSelection };
type Threads = typeof BotList.Type.threads;
type Launcher = ReturnType<typeof useBotThread>;

function findingTime({ alert }: Finding) {
  if ("timestamp" in alert) return Number(alert.timestamp) * 1000;
  const [source] = alert.evidence;
  return Date.parse(source.kind === "gmail" ? source.at : alert.at);
}

export function BotFindings({
  environmentId,
  bot,
  threads,
  slack,
  watch,
  disabled,
  launcher,
  preferred,
}: {
  environmentId: EnvironmentId;
  bot: BotProfile;
  threads: Threads;
  slack?: SlackWatchStatus | undefined;
  watch: BotWatchStatus | undefined;
  disabled: boolean;
  launcher: Launcher;
  preferred?: ModelSelection | null;
}) {
  const gt = useGT();
  const [handled, setHandled] = useState(false);
  const [pending, setPending] = useState(false);
  const canSlack = useAtomValue(serverEnvironment.changeBot.permissionAtom(environmentId));
  const canWatch = useAtomValue(serverEnvironment.changeBotWatch.permissionAtom(environmentId));
  const changeSlack = useAtomCommand(serverEnvironment.changeBot);
  const changeWatch = useAtomCommand(serverEnvironment.changeBotWatch);
  const findings: Finding[] = [];
  if (bot.slack && slack) {
    for (const alert of slack.alerts) {
      findings.push({ botId: bot.id, alert, modelSelection: bot.slack.modelSelection });
    }
  }
  if (watch?.details) {
    for (const alert of watch.details.alerts) {
      findings.push({ botId: bot.id, alert, watchId: watch.watchId, config: watch.details.config });
    }
  }
  const active = findings.filter((f) => !f.alert.done);
  const rows = (handled ? findings.filter((f) => f.alert.done) : active).toSorted(
    (a, b) => findingTime(b) - findingTime(a),
  );
  const busy = disabled || pending || launcher.busy;
  const resolve = async (finding: Finding) => {
    if (busy) return;
    setPending(true);
    if ("watchId" in finding) {
      await changeWatch({ environmentId, input: resolveBoardFinding(finding) });
    } else {
      const { topic, timestamp, done } = finding.alert;
      await changeSlack({
        environmentId,
        input: { type: "resolveSlack", botId: bot.id, topic, timestamp, done: !done },
      });
    }
    setPending(false);
  };
  return (
    <section className="min-w-0 space-y-3">
      <ToggleGroup
        aria-label={gt`Filter requests`}
        value={[handled ? "handled" : "attention"]}
        onValueChange={([next]) => {
          if (next) setHandled(next === "handled");
        }}
      >
        <Toggle value="attention">
          <T>Needs attention</T>
          {active.length > 0 && <span className="tabular-nums">{active.length}</span>}
        </Toggle>
        <Toggle value="handled">
          <T>Handled</T>
        </Toggle>
      </ToggleGroup>
      <div className="divide-y divide-border/60 border-t border-border/70">
        {rows.map((finding) => (
          <FindingRow
            key={finding.alert.topic}
            environmentId={environmentId}
            bot={bot}
            finding={finding}
            threads={threads}
            launcher={launcher}
            preferred={preferred}
            disabled={busy || ("watchId" in finding ? !canWatch : !canSlack)}
            onResolve={() => void resolve(finding)}
          />
        ))}
        {!rows.length && (
          <p role="status" className="py-8 text-center text-sm text-muted-foreground">
            {handled ? gt`No handled requests yet.` : gt`Nothing needs your attention right now.`}
          </p>
        )}
      </div>
    </section>
  );
}

type FindingProps = {
  environmentId: EnvironmentId;
  bot: BotProfile | undefined;
  finding: Finding;
  launcher: Launcher;
  preferred?: ModelSelection | null | undefined;
};

export function FindingRow({
  environmentId,
  bot,
  finding,
  threads,
  launcher,
  preferred,
  disabled,
  onResolve,
}: FindingProps & {
  threads: Threads;
  disabled: boolean;
  onResolve: () => void;
}) {
  const gt = useGT();
  const titleId = useId();
  const [composing, setComposing] = useState<Finding | null>(null);
  const { alert } = finding;
  const binding = threads.find(
    (t) =>
      t.botId === finding.botId &&
      ("timestamp" in alert ? t.slackTopic === alert.topic : t.insightTopic === alert.topic),
  );
  const ref = binding ? scopeThreadRef(environmentId, binding.threadId) : null;
  const shell = useQuietThreadShell(ref);
  const reusable = binding && shell && !shell.archivedAt && !shell.deletedAt;
  const linked =
    reusable &&
    ("timestamp" in alert
      ? binding.slackTimestamp === alert.timestamp
      : binding.insightVersion === alert.version);
  const resolveLabel = alert.done ? gt`Reopen` : gt`Mark handled`;
  return (
    <article
      aria-labelledby={titleId}
      className="@container/finding flex min-w-0 items-start gap-2 py-3"
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={resolveLabel}
              aria-describedby={titleId}
              disabled={disabled}
              onClick={onResolve}
            />
          }
        >
          {alert.done ? (
            <Undo2Icon />
          ) : (
            <span className="group/check text-muted-foreground">
              <CircleIcon className="group-hover/check:hidden" />
              <CheckCircle2Icon className="hidden group-hover/check:block" />
            </span>
          )}
        </TooltipTrigger>
        <TooltipPopup>{resolveLabel}</TooltipPopup>
      </Tooltip>
      <div className="grid min-w-0 flex-1 items-center gap-x-3 gap-y-1.5 @sm/finding:grid-cols-[1fr_auto]">
        <h4
          id={titleId}
          className="min-w-0 pt-1 text-sm font-medium wrap-anywhere @sm/finding:pt-0"
        >
          {alert.title}
        </h4>
        <p className="text-sm leading-relaxed text-muted-foreground wrap-anywhere @sm/finding:col-span-2">
          {alert.action}
        </p>
        <div className="min-w-0 @sm/finding:col-span-2">
          <FindingSources finding={finding} />
        </div>
        <div className="justify-self-end @sm/finding:col-start-2 @sm/finding:row-start-1">
          {linked && ref ? (
            <Button
              size="sm"
              variant="ghost-muted"
              aria-describedby={titleId}
              render={<Link to="/$environmentId/$threadId" params={buildThreadRouteParams(ref)} />}
            >
              <T>Open thread</T>
              <ArrowUpRightIcon />
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost-muted"
              disabled={disabled || !launcher.allowed}
              aria-haspopup="dialog"
              aria-describedby={titleId}
              onClick={() => setComposing(finding)}
            >
              <MessageSquareIcon />
              {reusable ? gt`Continue thread` : gt`Start thread`}
            </Button>
          )}
        </div>
      </div>
      {composing && !linked && (
        <FindingDialog
          environmentId={environmentId}
          bot={bot}
          finding={composing}
          launcher={launcher}
          preferred={preferred}
          continuing={!!reusable}
          onClose={() => setComposing(null)}
        />
      )}
    </article>
  );
}

function FindingSources({ finding }: { finding: Finding }) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const time = findingTime(finding);
  const at = Number.isFinite(time) ? new Date(time).toISOString() : "";
  const openLink = useOpenLink(null);
  const linkClass =
    "inline-flex min-w-0 max-w-full items-center gap-1.5 hover:text-foreground hover:underline";
  const external = (url: string, title: string, Icon: typeof MailIcon, hint?: string) => (
    <Tooltip key={url}>
      <TooltipTrigger
        render={
          <a
            href={url}
            className={linkClass}
            onClick={(event) => {
              event.preventDefault();
              void openLink(url, { event }).catch(console.error);
            }}
          />
        }
      >
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{title}</span>
        <ExternalLinkIcon className="size-3 shrink-0" />
      </TooltipTrigger>
      <TooltipPopup>{hint ?? title}</TooltipPopup>
    </Tooltip>
  );
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {"watchId" in finding
        ? finding.alert.evidence.map((source) => {
            switch (source.kind) {
              case "thread": {
                const target = scopeThreadRef(source.environmentId, source.threadId);
                const project =
                  finding.config.kind === "project"
                    ? finding.config.projects.find(
                        (p) =>
                          p.environmentId === source.environmentId &&
                          p.projectId === source.projectId,
                      )
                    : null;
                return (
                  <Link
                    key={`${source.environmentId}:${source.threadId}`}
                    className={linkClass}
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(target)}
                  >
                    <MessageSquareIcon className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {project && `${project.name} · `}
                      {source.title || gt`Open thread`}
                    </span>
                    <ArrowUpRightIcon className="size-3 shrink-0" />
                  </Link>
                );
              }
              case "issue":
                return external(
                  botIssueUrl(source),
                  `${source.repository}#${source.number}`,
                  CircleDotIcon,
                  source.title,
                );
              case "slack":
                return external(source.url, source.title, MessageSquareIcon);
              case "gmail":
                return [
                  external(
                    botMailUrl(source.address, source.messageId),
                    source.subject || gt`Gmail`,
                    MailIcon,
                    `${source.address} · ${source.subject}`,
                  ),
                  ...(source.documents?.map((doc) =>
                    external(botDocumentUrl(source.address, doc.id), doc.title, FileTextIcon),
                  ) ?? []),
                ];
            }
          })
        : external(finding.alert.url, finding.alert.source || gt`Slack`, MessageSquareIcon)}
      <time dateTime={at} className="shrink-0 tabular-nums">
        {formatDayAwareTimestamp(at, timestampFormat, undefined, undefined, messages)}
      </time>
    </div>
  );
}

function FindingDialog({
  environmentId,
  bot,
  finding,
  launcher,
  preferred,
  continuing,
  onClose,
}: FindingProps & { continuing: boolean; onClose: () => void }) {
  const gt = useGT();
  const messages = useMessages();
  const input = useRef<HTMLTextAreaElement>(null);
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<RuntimeMode>(DEFAULT_RUNTIME_MODE);
  const watchModel = "watchId" in finding ? finding.config.modelSelection : finding.modelSelection;
  const { model, picker, provider } = useBotThreadModel(
    environmentId,
    bot,
    launcher.busy,
    watchModel,
    preferred,
  );
  const supportsMode =
    useServerConfigs().get(environmentId)?.environment.capabilities.botThreadRuntimeMode;
  const compatible = resolveCompatibleRuntimeMode(
    mode,
    supportsMode ? provider?.snapshot.supportedRuntimeModes : ["approval-required"],
  );
  const options = resolveRuntimeModeOptions(
    compatible.modes,
    useManagedPolicy(environmentId),
    messages,
    useProviderRuntimeModeLimits(
      runtimeModeLimitsTarget(environmentId, model?.instanceId, bot?.workspaceRoot ?? null),
    ),
  );
  const permission =
    options.find((option) => option.mode === compatible.mode && !option.disabledReason) ??
    options.find((option) => !option.disabledReason);
  const title = continuing ? gt`Continue thread` : gt`Start thread`;
  const defaultRequest = gt`Check what needs attention and suggest a next step. Do not send or change anything.`;
  const disabled = launcher.busy || !model || (!continuing && !permission);
  const submit = () => {
    if (disabled) return;
    const target =
      "watchId" in finding
        ? {
            insight: {
              watchId: finding.watchId,
              topic: finding.alert.topic,
              version: finding.alert.version,
            },
            ...(finding.config.kind === "project"
              ? { boardId: projectBoardId(finding.config.githubProject) }
              : {}),
          }
        : { slackTopic: finding.alert.topic, slackTimestamp: finding.alert.timestamp };
    void launcher.open({
      botId: finding.botId,
      ...target,
      modelSelection: model,
      ...(supportsMode && !continuing && permission ? { runtimeMode: permission.mode } : {}),
      request: note.trim() || defaultRequest,
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !launcher.busy) onClose();
      }}
    >
      <DialogPopup initialFocus={input} showCloseButton={!launcher.busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            <div className="space-y-1.5">
              <h4 className="font-medium wrap-anywhere">{finding.alert.title}</h4>
              <p className="leading-relaxed text-muted-foreground wrap-anywhere">
                {finding.alert.action}
              </p>
              <FindingSources finding={finding} />
            </div>
            <label className="block space-y-2">
              <span className="font-medium">
                <T>Add a note (optional)</T>
              </span>
              <Textarea
                ref={input}
                rows={3}
                value={note}
                maxLength={5000}
                disabled={launcher.busy}
                onChange={(event) => setNote(event.target.value)}
                placeholder={defaultRequest}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    submit();
                  }
                }}
              />
            </label>
            {!continuing && (
              <div className="flex flex-wrap items-center gap-1">
                {picker}
                {permission ? (
                  <ComposerFooterModeControls
                    runtimeMode={permission.mode}
                    runtimeModeOptions={options}
                    onRuntimeModeChange={setMode}
                  />
                ) : (
                  <p role="alert" className="text-xs text-destructive">
                    {options[0]?.disabledReason}
                  </p>
                )}
              </div>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={launcher.busy} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button size="sm" disabled={disabled} onClick={submit}>
            {title}
            <ArrowUpRightIcon />
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
