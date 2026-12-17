import { useAtomValue } from "@effect/atom-react";
import {
  boardColumns,
  boardFindings,
  type BoardFilter,
  type BoardFinding,
} from "@t3tools/client-runtime/state/boards";
import {
  botIssueUrl,
  type BoardDirectory,
  type BotProjectItem,
  type EnvironmentId,
  type ProjectBoard,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  BotIcon,
  CalendarDaysIcon,
  CircleCheckIcon,
  CircleDotIcon,
  FilePenIcon,
  KanbanIcon,
  ListIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { BoardItem } from "./BoardItem";
import type { SelectBoard } from "./BoardsPage";

const colors: Readonly<Record<string, string>> = {
  BLUE: "bg-blue-500",
  GREEN: "bg-emerald-500",
  YELLOW: "bg-amber-400",
  ORANGE: "bg-orange-500",
  RED: "bg-red-500",
  PINK: "bg-pink-500",
  PURPLE: "bg-violet-500",
  GRAY: "bg-muted-foreground",
};

export function BoardView({
  environmentId,
  board,
  directory,
  itemId,
  select,
}: {
  environmentId: EnvironmentId;
  board: ProjectBoard;
  directory: BoardDirectory;
  itemId: string | undefined;
  select: SelectBoard;
}) {
  const gt = useGT();
  const input = { boardId: board.id };
  const query = useEnvironmentQuery(serverEnvironment.board({ environmentId, input }));
  const watches = useEnvironmentQuery(
    board.botIds.length ? serverEnvironment.botWatches({ environmentId, input }) : null,
  );
  const canWrite = useAtomValue(serverEnvironment.setBoardStatus.permissionAtom(environmentId));
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [list, setList] = useState(false);
  const dragging = useRef<BotProjectItem | null>(null);
  const [hover, setHover] = useState<string | null>();
  const [move, setMove] = useState<{
    id: string;
    previous: string | null;
    status: string | null;
  }>();
  const project = query.data;
  const writable = !!(canWrite && project?.canUpdate && project.statuses?.length && !query.error);
  const findings = boardFindings(board, watches.data ?? []);
  const columns = project ? boardColumns(project, findings, search, filter) : [];
  const count = columns.reduce((sum, c) => sum + c.items.length, 0);
  const selected = project?.items.find((i) => i.id === itemId);
  const labels = { all: gt`All items`, open: gt`Open`, attention: gt`Needs attention` };
  const today = new Intl.DateTimeFormat("sv-SE").format(query.dataUpdatedAt);
  const forItem = (item: BotProjectItem) =>
    (item.issue ? findings.get(botIssueUrl(item.issue)) : null) ?? [];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 pb-3">
        <div className="min-w-36 flex-1 @2xl/boards:max-w-sm">
          <Input
            type="search"
            size="sm"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={gt`Search issues`}
            aria-label={gt`Filter project items`}
          />
        </div>
        <Select
          value={filter}
          onValueChange={(v) => {
            if (v) setFilter(v);
          }}
        >
          <SelectTrigger size="sm" variant="ghost" aria-label={gt`Filter project items`}>
            <SelectValue>
              {labels[filter]}{" "}
              {project && <span className="text-muted-foreground tabular-nums">{count}</span>}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {(["all", "open", "attention"] as const).map((key) => (
              <SelectItem key={key} value={key}>
                {labels[key]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => setList(!list)}
            aria-label={list ? gt`Board view` : gt`List view`}
            title={list ? gt`Board view` : gt`List view`}
          >
            {list ? <KanbanIcon /> : <ListIcon />}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={!query.data && query.isPending}
            onClick={query.refresh}
            aria-label={gt`Refresh project`}
            title={gt`Refresh project`}
          >
            <RefreshCwIcon />
          </Button>
        </div>
      </div>
      {query.error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {query.error}
        </p>
      )}
      {watches.error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {watches.error}
        </p>
      )}
      {project?.truncated && (
        <p className="mb-2 text-xs text-warning">
          <T>Showing the first 500 project items.</T>
        </p>
      )}
      {!project && !query.error && (
        <p role="status" className="py-6 text-center text-sm text-muted-foreground">
          <T>Checking GitHub…</T>
        </p>
      )}
      {project && !count && (
        <p className="py-6 text-center text-sm text-muted-foreground">
          <T>No matching items.</T>
        </p>
      )}
      {count > 0 && (
        <div
          className={cn(
            "min-h-0 flex-1 overscroll-contain",
            list
              ? "space-y-4 overflow-y-auto"
              : "flex snap-x snap-proximity gap-3 overflow-x-auto pb-2",
          )}
        >
          {columns.map(({ status, color, items }) => {
            if (!items.length && (list || search.trim() || filter !== "all")) return null;
            return (
              <section
                key={status ?? ""}
                aria-label={status ?? gt`No status`}
                onDragOver={(event) => {
                  if (!writable || !dragging.current || dragging.current.status === status) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setHover(status);
                }}
                onDragLeave={(event) => {
                  if (!(
                    event.relatedTarget instanceof Node &&
                    event.currentTarget.contains(event.relatedTarget)
                  ))
                    setHover(undefined);
                }}
                onDrop={(event) => {
                  const item = dragging.current;
                  if (!writable || !item || item.status === status) return;
                  event.preventDefault();
                  dragging.current = null;
                  setHover(undefined);
                  setMove({ id: item.id, previous: item.status, status });
                  select({ board: board.id, item: item.id });
                }}
                className={cn(
                  "flex min-w-0 flex-col",
                  !list &&
                    "min-w-[85%] flex-1 snap-start @lg/boards:min-w-60 @lg/boards:max-w-80 rounded-xl border border-border/60 bg-muted/35 p-2",
                  hover === status && "ring-2 ring-primary/60 ring-inset",
                )}
              >
                <h2 className="flex shrink-0 items-center gap-2 px-1.5 pt-1 pb-3 text-sm font-medium">
                  <span
                    aria-hidden
                    className={cn("size-2.5 shrink-0 rounded-full", colors[color] ?? colors.GRAY)}
                  />
                  <span className="min-w-0 truncate">{status ?? gt`No status`}</span>
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">
                    {items.length}
                  </span>
                </h2>
                <ol
                  className={
                    list
                      ? "divide-y divide-border/60"
                      : "min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-0.5 pb-1"
                  }
                >
                  {items.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        draggable={writable}
                        onDragStart={(event) => {
                          if (!writable) return;
                          dragging.current = item;
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", item.title);
                        }}
                        onDragEnd={() => {
                          dragging.current = null;
                          setHover(undefined);
                        }}
                        onClick={() => {
                          setMove(undefined);
                          select({ board: board.id, item: item.id });
                        }}
                        className={cn(
                          "w-full cursor-pointer rounded-lg text-left text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none",
                          list
                            ? "flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2 py-2.5 hover:bg-muted/60"
                            : "block space-y-2 border border-border/80 bg-background p-3 shadow-xs hover:border-foreground/25 hover:bg-accent/50",
                        )}
                      >
                        <Card item={item} findings={forItem(item)} today={today} list={list} />
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            );
          })}
        </div>
      )}
      {project && selected && (
        <BoardItem
          key={selected.id}
          board={board}
          environmentId={environmentId}
          directory={directory}
          item={selected}
          project={project}
          writable={writable}
          move={move?.id === selected.id ? move : undefined}
          findings={forItem(selected)}
          onClose={() => {
            setMove(undefined);
            select({ board: board.id });
          }}
        />
      )}
      {project && itemId && !selected && (
        <div role="alert" className="flex items-center gap-2 py-2 text-sm">
          <T>This item is no longer on the board.</T>
          <Button variant="ghost" size="sm" onClick={() => select({ board: board.id })}>
            <T>Dismiss</T>
          </Button>
        </div>
      )}
    </>
  );
}

function Card({
  item,
  findings,
  list,
  today,
}: {
  item: BotProjectItem;
  findings: BoardFinding[];
  list: boolean;
  today: string;
}) {
  const issue = item.issue;
  const Icon = !issue ? FilePenIcon : issue.closed ? CircleCheckIcon : CircleDotIcon;
  const count = findings.filter((f) => !f.alert.done).length;
  const gt = useGT();
  return (
    <>
      <span
        className={cn(
          "flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground",
          list && "@xl/boards:w-44",
        )}
      >
        <Icon
          aria-label={!issue ? gt`Draft` : issue.closed ? gt`Closed` : gt`Open`}
          className={cn(
            "size-3.5 shrink-0",
            issue && (issue.closed ? "text-muted-foreground" : "text-success"),
          )}
        />
        {issue ? (
          <>
            <span className="truncate">{issue.repository.split("/").at(-1)}</span>
            <span>#{issue.number}</span>
          </>
        ) : (
          <T>Draft</T>
        )}
        {count > 0 && (
          <span className="ml-auto">
            <Badge variant="info">
              <BotIcon className="size-3" />
              {count}
            </Badge>
          </span>
        )}
      </span>
      <span
        className={cn(
          "block font-medium wrap-anywhere",
          list && "min-w-40 flex-1",
          issue?.closed && "text-muted-foreground",
        )}
      >
        {item.title}
      </span>
      {(item.target || item.candidate) && (
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {item.target && (
            <span
              className={cn(
                "inline-flex items-center gap-1 tabular-nums",
                !issue?.closed && item.target <= today && "text-warning",
              )}
            >
              <CalendarDaysIcon className="size-3.5" />
              {item.target}
            </span>
          )}
          {item.candidate && <span className="min-w-0 truncate">{item.candidate}</span>}
        </span>
      )}
    </>
  );
}
