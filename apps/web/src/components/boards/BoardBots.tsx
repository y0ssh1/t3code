import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { type BoardDirectory, type EnvironmentId, type ProjectBoard } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T } from "gt-react";
import { ArrowUpRightIcon, BotIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { BotFindings } from "../bots/BotFindings";
import { useBotThread } from "../bots/useBotThread";
import { WatchDetails, useBotWatch } from "../bots/WatchDetails";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogTitle, DialogPopup, DialogPanel } from "../ui/dialog";
import type { SelectBoard } from "./BoardsPage";

export function BoardBots({
  environmentId,
  board,
  directory,
  botId,
  select,
}: {
  environmentId: EnvironmentId;
  board: ProjectBoard;
  directory: BoardDirectory;
  botId: string | undefined;
  select: SelectBoard;
}) {
  const change = useAtomCommand(serverEnvironment.changeBoard, { reportFailure: false });
  const supportsDrive = !!useServerConfigs().get(environmentId)?.environment.capabilities.botDrive;
  const bots = useEnvironmentQuery(serverEnvironment.personalBots({ environmentId, input: {} }));
  const summaries = useEnvironmentQuery(serverEnvironment.botWatches({ environmentId, input: {} }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const review = useBotThread(environmentId, bots.refresh);
  const members = directory.bots.filter((b) => board.botIds.includes(b.id));
  const available = directory.bots.filter((b) => !b.archived && !board.botIds.includes(b.id));
  const selected =
    members.find((b) => b.id === botId) ?? members.find((b) => !b.archived) ?? members[0];
  const bot = bots.data?.profiles.find((b) => b.id === selected?.id);
  const query = useBotWatch(
    environmentId,
    bot && !bot.archived ? { botId: bot.id, boardId: board.id } : null,
  );
  const disabled = busy || review.busy;
  const choose = (id: string) => {
    setError(undefined);
    setRemoving(undefined);
    select({ board: board.id, bot: id });
  };
  const update = async (id: string, joined: boolean) => {
    if (disabled) return;
    setError(undefined);
    setBusy(true);
    const result = await change({
      environmentId,
      input: { type: "member", boardId: board.id, botId: id, joined },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setError(String(squashAtomCommandFailure(result)));
      return;
    }
    setRemoving(undefined);
    if (joined) choose(id);
    else select({ board: board.id });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !disabled) select({ board: board.id });
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <BotIcon />
            <T>Bots</T>
            <span className="min-w-0 truncate text-muted-foreground">· {board.name}</span>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            {members.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {members.map((b) => {
                  const pending = summaries.data?.find(
                    (w) => w.boardId === board.id && w.botId === b.id,
                  )?.pending;
                  return (
                    <button
                      type="button"
                      key={b.id}
                      aria-pressed={b.id === selected?.id}
                      disabled={disabled}
                      className={cn(
                        "flex max-w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-accent",
                        b.id === selected?.id ? "bg-accent font-medium" : "text-muted-foreground",
                      )}
                      onClick={() => choose(b.id)}
                    >
                      <span className="truncate">{b.name}</span>
                      {b.archived ? (
                        <Badge variant="secondary">
                          <T>Archived</T>
                        </Badge>
                      ) : pending ? (
                        <Badge variant="info">{pending}</Badge>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
            {selected && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  to="/bots"
                  search={{ machine: environmentId, bot: selected.id }}
                  className="inline-flex min-w-0 items-center gap-1 font-medium hover:underline"
                >
                  <span className="truncate">{selected.name}</span>
                  <ArrowUpRightIcon className="size-3.5 shrink-0" />
                </Link>
                {removing !== selected.id && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => setRemoving(selected.id)}
                  >
                    <T>Remove from board</T>
                  </Button>
                )}
              </div>
            )}
            {selected && removing === selected.id && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3 text-xs">
                <p className="min-w-40 flex-1">
                  <T>
                    Removing this bot pauses its watch on this board. Other watches stay active.
                  </T>
                </p>
                <Button
                  size="sm"
                  disabled={disabled}
                  variant="outline"
                  onClick={() => setRemoving(undefined)}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  size="sm"
                  disabled={disabled}
                  onClick={() => void update(selected.id, false)}
                >
                  <T>Remove</T>
                </Button>
              </div>
            )}
            {selected?.archived ? (
              <p className="text-muted-foreground">
                <T>Bot archived</T>
              </p>
            ) : (
              bot &&
              bots.data && (
                <div className="space-y-4" key={bot.id}>
                  <WatchDetails
                    supportsDrive={supportsDrive}
                    environmentId={environmentId}
                    bot={{ ...bot, githubProject: board.githubProject }}
                    query={query}
                    disabled={disabled}
                  />
                  {query.watch?.details && (
                    <BotFindings
                      environmentId={environmentId}
                      bot={bot}
                      disabled={disabled}
                      watch={query.watch}
                      threads={bots.data.threads.filter(
                        (t) => t.botId === bot.id && (!t.boardId || t.boardId === board.id),
                      )}
                      launcher={review}
                    />
                  )}
                </div>
              )
            )}
            {(error || bots.error) && (
              <p className="text-destructive" role="alert">
                {error ?? bots.error}
              </p>
            )}
            <section className="space-y-2 border-t border-border/60 pt-4">
              <h3 className="font-medium">
                <T>Add a bot</T>
              </h3>
              <p className="text-xs text-muted-foreground">
                <T>
                  Adding a bot gives it access to this board. Watching starts only when you choose
                  sources and start a watch.
                </T>
              </p>
              {available.map((b) => (
                <div key={b.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">{b.name}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => void update(b.id, true)}
                  >
                    <PlusIcon />
                    <T>Add</T>
                  </Button>
                </div>
              ))}
              <Link
                to="/bots"
                search={{ machine: environmentId }}
                className="inline-flex items-center gap-1 py-1 text-sm text-muted-foreground hover:text-foreground hover:underline"
              >
                <T>Manage bots</T>
                <ArrowUpRightIcon className="size-3.5" />
              </Link>
            </section>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
