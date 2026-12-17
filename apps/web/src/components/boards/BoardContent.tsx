import { boardCommentExcerpt } from "@t3tools/client-runtime/state/boards";
import type { BoardItemDetail, BotProjectItem, EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import { CircleDashedIcon, ExternalLinkIcon, ListChecksIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { useOpenLink } from "~/browser/useOpenLink";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

export type ContentTab = "overview" | "body" | "comments";

export function BoardContent({
  environmentId,
  boardId,
  item,
  tab,
  onTab,
}: {
  environmentId: EnvironmentId;
  boardId: string;
  item: BotProjectItem;
  tab: ContentTab;
  onTab: (tab: ContentTab) => void;
}) {
  const gt = useGT();
  const [pages, setPages] = useState<string[]>([]);
  const before = pages.at(-1);
  const query = useEnvironmentQuery(
    serverEnvironment.boardItem({
      environmentId,
      input: { boardId, itemId: item.id, ...(before ? { before } : {}) },
    }),
  );
  const detail = query.data;
  const older = detail?.older;
  const preview = item.preview;
  const choose = (value: string | undefined) => {
    if (value !== "overview" && value !== "body" && value !== "comments") return;
    setPages([]);
    onTab(value);
  };
  const showPage = (next: string[]) => {
    setPages(next);
    onTab("comments");
  };
  return (
    <section className="min-w-0 space-y-3 border-t border-border/70">
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-1 bg-popover pt-3 pb-1">
        <div className="max-w-full overflow-x-auto">
          <ToggleGroup
            value={[tab]}
            aria-label={gt`Item details`}
            onValueChange={([v]) => choose(v)}
          >
            <Toggle value="overview">
              <T>Overview</T>
            </Toggle>
            <Toggle value="body">
              {gt({ context: "GitHub issue or draft body" })`Description`}
            </Toggle>
            {item.issue && (
              <Toggle value="comments">
                <T>Comments</T> {preview?.comments}
              </Toggle>
            )}
          </ToggleGroup>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={query.isPending && !detail}
          aria-label={gt`Refresh details`}
          onClick={query.refresh}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      {tab === "overview" && preview && (
        <>
          {preview.summary && <p className="leading-relaxed wrap-anywhere">{preview.summary}</p>}
          {preview.total > 0 && (
            <div className="space-y-1.5 rounded-lg bg-muted/55 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium">
                  {preview.nextTask ? (
                    <>
                      <CircleDashedIcon className="size-3.5" />
                      <T>Next task</T>
                    </>
                  ) : (
                    <>
                      <ListChecksIcon className="size-3.5" />
                      <T>Checklist</T>
                    </>
                  )}
                </span>
                <span className="flex items-center gap-2 text-muted-foreground tabular-nums">
                  <progress
                    className="h-1.5 w-16 overflow-hidden rounded-full accent-primary"
                    aria-label={gt`Checklist`}
                    max={preview.total}
                    value={preview.completed}
                  />
                  {preview.completed}/{preview.total}
                </span>
              </div>
              {preview.nextTask && <p className="wrap-anywhere">{preview.nextTask}</p>}
            </div>
          )}
        </>
      )}
      {query.error && (
        <p className="text-sm text-destructive" role="alert">
          {query.error}
        </p>
      )}
      {!detail && !query.error && (
        <p className="text-xs text-muted-foreground" role="status">
          <T>Loading…</T>
        </p>
      )}
      {detail && (
        <>
          {(tab === "body" || (tab === "overview" && !preview?.summary && !preview?.total)) &&
            (detail.body.trim() ? (
              <ChatMarkdown
                text={detail.body}
                cwd={undefined}
                environmentId={environmentId}
                lineBreaks
                previewMarkdownFences={false}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                <T>No description provided.</T>
              </p>
            ))}
          {tab === "overview" && detail.comments[0] && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-medium">
                <T>Latest comment</T>
                <Button variant="ghost" size="sm" onClick={() => choose("comments")}>
                  <T>View comments</T>
                </Button>
              </div>
              <Comment comment={detail.comments[0]} environmentId={environmentId} compact />
            </div>
          )}
          {tab === "comments" && (
            <>
              {pages.length > 0 && (
                <Button variant="outline" size="sm" onClick={() => showPage(pages.slice(0, -1))}>
                  <T>Newer comments</T>
                </Button>
              )}
              {detail.comments.length === 0 && (
                <p className="text-muted-foreground">
                  <T>No comments yet.</T>
                </p>
              )}
              <div className="divide-y divide-border/60">
                {detail.comments.map((comment) => (
                  <Comment key={comment.url} comment={comment} environmentId={environmentId} />
                ))}
              </div>
              {older && (
                <Button variant="outline" size="sm" onClick={() => showPage([...pages, older])}>
                  <T>Older comments</T>
                </Button>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

function Comment({
  comment,
  environmentId,
  compact,
}: {
  comment: BoardItemDetail["comments"][number];
  environmentId: EnvironmentId;
  compact?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const openLink = useOpenLink(null);
  const stamp = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
    Date.parse(comment.createdAt),
  );
  return (
    <article className={compact ? "space-y-1.5" : "space-y-2 py-4"}>
      <a
        className="inline-flex max-w-full items-center gap-2 text-xs text-muted-foreground hover:underline"
        href={comment.url}
        onClick={(event) => {
          event.preventDefault();
          void openLink(comment.url, { event }).catch(console.error);
        }}
      >
        <span className="min-w-0 truncate font-medium text-foreground">
          {comment.author ? "@" + comment.author : gt`Deleted user`}
        </span>
        <time dateTime={comment.createdAt}>{stamp}</time>
        <ExternalLinkIcon className="size-3 shrink-0" />
      </a>
      {compact ? (
        <p className="line-clamp-3 text-sm leading-relaxed whitespace-pre-wrap text-foreground/85 wrap-anywhere">
          {boardCommentExcerpt(comment.body)}
        </p>
      ) : (
        <ChatMarkdown
          text={comment.body}
          cwd={undefined}
          environmentId={environmentId}
          lineBreaks
          previewMarkdownFences={false}
        />
      )}
    </article>
  );
}
