import { useAtomValue } from "@effect/atom-react";
import {
  boardFindings,
  boardViewItems,
  type BoardFilter,
} from "@t3tools/client-runtime/state/boards";
import { boardFields, boardGroups, boardViews, githubViewUrl } from "@t3tools/shared/boardViews";
import {
  BoardViewId,
  botIssueUrl,
  type BoardDirectory,
  type BoardViewSpec,
  type BotProject,
  type BotProjectItem,
  type EnvironmentId,
  type ProjectBoard,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  CopyIcon,
  CornerDownLeftIcon,
  ExternalLinkIcon,
  ListFilterIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  Settings2Icon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { useOpenLink } from "~/browser/useOpenLink";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { BoardItem } from "./BoardItem";
import { BoardKanban } from "./BoardKanban";
import { BoardTable } from "./BoardTable";
import { BoardTimeline } from "./BoardTimeline";
import { BoardViewEditor, layoutIcons, type ViewAction } from "./BoardViewEditor";
import type { SelectBoard } from "./BoardsPage";

const storedView = Schema.NullOr(BoardViewId);
type Props = {
  environmentId: EnvironmentId;
  board: ProjectBoard;
  directory: BoardDirectory;
  itemId: string | undefined;
  view: string | undefined;
  select: SelectBoard;
};

export function BoardView(props: Props) {
  const { environmentId, board, select, view: requested } = props;
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.board({ environmentId, input: { boardId: board.id } }),
  );
  const [saved, save] = useLocalStorage(
    `board.view.${environmentId}.${board.id}`,
    null,
    storedView,
  );
  const project = query.data;
  const views = boardViews(project, board);
  if (!project?.catalog?.views.length) {
    const defaults = { filter: "", sort: [], fields: [], columns: null, groupBy: null };
    views.unshift(
      { ...defaults, id: "list", name: gt`Table`, layout: "table", groupBy: "Status" },
      { ...defaults, id: "board", name: gt`Board`, layout: "board", columns: "Status" },
      {
        ...defaults,
        id: "timeline",
        name: gt`Roadmap`,
        layout: "roadmap",
        groupBy: project?.items.some((i) => i.preview?.epic) ? "Epic" : null,
        sort: [{ field: "Start", direction: "ASC" }],
      },
    );
  }
  const id = requested ?? saved;
  const legacyLayout =
    id === "timeline" ? "roadmap" : id === "list" ? "table" : id === "board" ? "board" : null;
  const current =
    views.find((v) => v.id === id) ?? views.find((v) => v.layout === legacyLayout) ?? views[0]!;
  const choose = (next: string) => {
    save(next);
    select({ board: board.id, view: next });
  };
  return (
    <>
      {query.error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 py-3 text-sm text-destructive"
        >
          {query.error}
          <Button size="sm" variant="outline" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      )}
      {project ? (
        <Workspace
          key={current.id}
          {...props}
          views={views}
          original={current}
          project={project}
          choose={choose}
          refresh={query.refresh}
          stale={!!query.error}
        />
      ) : (
        !query.error && (
          <p role="status" className="py-6 text-center text-sm text-muted-foreground">
            <T>Checking GitHub…</T>
          </p>
        )
      )}
    </>
  );
}

