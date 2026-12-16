import { useState } from "react";
import { T, useGT, useLocale } from "gt-react";
import { ExternalLinkIcon, RefreshCwIcon } from "lucide-react";
import { botIssueUrl, type BotProjectItem, type EnvironmentId } from "@t3tools/contracts";
import { useOpenLink } from "~/browser/useOpenLink";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { cn } from "~/lib/utils";

function byTarget(a: BotProjectItem, b: BotProjectItem) {
  const first = a.target ?? "~";
  const second = b.target ?? "~";
  return first === second ? b.updatedAt.localeCompare(a.updatedAt) : first < second ? -1 : 1;
}

export function BotProjectView({
  environmentId,
  botId,
  url,
  linked,
  disabled,
  onOpen,
}: {
  environmentId: EnvironmentId;
  botId: string;
  url: string;
  linked: ReadonlySet<string>;
  disabled: boolean;
  onOpen: (item: BotProjectItem, review: boolean) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const query = useEnvironmentQuery(
    serverEnvironment.botProject({ environmentId, input: { botId } }),
  );
  const [search, setSearch] = useState("");
  const [recent, setRecent] = useState(false);
  const openLink = useOpenLink(null);
  const text = search.toLowerCase().trim();
  const items = query.data?.items
    .filter(
      (item) =>
        !text ||
        [
          item.title,
          item.candidate,
          item.status,
          item.target,
          item.issue?.repository,
          item.issue ? `#${item.issue.number}` : "",
        ]
          .join(" ")
          .toLowerCase()
          .includes(text),
    )
    .sort(recent ? (a, b) => b.updatedAt.localeCompare(a.updatedAt) : byTarget);
  const today = new Intl.DateTimeFormat("sv-SE").format(query.dataUpdatedAt);
  const format = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  return (
    <section className="min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 truncate text-base font-medium">
          <a
            href={url}
            onClick={(event) => {
              event.preventDefault();
              void openLink(url, { event }).catch(console.error);
            }}
            className="hover:underline"
          >
            {query.data?.title ?? gt`GitHub Project`}
            <ExternalLinkIcon className="ml-1.5 inline size-3.5 text-muted-foreground" />
          </a>
        </h2>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Refresh project`}
          disabled={query.isPending}
          onClick={query.refresh}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="min-w-36 flex-1">
          <Input
            size="sm"
            type="search"
            value={search}
            placeholder={gt`Find by title, status or candidate`}
            aria-label={gt`Filter project items`}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div>
          <Select
            value={recent ? "updated" : "target"}
            onValueChange={(v) => setRecent(v === "updated")}
          >
            <SelectTrigger size="sm" aria-label={gt`Sort project items`}>
              <SelectValue>{recent ? gt`Recently updated` : gt`Review date`}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="target">
                <T>Review date</T>
              </SelectItem>
              <SelectItem value="updated">
                <T>Recently updated</T>
              </SelectItem>
            </SelectPopup>
          </Select>
        </div>
      </div>
      {query.isPending ? (
        <p className="text-sm text-muted-foreground">
          <T>Checking GitHub…</T>
        </p>
      ) : null}
      {query.error ? (
        <p role="alert" className="text-sm text-destructive">
          {query.error}
        </p>
      ) : null}
      {query.data?.truncated ? (
        <p className="text-xs text-warning">
          <T>Showing the first 500 project items.</T>
        </p>
      ) : null}
      {items?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          <T>No matching items.</T>
        </p>
      )}
      <ol className="divide-y divide-border/70">
        {items?.map((item) => {
          const href = item.issue ? botIssueUrl(item.issue) : null;
          const hasThread = !!href && linked.has(href);
          const date = item.target ?? gt`No target`;
          const updated = format.format(new Date(item.updatedAt));
          return (
            <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
              <div className="min-w-44 flex-1 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                  <span
                    className={cn(
                      "font-medium tabular-nums",
                      !recent &&
                        item.target &&
                        item.target <= today &&
                        !item.issue?.closed &&
                        "text-warning",
                    )}
                  >
                    {recent ? updated : date}
                  </span>
                  <span>{recent ? gt`Target ${{ date }}` : gt`Updated ${{ updated }}`}</span>
                  {item.status && <span>{item.status}</span>}
                  {!item.issue ? (
                    <span>
                      <T>Draft</T>
                    </span>
                  ) : item.issue.closed ? (
                    <span>
                      <T>Closed</T>
                    </span>
                  ) : null}
                </div>
                {href && item.issue ? (
                  <a
                    href={href}
                    onClick={(event) => {
                      event.preventDefault();
                      void openLink(href, { event }).catch(console.error);
                    }}
                    className="font-medium wrap-anywhere hover:underline"
                  >
                    <span className="mr-1.5 text-muted-foreground">#{item.issue.number}</span>
                    {item.title}
                  </a>
                ) : (
                  <span className="text-muted-foreground wrap-anywhere">{item.title}</span>
                )}
                <div className="flex flex-wrap gap-x-3 text-xs wrap-anywhere text-muted-foreground">
                  {item.start ? <span>{gt`Start ${{ date: item.start }}`}</span> : null}
                  {item.candidate ? <span>{gt`Candidate ${{ name: item.candidate }}`}</span> : null}
                  {item.issue?.parent ? (
                    <span>{gt`Parent #${{ number: item.issue.parent }}`}</span>
                  ) : null}
                </div>
              </div>
              {item.issue && (!item.issue.closed || hasThread) ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled || !!query.error}
                  onClick={() => onOpen(item, !hasThread)}
                >
                  {hasThread ? gt`Open thread` : gt`Review issue`}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
