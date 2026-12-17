import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  GitHubProjectUrl,
  projectBoardId,
  projectBoardUrl,
  type BoardChange,
  type BoardDirectory,
  type EnvironmentId,
  type ProjectBoard,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BotIcon,
  ExternalLinkIcon,
  KanbanIcon,
  PlusIcon,
  RefreshCwIcon,
  Settings2Icon,
} from "lucide-react";
import { useState } from "react";
import { useOpenLink } from "~/browser/useOpenLink";
import { isElectron } from "~/env";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogPopup,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { BoardBots } from "./BoardBots";
import { BoardView } from "./BoardView";

const isProjectUrl = Schema.is(GitHubProjectUrl);

type Search = {
  machine?: string;
  board?: string;
  item?: string;
  bot?: string;
  view?: string;
};
export type SelectBoard = (next: Omit<Search, "machine">) => void;

export function BoardsPage(search: Search) {
  const gt = useGT();
  const navigate = useNavigate();
  const primary = usePrimaryEnvironmentId();
  const available = useEnvironments().environments.filter(
    (e) =>
      e.connection.phase === "connected" && e.serverConfig?.environment.capabilities.projectBoards,
  );
  const selected = search.machine
    ? available.find((e) => e.environmentId === search.machine)
    : (available.find((e) => e.environmentId === primary) ?? available[0]);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="flex items-center gap-2 text-sm font-medium">
          <KanbanIcon className="size-4 text-muted-foreground" />
          <T>Boards</T>
        </h1>
        {(available.length > 1 || (!selected && available.length > 0)) && (
          <div className="ml-auto min-w-0 [-webkit-app-region:no-drag]">
            <Select
              value={selected?.environmentId ?? ""}
              onValueChange={(machine) => {
                if (machine) void navigate({ to: "/boards", search: { machine } });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Environment`}>
                <SelectValue>{selected?.label ?? gt`Select environment`}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {available.map((env) => (
                  <SelectItem key={env.environmentId} value={env.environmentId}>
                    {env.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
      </WorkspacePageHeader>
      {selected ? (
        <BoardLibrary
          key={selected.environmentId}
          environmentId={selected.environmentId}
          search={search}
        />
      ) : (
        <p className="p-6 text-sm text-muted-foreground">
          <T>Connect to a server with boards enabled.</T>
        </p>
      )}
    </SidebarInset>
  );
}

function BoardLibrary({ environmentId, search }: { environmentId: EnvironmentId; search: Search }) {
  const gt = useGT();
  const navigate = useNavigate();
  const allowed = useAtomValue(serverEnvironment.changeBoard.permissionAtom(environmentId));
  const directory = useEnvironmentQuery(
    allowed ? serverEnvironment.boards({ environmentId, input: {} }) : null,
  );
  const [dialog, setDialog] = useState<"add" | "settings" | "bots" | null>(null);
  const openLink = useOpenLink(null);
  if (!allowed)
    return (
      <p className="p-6 text-sm text-muted-foreground">
        <T>You need permission to operate threads on this server.</T>
      </p>
    );
  if (directory.error)
    return (
      <div className="flex items-center gap-3 p-6 text-sm">
        <p role="alert">{directory.error}</p>
        <Button variant="outline" size="sm" onClick={directory.refresh}>
          <RefreshCwIcon />
          <T>Retry</T>
        </Button>
      </div>
    );
  if (!directory.data)
    return (
      <p className="p-6 text-sm text-muted-foreground">
        <T>Loading…</T>
      </p>
    );
  const data = directory.data;
  const active = data.boards.filter((b) => !b.archived);
  const archived = data.boards.filter((b) => b.archived);
  const board = search.board ? active.find((b) => b.id === search.board) : active[0];
  const select: SelectBoard = (next) => {
    setDialog(null);
    void navigate({
      to: "/boards",
      search: {
        machine: environmentId,
        ...(next.board === board?.id && search.view && { view: search.view }),
        ...next,
      },
      replace: true,
    });
  };
  const members =
    board?.botIds.filter((id) => data.bots.some((b) => id === b.id && !b.archived)) ?? [];
  return (
    <main className="@container/boards flex min-h-0 min-w-0 flex-1 flex-col px-3 pb-3 sm:px-4">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 pt-2 pb-1.5">
        {active.length > 0 && (
          <div className="min-w-36 max-w-sm">
            <Select
              value={board?.id ?? ""}
              onValueChange={(id) => {
                if (id) select({ board: id });
              }}
            >
              <SelectTrigger variant="ghost" aria-label={gt`Board`}>
                <SelectValue>
                  <span className="block truncate text-base font-semibold">
                    {board?.name ?? gt`Select board`}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {active.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        {board && (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              title={gt`Open in GitHub`}
              aria-label={gt`Open in GitHub`}
              onClick={(event) =>
                void openLink(board.githubProject, { event }).catch(console.error)
              }
            >
              <ExternalLinkIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              title={gt`Board settings`}
              aria-label={gt`Board settings`}
              onClick={() => setDialog("settings")}
            >
              <Settings2Icon />
            </Button>
          </>
        )}
        {active.length > 0 && (
          <Button
            variant="ghost"
            size="icon-sm"
            title={gt`Add board`}
            aria-label={gt`Add board`}
            onClick={() => setDialog("add")}
          >
            <PlusIcon />
          </Button>
        )}
        {board && (
          <div className="ml-auto">
            <Button size="sm" variant="outline" onClick={() => setDialog("bots")}>
              <BotIcon />
              <T>Bots</T> {members.length}
            </Button>
          </div>
        )}
      </div>
      {board ? (
        <BoardView
          key={board.id}
          board={board}
          directory={data}
          environmentId={environmentId}
          itemId={search.item}
          view={search.view}
          select={select}
        />
      ) : (
        <section className="mx-auto my-auto max-w-md space-y-4 text-center text-sm">
          <KanbanIcon className="mx-auto size-8 text-muted-foreground" />
          <h2 className="text-lg font-semibold">
            {active.length || search.board ? gt`Board unavailable` : gt`Add a GitHub Project`}
          </h2>
          <p className="text-muted-foreground">
            <T>Track issues here and invite bots to review them with you.</T>
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {active.length > 0 && (
              <Button variant="outline" onClick={() => select({})}>
                <T>Boards</T>
              </Button>
            )}
            <Button onClick={() => setDialog("add")}>
              <PlusIcon />
              <T>Add board</T>
            </Button>
            {archived.length > 0 && (
              <Button variant="outline" onClick={() => setDialog("settings")}>
                <ArchiveRestoreIcon />
                <T>Archived boards</T>
              </Button>
            )}
          </div>
        </section>
      )}
      {board && (dialog === "bots" || search.bot) && (
        <BoardBots
          board={board}
          directory={data}
          environmentId={environmentId}
          botId={search.bot}
          select={select}
        />
      )}
      {(dialog === "settings" || dialog === "add") && (
        <BoardEditor
          key={`${dialog}:${board?.id ?? ""}`}
          environmentId={environmentId}
          directory={data}
          board={dialog === "settings" ? board : undefined}
          adding={dialog === "add"}
          select={select}
          onClose={() => setDialog(null)}
        />
      )}
    </main>
  );
}

function BoardEditor({
  environmentId,
  directory,
  board,
  adding,
  select,
  onClose,
}: {
  environmentId: EnvironmentId;
  directory: BoardDirectory;
  board: ProjectBoard | undefined;
  adding: boolean;
  select: SelectBoard;
  onClose: () => void;
}) {
  const gt = useGT();
  const change = useAtomCommand(serverEnvironment.changeBoard, { reportFailure: false });
  const [value, setValue] = useState(board?.name ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const url = projectBoardUrl(value);
  const viewNumber = adding
    ? /\/views\/([1-9]\d*)\/?$/.exec(value.trim().replace(/[?#].*$/, ""))?.[1]
    : undefined;
  const open = (board: string) =>
    select({ board, ...(viewNumber && { view: "github-" + viewNumber }) });
  const archived = directory.boards.filter((b) => b.archived);
  const existing = adding ? directory.boards.find((b) => b.id === projectBoardId(url)) : undefined;
  const save = async (input: BoardChange) => {
    if (busy) return;
    setError(undefined);
    setBusy(true);
    const result = await change({ environmentId, input });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setError(String(squashAtomCommandFailure(result)));
      return;
    }
    if (input.type === "archive" && input.archived) select({});
    else open(result.value.boardId);
  };
  const valid = adding ? isProjectUrl(url) : !!value.trim() && value.trim() !== board?.name;
  const submit = () => {
    if (archiving && board)
      return void save({ type: "archive", boardId: board.id, archived: true });
    if (!valid || busy) return;
    if (board) return void save({ type: "rename", boardId: board.id, name: value.trim() });
    if (existing)
      return existing.archived
        ? void save({ type: "archive", boardId: existing.id, archived: false })
        : open(existing.id);
    void save({ type: "add", githubProject: url });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {archiving
              ? gt`Archive board?`
              : adding
                ? gt`Add board`
                : board
                  ? gt`Board settings`
                  : gt`Archived boards`}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            {archiving ? (
              <p>
                <T>
                  This pauses the board’s watches. GitHub issues and T3 threads stay intact. You can
                  restore the board later.
                </T>
              </p>
            ) : (
              <>
                {(board || adding) && (
                  <label className="block space-y-2">
                    <span>{board ? gt`Board name` : gt`GitHub Project URL`}</span>
                    <Input
                      type={adding ? "url" : "text"}
                      placeholder={adding ? "https://github.com/orgs/…/projects/1" : undefined}
                      value={value}
                      maxLength={adding ? 2048 : 120}
                      disabled={busy}
                      onChange={(e) => setValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) submit();
                      }}
                    />
                  </label>
                )}
                {board && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground wrap-anywhere">
                      {board.githubProject}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setArchiving(true)}
                    >
                      <ArchiveIcon />
                      <T>Archive board</T>
                    </Button>
                  </div>
                )}
                {!adding && archived.length > 0 && (
                  <div className="space-y-2">
                    {board && (
                      <h3 className="font-medium">
                        <T>Archived boards</T>
                      </h3>
                    )}
                    {archived.map((b) => (
                      <div key={b.id} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate">{b.name}</span>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            void save({ type: "archive", boardId: b.id, archived: false })
                          }
                        >
                          <ArchiveRestoreIcon />
                          <T>Restore</T>
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => (archiving ? setArchiving(false) : onClose())}
          >
            <T>Cancel</T>
          </Button>
          {(adding || board) && (
            <Button size="sm" disabled={busy || (!archiving && !valid)} onClick={submit}>
              {archiving
                ? gt`Archive board`
                : board
                  ? gt`Save`
                  : existing?.archived
                    ? gt`Restore`
                    : existing
                      ? gt`Open board`
                      : busy
                        ? gt`Checking GitHub…`
                        : gt`Add board`}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