function Workspace({
  environmentId,
  board,
  directory,
  itemId,
  select,
  views,
  original,
  project,
  choose,
  refresh,
  stale,
}: Props & {
  views: readonly BoardViewSpec[];
  original: BoardViewSpec;
  project: BotProject;
  choose: (id: string) => void;
  refresh: () => void;
  stale: boolean;
}) {
  const gt = useGT();
  const openLink = useOpenLink(null);
  const input = { boardId: board.id };
  const watches = useEnvironmentQuery(
    board.botIds.length ? serverEnvironment.botWatches({ environmentId, input }) : null,
  );
  const canWrite = useAtomValue(serverEnvironment.setBoardStatus.permissionAtom(environmentId));
  const writable = !!(canWrite && project.canUpdate && project.statuses?.length && !stale);
  const supportsViews = project.catalog !== undefined;
  const [draft, setDraft] = useState<BoardViewSpec>();
  const view = draft ?? original;
  const dirty = !!draft && !Equal.equals(original, draft);
  const local = original.id.startsWith("local-");
  const [editor, setEditor] = useState<{
    action: ViewAction;
    original: BoardViewSpec;
    view: BoardViewSpec;
  }>();
  const edit = (action: ViewAction) => setEditor({ action, original, view });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [epic, setEpic] = useState("");
  const [move, setMove] = useState<{
    id: string;
    previous: string | null;
    status: string | null;
  }>();
  const matched = useEnvironmentQuery(
    view.filter && supportsViews
      ? serverEnvironment.boardMatches({ environmentId, input: { ...input, filter: view.filter } })
      : null,
  );
  const findings = boardFindings(board, watches.data ?? []);
  const forItem = (item: BotProjectItem) =>
    (item.issue ? findings.get(botIssueUrl(item.issue)) : null) ?? [];
  const fields = boardFields(project);
  const epics = [
    ...new Set(project.items.flatMap((i) => (i.preview?.epic ? [i.preview.epic] : []))),
  ];
  const currentEpic = epics.includes(epic) ? epic : "";
  const items = boardViewItems(project, view, matched.data, findings, search, filter, currentEpic);
  const groups = boardGroups(items, fields, view.groupBy);
  const selected = project.items.find((i) => i.id === itemId);
  const today = new Intl.DateTimeFormat("sv-SE").format(new Date(useNowMinute() + "Z"));
  const loading = !!view.filter && !matched.data && !matched.error;
  const labels = { all: gt`All items`, open: gt`Open`, attention: gt`Needs attention` };
  const filtered = !!(currentEpic || search || filter !== "all");
  const resetLocal = () => {
    setFilter("all");
    setEpic("");
    setSearch("");
  };
  const openItem = (item: BotProjectItem) => {
    setMove(undefined);
    select({ board: board.id, item: item.id, view: original.id });
  };
  const shared = {
    view,
    fields,
    groups,
    hasFinding: (item: BotProjectItem) => forItem(item).some((entry) => !entry.alert.done),
    onOpen: openItem,
  };
  return (
    <>
      <nav
        aria-label={gt`Project view`}
        className="flex shrink-0 items-end overflow-x-auto overscroll-contain border-b border-border"
      >
        {views.map((entry) => {
          const active = entry.id === original.id;
          const Icon = layoutIcons[active ? view.layout : entry.layout];
          return (
            <div
              key={entry.id}
              className={cn(
                "flex h-10 shrink-0 items-center gap-1 rounded-t-lg border border-transparent px-2 text-sm",
                active
                  ? "border-border border-b-background bg-background font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              <button
                type="button"
                aria-current={active ? "page" : undefined}
                ref={
                  active
                    ? (node) => {
                        node?.scrollIntoView({ block: "nearest", inline: "nearest" });
                      }
                    : undefined
                }
                onClick={() => {
                  if (!active) choose(entry.id);
                }}
                className="flex h-full max-w-60 cursor-pointer items-center gap-2 px-1.5"
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{entry.name}</span>
                {active && dirty && (
                  <span
                    className="size-1.5 rounded-full bg-warning"
                    aria-label={gt`Unsaved changes`}
                  />
                )}
              </button>
              {active && supportsViews && (
                <Menu>
                  <MenuTrigger
                    render={
                      <Button size="icon-micro" variant="ghost-muted" aria-label={gt`View menu`} />
                    }
                  >
                    <ChevronDownIcon />
                  </MenuTrigger>
                  <MenuPopup align="start">
                    <MenuItem onClick={() => edit("edit")}>
                      <Settings2Icon />
                      <T>View options</T>
                    </MenuItem>
                    <MenuItem onClick={() => edit("duplicate")}>
                      <CopyIcon />
                      <T>Duplicate view</T>
                    </MenuItem>
                    {local && (
                      <MenuItem onClick={() => edit("rename")}>
                        <PencilIcon />
                        <T>Rename view</T>
                      </MenuItem>
                    )}
                    {dirty && (
                      <MenuItem onClick={() => setDraft(undefined)}>
                        <RotateCcwIcon />
                        <T>Discard changes</T>
                      </MenuItem>
                    )}
                    {entry.id.startsWith("github-") && (
                      <MenuItem
                        onClick={(event) =>
                          void openLink(githubViewUrl(board, entry.id), {
                            event,
                          }).catch(console.error)
                        }
                      >
                        <ExternalLinkIcon />
                        <T>Open in GitHub</T>
                      </MenuItem>
                    )}
                    {local && (
                      <>
                        <MenuSeparator />
                        <MenuItem variant="destructive" onClick={() => edit("delete")}>
                          <Trash2Icon />
                          <T>Delete view</T>
                        </MenuItem>
                      </>
                    )}
                  </MenuPopup>
                </Menu>
              )}
            </div>
          );
        })}
        {supportsViews && (
          <div className="flex h-10 shrink-0 items-center px-1">
            <Button variant="ghost-muted" size="sm" onClick={() => edit("new")}>
              <PlusIcon />
              <T>New view</T>
            </Button>
          </div>
        )}
      </nav>
      <div className="flex shrink-0 flex-wrap items-center gap-2 py-2.5">
        <div className="min-w-40 flex-1">
          <BoardSearch
            key={view.filter}
            value={supportsViews ? view.filter : search}
            loading={loading}
            count={items.length}
            local={!supportsViews}
            onSubmit={(filter) =>
              supportsViews ? setDraft({ ...view, filter }) : setSearch(filter)
            }
          />
        </div>
        {dirty && (
          <>
            {supportsViews && (
              <Button size="sm" variant="outline" onClick={() => edit("edit")}>
                {local ? gt`Save changes` : gt`Save a copy`}
              </Button>
            )}
            <Button
              size="icon-sm"
              variant="ghost-muted"
              title={gt`Discard changes`}
              aria-label={gt`Discard changes`}
              onClick={() => setDraft(undefined)}
            >
              <RotateCcwIcon />
            </Button>
          </>
        )}
        <Popover>
          <PopoverTrigger
            render={
              <Button
                size="icon-sm"
                variant={filtered ? "secondary" : "ghost-muted"}
                aria-label={gt`Filter project items`}
                title={gt`Filter project items`}
              />
            }
          >
            <ListFilterIcon />
          </PopoverTrigger>
          <PopoverPopup align="end">
            <div className="grid w-64 max-w-full gap-3">
              <Input
                size="sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={gt`Search issues`}
                aria-label={gt`Search issues`}
              />
              <Select
                value={filter}
                onValueChange={(v) => {
                  if (v) setFilter(v);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Filter project items`}>
                  <SelectValue>{labels[filter]}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {(["all", "open", "attention"] as const).map((key) => (
                    <SelectItem key={key} value={key}>
                      {labels[key]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              {epics.length > 0 && (
                <Select value={currentEpic} onValueChange={(v) => setEpic(v ?? "")}>
                  <SelectTrigger size="sm" aria-label={gt`Epic`}>
                    <SelectValue>{currentEpic || gt`All epics`}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="">
                      <T>All epics</T>
                    </SelectItem>
                    {epics.map((label) => (
                      <SelectItem key={label} value={label}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              )}
              {filtered && (
                <Button size="sm" variant="ghost" onClick={resetLocal}>
                  <T>Clear filters</T>
                </Button>
              )}
            </div>
          </PopoverPopup>
        </Popover>
        {supportsViews && (
          <Button size="sm" variant="outline" onClick={() => edit("edit")}>
            <Settings2Icon />
            <T>View</T>
          </Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Refresh project`}
          title={gt`Refresh project`}
          onClick={refresh}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      {project.catalog === null && (
        <p role="alert" className="pb-2 text-xs text-warning">
          <T>GitHub views could not be loaded. Refresh to try again.</T>
        </p>
      )}
      {project.catalog?.truncated && (
        <p className="pb-2 text-xs text-warning">
          <T>Showing up to 100 GitHub views and fields.</T>
        </p>
      )}
      {watches.error && (
        <p role="alert" className="pb-2 text-sm text-destructive">
          {watches.error}
        </p>
      )}
      {(project.truncated || matched.data?.truncated) && (
        <p className="pb-2 text-xs text-warning">
          <T>Showing the first 500 project items.</T>
        </p>
      )}
      {matched.error ? (
        <div className="flex items-center gap-2 py-2 text-sm text-destructive" role="alert">
          <T>Could not apply the GitHub filter.</T>
          <Button size="sm" variant="outline" onClick={matched.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : loading ? (
        <p role="status" className="py-6 text-center text-sm text-muted-foreground">
          <T>Checking GitHub…</T>
        </p>
      ) : !items.length ? (
        <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
          <T>No matching items.</T>
          {(view.filter || filtered) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                resetLocal();
                setDraft({ ...view, filter: "" });
              }}
            >
              <T>Clear filters</T>
            </Button>
          )}
        </div>
      ) : view.layout === "roadmap" ? (
        <BoardTimeline {...shared} today={today} onChange={setDraft} />
      ) : view.layout === "table" ? (
        <BoardTable {...shared} onChange={setDraft} />
      ) : (
        <BoardKanban
          {...shared}
          writable={writable}
          onMove={(item, status) => {
            setMove({ id: item.id, status, previous: item.status });
            select({ board: board.id, item: item.id, view: original.id });
          }}
        />
      )}
      {selected && (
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
            select({ board: board.id, view: original.id });
          }}
        />
      )}
      {itemId && !selected && (
        <div role="alert" className="flex items-center gap-2 py-2 text-sm">
          <T>This item is no longer on the board.</T>
          <Button size="sm" variant="ghost" onClick={() => select({ board: board.id })}>
            <T>Dismiss</T>
          </Button>
        </div>
      )}
      {editor && (
        <BoardViewEditor
          {...editor}
          board={board}
          fields={fields}
          environmentId={environmentId}
          onClose={() => setEditor(undefined)}
          onApply={(next) => {
            setDraft(next);
            setEditor(undefined);
          }}
          onSaved={(id) => {
            setDraft(undefined);
            setEditor(undefined);
            choose(id ?? views.find((v) => v.id !== original.id)?.id ?? "list");
          }}
        />
      )}
    </>
  );
}

