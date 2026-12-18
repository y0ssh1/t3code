import { botIssueUrl, botMailUrl, type BotFollowUp } from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import { Clock3Icon, ExternalLinkIcon } from "lucide-react";
import { useOpenLink } from "~/browser/useOpenLink";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

function reference(source: BotFollowUp["source"]) {
  switch (source.kind) {
    case "gmail":
      return { label: source.address, url: botMailUrl(source.address, source.messageId) };
    case "issue": {
      const issue = `${source.repository}#${source.number}`;
      return {
        label: source.address ? `${issue} · ${source.address}` : issue,
        url: botIssueUrl(source),
      };
    }
    case "slack":
      return { label: source.label, url: source.url };
  }
}

export function FollowUpHint() {
  return (
    <p className="text-xs leading-relaxed text-muted-foreground">
      <T>
        The bot can check back when a reply or decision is expected. Follow-ups count toward this
        limit.
      </T>
    </p>
  );
}

export function FollowUps({
  items,
  disabled,
  cancel,
}: {
  items: readonly BotFollowUp[] | undefined;
  disabled: boolean;
  cancel: (id: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const open = useOpenLink(null);
  if (!items?.length) return null;
  const clock = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const row = ({ id, at, title, reason, source }: BotFollowUp) => {
    const { label, url } = reference(source);
    return (
      <li key={id} className="min-w-0 space-y-1.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <time
            className="inline-flex items-center gap-1.5 text-xs font-medium tabular-nums"
            dateTime={new Date(at).toISOString()}
          >
            <Clock3Icon className="size-3.5 text-muted-foreground" />
            {clock.format(at)}
          </time>
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => cancel(id)}
            aria-label={gt`Cancel follow-up for ${{ title }}`}
          >
            <T>Cancel follow-up</T>
          </Button>
        </div>
        <h4 className="text-sm font-medium wrap-anywhere">{title}</h4>
        <p className="text-sm leading-relaxed text-muted-foreground wrap-anywhere">{reason}</p>
        <a
          href={url}
          className="inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground hover:underline"
          onClick={(event) => {
            event.preventDefault();
            void open(url, { event }).catch(console.error);
          }}
        >
          <span className="truncate">{label}</span>
          <ExternalLinkIcon className="size-3 shrink-0" />
        </a>
      </li>
    );
  };
  return (
    <section className="border-border/70 nth-[n+3]:border-t nth-[n+3]:pt-4">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <T>Planned follow-ups</T>
        <Badge variant="secondary">{items.length}</Badge>
      </h3>
      <ul className="divide-y divide-border/60">{items.slice(0, 3).map(row)}</ul>
      {items.length > 3 && (
        <details>
          <summary className="cursor-pointer text-sm text-muted-foreground">
            <T>More follow-ups</T> ({items.length - 3})
          </summary>
          <ul className="divide-y divide-border/60">{items.slice(3).map(row)}</ul>
        </details>
      )}
    </section>
  );
}
