import {
  DEFAULT_SLACK_REVIEW_LIMIT,
  slackTargets,
  type BotChange,
  type BotProfile,
  type EnvironmentId,
  type SlackAlert,
} from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ExternalLinkIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  Undo2Icon,
} from "lucide-react";
import { useOpenLink } from "~/browser/useOpenLink";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { FollowUps } from "./FollowUps";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ReviewLimitSelect } from "./ReviewLimitSelect";

export function SlackInbox({
  bot,
  environmentId,
  disabled,
  canOpen,
  linked,
  onChange,
  onEdit,
  onOpen,
}: {
  bot: BotProfile;
  environmentId: EnvironmentId;
  disabled: boolean;
  canOpen: boolean;
  linked: ReadonlyMap<string | undefined, string | undefined>;
  onChange: (input: typeof BotChange.Type) => void;
  onEdit: (() => void) | undefined;
  onOpen: (alert: SlackAlert) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const openLink = useOpenLink(null);
  const query = useEnvironmentQuery(
    serverEnvironment.slackWatch({ environmentId, input: { botId: bot.id } }),
  );
  const watch = query.data?.[0];
  const review = watch?.review;
  const limit = bot.slack?.reviewLimit ?? DEFAULT_SLACK_REVIEW_LIMIT;
  const target = bot.slack?.target;
  const label = (id: string) => bot.slackChannelNames?.[id] ?? id;
  const targets = bot.slack ? slackTargets(bot.slack) : [];
  const unavailable = watch?.unavailableChannels ?? [];
  const source =
    target === "mentions"
      ? gt`Mentions of me`
      : target === "direct"
        ? gt`Direct messages`
        : targets.map(label).join(" · ");
  const paused = watch ? watch.status === "paused" : !!bot.slackPaused;
  const failed =
    watch?.status === "unavailable" || watch?.status === "failed" || watch?.status === "scope";
  const active = watch?.alerts.filter((a) => !a.done) ?? [];
  const resolved = watch?.alerts.filter((a) => a.done) ?? [];
  const clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  const sent = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const sourceLink = (item: Pick<SlackAlert, "source" | "timestamp" | "url">) => (
    <a
      href={item.url}
      onClick={(event) => {
        event.preventDefault();
        void openLink(item.url, { event }).catch(console.error);
      }}
      className="inline-flex min-w-0 items-center gap-2 hover:text-foreground hover:underline"
    >
      <span className="truncate">{item.source}</span>
      <ExternalLinkIcon className="size-3 shrink-0" />
      <span className="shrink-0">{sent.format(Number(item.timestamp) * 1000)}</span>
    </a>
  );
  const row = (alert: SlackAlert) => {
    const linkedThread = linked.get(alert.topic) === alert.timestamp;
    return (
      <article key={alert.topic} className="min-w-0 space-y-2 py-4 first:pt-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {sourceLink(alert)}
        </div>
        <h4 className="text-base font-medium wrap-anywhere">{alert.title}</h4>
        <p className="text-sm leading-relaxed text-muted-foreground wrap-anywhere">
          {alert.action}
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || !canOpen}
            onClick={() => onOpen(alert)}
          >
            {linkedThread ? gt`Open thread` : gt`Investigate in a thread`}
            <ArrowUpRightIcon />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() =>
              onChange({
                type: "resolveSlack",
                botId: bot.id,
                topic: alert.topic,
                timestamp: alert.timestamp,
                done: !alert.done,
              })
            }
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
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
              <Badge
                variant={
                  paused ? "secondary" : failed || unavailable.length ? "warning" : "success"
                }
              >
                {paused
                  ? gt`Paused`
                  : failed || unavailable.length
                    ? gt`Needs attention`
                    : watch?.status === "checking" || !watch
                      ? gt`Checking…`
                      : gt`Active`}
              </Badge>
              <span className="max-h-24 overflow-y-auto wrap-anywhere">
                {["Slack", source].join(" · ")}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
              {!paused && !review?.full && (
                <span>
                  {targets.length > 1 ? (
                    gt`Checks channels in rotation`
                  ) : (
                    <T>Checks for new messages every minute</T>
                  )}
                </span>
              )}
              {watch?.checkedAt && (
                <span>{gt`Last checked ${{ time: clock.format(Date.parse(watch.checkedAt)) }}`}</span>
              )}
              <span>{bot.slack?.modelSelection.model}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            {onEdit && (
              <Button variant="outline" size="sm" disabled={disabled} onClick={onEdit}>
                <T>Edit sources</T>
              </Button>
            )}
            {!paused && (
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled || watch?.status === "checking"}
                title={gt`Review one batch with AI outside the automatic limit.`}
                onClick={() => onChange({ type: "checkSlack", botId: bot.id })}
              >
                <RefreshCwIcon />
                <T>Review now with AI</T>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => onChange({ type: "pauseSlack", botId: bot.id, paused: !paused })}
            >
              {paused ? <PlayIcon /> : <PauseIcon />}
              {paused ? gt`Resume` : gt`Pause`}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <ReviewLimitSelect
            value={limit}
            disabled={disabled || watch?.status === "checking"}
            onChange={(limit) => onChange({ type: "slackLimit", botId: bot.id, limit })}
          />
          {review && (
            <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
              <span>{gt`Auto reviews in 24h · ${{ count: review.automatic }}`}</span>
              {review.tokens !== undefined && (
                <span>{gt`Tokens reported in 24h · ${{ count: review.tokens.toLocaleString(locale) }}`}</span>
              )}
            </div>
          )}
        </div>
        {review && review.waiting > 0 && !paused && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer leading-relaxed hover:text-foreground">
              <span className="mr-3 font-medium text-foreground">{gt`Waiting for review · ${{ count: review.waiting }}`}</span>
              {review.full ? (
                <T>Queue full. Review a batch to resume new checks.</T>
              ) : limit === 0 ? (
                <T>Messages wait until you start a review.</T>
              ) : (
                review.nextAt &&
                gt`Next automatic review around ${{ time: sent.format(Date.parse(review.nextAt)) }}`
              )}
            </summary>
            <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto pl-3">
              {review.sources?.map((item) => (
                <li key={item.url} className="flex py-0.5">
                  {sourceLink(item)}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {!paused && unavailable.length > 0 && (
        <p className="text-sm wrap-anywhere text-destructive" role="alert">
          {gt`Could not check ${{ channels: unavailable.map(label).join(", ") }}. The bot will retry automatically.`}
        </p>
      )}
      {(query.error || failed) && (
        <p className="text-sm text-destructive" role="alert">
          {query.error ??
            (watch?.status === "scope"
              ? gt`The Slack account changed. Reconnect the original account or create a new bot.`
              : watch?.status === "unavailable"
                ? gt`Could not read Slack. Check the Codex connection and channel access.`
                : gt`Review failed. Check the model and try again.`)}
        </p>
      )}
      <div>
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <T>Needs attention</T>
          <Badge variant="secondary">{active.length}</Badge>
        </h3>
        {active.length ? (
          <div className="divide-y divide-border/60">{active.map(row)}</div>
        ) : (
          !failed &&
          !query.error && (
            <p className="py-5 text-sm leading-relaxed text-muted-foreground">
              {paused
                ? gt`When you resume, only new messages will be checked.`
                : gt`New requests that need a response will appear here. Open a thread to work on one.`}
            </p>
          )
        )}
      </div>
      <FollowUps
        items={review?.followUps}
        disabled={disabled}
        cancel={(id) => onChange({ type: "cancelSlackFollowUp", botId: bot.id, id })}
      />
      {!!resolved.length && (
        <details>
          <summary className="cursor-pointer text-sm text-muted-foreground">
            <T>Handled</T> ({resolved.length})
          </summary>
          <div className="divide-y divide-border/60">{resolved.map(row)}</div>
        </details>
      )}
    </section>
  );
}
