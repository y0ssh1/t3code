import { botMailUrl, type BotMailReview, type EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import { ExternalLinkIcon, RefreshCwIcon } from "lucide-react";
import { useId } from "react";
import { useOpenLink } from "~/browser/useOpenLink";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Switch } from "../ui/switch";

type Item = BotMailReview["items"][number];

export function MailHistoryDialog({
  environmentId,
  botId,
  watchId,
  accounts,
  recording,
  busy,
  error,
  onChange,
  onClose,
}: {
  environmentId: EnvironmentId;
  botId: string;
  watchId: string;
  accounts: readonly string[];
  recording: boolean;
  busy: boolean;
  error: string | undefined;
  onChange: (enabled: boolean) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const description = useId();
  const open = useOpenLink(null);
  const history = useEnvironmentQuery(
    serverEnvironment.botMailHistory({ environmentId, input: { botId, watchId, accounts } }),
  );
  const clock = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const number = new Intl.NumberFormat(locale);
  const label: Record<Item["outcome"], string> = {
    alert: gt`Needs attention`,
    "follow-up": gt`Follow-up planned`,
    skipped: gt`No suggestion`,
    invalid: gt`Invalid suggestion`,
    limit: gt`Follow-up limit reached`,
    retry: gt`Retry scheduled`,
    expired: gt`Retry expired`,
    superseded: gt`Newer reply`,
    filtered: gt`Filtered out`,
    sensitive: gt`Sensitive message`,
    failed: gt`Review failed`,
  };
  const source = (mailbox: number, item: Pick<Item, "messageId" | "receivedAt">) => {
    const address = accounts[mailbox];
    if (!address) return null;
    const url = botMailUrl(address, item.messageId);
    return (
      <a
        href={url}
        onClick={(event) => {
          event.preventDefault();
          void open(url, { event }).catch(console.error);
        }}
        className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground hover:underline"
      >
        <span className="truncate">{address}</span>
        <span className="shrink-0">{gt`Received ${{ time: clock.format(item.receivedAt) }}`}</span>
        <ExternalLinkIcon className="size-3 shrink-0" />
      </a>
    );
  };
  const { waiting, waitingCount, reviews } = history.data ?? {};
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>Gmail review history</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            <div className="space-y-1.5 border-b border-border/70 pb-4">
              <label className="flex items-center justify-between gap-3 font-medium">
                <T>Save inputs for backtesting</T>
                <Switch
                  aria-describedby={description}
                  checked={recording}
                  disabled={busy}
                  onCheckedChange={onChange}
                />
              </label>
              <p id={description} className="text-xs leading-relaxed text-muted-foreground">
                <T>
                  History stays on this server for 90 days. Turn this on to also save email and
                  document excerpts, bot notes and AI responses. Turning it off stops new
                  recordings.
                </T>
              </p>
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
            {!!waiting?.length && (
              <section className="space-y-2">
                <h3 className="font-medium">
                  <T>Waiting for review</T>
                  {waitingCount !== undefined && waitingCount > waiting.length && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {number.format(waiting.length)} / {number.format(waitingCount)}
                    </span>
                  )}
                </h3>
                <ul className="space-y-1">
                  {waiting.map((item) => (
                    <li key={item.mailbox + ":" + item.messageId}>{source(item.mailbox, item)}</li>
                  ))}
                </ul>
              </section>
            )}
            <section>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-medium">
                  <T>Last 20 reviews</T>
                </h3>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={history.isPending}
                  onClick={history.refresh}
                >
                  <RefreshCwIcon />
                  <T>Refresh</T>
                </Button>
              </div>
              {history.error ? (
                <p className="py-3 text-xs text-destructive" role="alert">
                  {history.error}
                </p>
              ) : !reviews?.length ? (
                <p className="py-3 text-xs text-muted-foreground">
                  {history.isPending ? gt`Loading…` : gt`No reviews recorded yet.`}
                </p>
              ) : (
                <ol className="divide-y divide-border/60">
                  {reviews.map((review) => (
                    <li key={review.at + ":" + review.mailbox} className="space-y-2 py-3">
                      <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                        <time
                          className="font-medium text-foreground"
                          dateTime={new Date(review.at).toISOString()}
                        >
                          {clock.format(review.at)}
                        </time>
                        <span>{review.manual ? gt`Manual` : gt`Automatic`}</span>
                        {review.tokens > 0 && (
                          <span>{gt`${{ count: number.format(review.tokens) }} tokens`}</span>
                        )}
                      </div>
                      {review.items.map((item) => (
                        <div
                          key={item.messageId}
                          className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"
                        >
                          <Badge variant={item.outcome === "alert" ? "warning" : "secondary"}>
                            {item.dueAt
                              ? gt`Follow up ${{ time: clock.format(item.dueAt) }}`
                              : label[item.outcome]}
                          </Badge>
                          {source(review.mailbox, item)}
                        </div>
                      ))}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