function BoardSearch({
  value,
  count,
  loading,
  local,
  onSubmit,
}: {
  value: string;
  count: number;
  loading: boolean;
  local: boolean;
  onSubmit: (value: string) => void;
}) {
  const gt = useGT();
  const [text, setText] = useState(value);
  const apply = () => {
    setText(text.trim());
    onSubmit(text.trim());
  };
  return (
    <InputGroup>
      <InputGroupAddon>
        <SearchIcon className="text-muted-foreground" />
      </InputGroupAddon>
      <InputGroupInput
        value={local ? value : text}
        maxLength={2048}
        placeholder={local ? gt`Search issues` : gt`Filter items or enter a GitHub query`}
        aria-label={gt`Filter project items`}
        onChange={(e) => (local ? onSubmit(e.target.value) : setText(e.target.value))}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") apply();
          if (event.key === "Escape") setText(value);
        }}
      />
      <InputGroupAddon align="inline-end">
        {!local && text !== value ? (
          <Button size="xs" variant="ghost" onClick={apply}>
            <CornerDownLeftIcon />
            <T>Apply</T>
          </Button>
        ) : (
          <span
            className="rounded-full bg-muted px-2 text-xs font-medium text-muted-foreground tabular-nums"
            aria-live="polite"
          >
            {loading ? "…" : count}
          </span>
        )}
        {(text || value) && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Clear filter`}
            onClick={() => {
              setText("");
              onSubmit("");
            }}
          >
            <XIcon />
          </Button>
        )}
      </InputGroupAddon>
    </InputGroup>
  );
}
