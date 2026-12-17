import { useAtomValue } from "@effect/atom-react";
import { resolveBoardFinding, type BoardFinding } from "@t3tools/client-runtime/state/boards";
import { boardFields } from "@t3tools/shared/boardViews";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  botIssueUrl,
  type BoardDirectory,
  type BotProject,
  type BotProjectItem,
  type EnvironmentId,
  type ProjectBoard,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, BotIcon, ExternalLinkIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useOpenLink } from "~/browser/useOpenLink";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { WatchFinding } from "../bots/WatchInbox";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogTitle, DialogPopup, DialogPanel } from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useBoardBot } from "./BoardBots";
import { ExtraFields } from "./BoardCells";
import { BoardThreads } from "./BoardThreads";
import { BoardContent, type ContentTab } from "./BoardContent";

export function BoardItem({
  environmentId,
  board,
  project,
  item,
  writable,
  move,
  directory,
  findings,
  onClose,
}: {
  environmentId: EnvironmentId;
  board: ProjectBoard;
  project: BotProject;
  item: BotProjectItem;
  writable: boolean;
  move: { previous: string | null; status: string | null } | undefined;
  directory: BoardDirectory;
  findings: BoardFinding[];
  onClose: () => void;
}) {
  const gt = useGT();
  const openLink = useOpenLink(null);
  const [edit, setEdit] = useState(move);
  const panel = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<ContentTab>("overview");
  const status = edit ? edit.status : item.status;
  const stale = !!edit && edit.previous !== item.status;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const update = useAtomCommand(serverEnvironment.setBoardStatus, { reportFailure: false });
  const issue = item.issue;
  const url = issue ? botIssueUrl(issue) : board.githubProject;
  const changeStatus = async () => {
    if (!writable || busy || !edit || stale || status === item.status) return;
    setBusy(true);
    setError(undefined);
    const result = await update({
      environmentId,
      input: { boardId: board.id, itemId: item.id, status, previous: edit.previous },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setError(String(squashAtomCommandFailure(result)));
      return;
    }
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <a
            href={url}
            className="inline-flex max-w-full items-center gap-1 text-xs text-muted-foreground hover:underline"
            onClick={(event) => {
              event.preventDefault();
              void openLink(url, { event }).catch(console.error);
            }}
          >
            <span className="truncate">
              {issue ? `${issue.repository}#${issue.number}` : gt`Draft`}
            </span>
            <ExternalLinkIcon className="size-3.5 shrink-0" />
          </a>
          <DialogTitle>
            <span className="min-w-0 wrap-anywhere">{item.title}</span>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel ref={panel} scrollFade={false}>
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground wrap-anywhere">
              {issue?.closed && (
                <span>
                  <T>Closed</T>
                </span>
              )}
              {item.preview?.epic && (
                <span className="font-medium text-foreground">{item.preview.epic}</span>
              )}
              {item.start && <span>{gt`Start ${{ date: item.start }}`}</span>}
              {item.target && <span>{gt`Review ${{ date: item.target }}`}</span>}
              {!!item.preview?.assignees.length && (
                <span>
                  {gt`Assigned to ${{ name: item.preview.assignees.map((a) => "@" + a).join(", ") }}`}
                </span>
              )}
              {item.candidate && <span>{gt`Candidate ${{ name: item.candidate }}`}</span>}
              {issue?.parent && <span>{gt`Parent #${{ number: issue.parent }}`}</span>}
            </div>
            <section className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  <T>Status</T>
                </span>
                {edit && edit.status !== item.status && (
                  <>
                    <span className="wrap-anywhere">{item.status ?? gt`No status`}</span>
                    <ArrowRightIcon className="size-3.5" />
                  </>
                )}
                {writable ? (
                  <div className="min-w-36 flex-1">
                    <Select
                      value={status ?? ""}
                      disabled={busy}
                      onValueChange={(value) => {
                        setError(undefined);
                        setEdit({ previous: item.status, status: value || null });
                      }}
                    >
                      <SelectTrigger size="sm" aria-label={gt`Status`}>
                        <SelectValue>{status ?? gt`No status`}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        <SelectItem value="">
                          <T>No status</T>
                        </SelectItem>
                        {project.statuses?.map((s) => (
                          <SelectItem key={s.name} value={s.name}>
                            {s.name}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                ) : (
                  <span>{item.status ?? gt`No status`}</span>
                )}
                {writable && edit && (stale || status !== item.status) && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setEdit(undefined);
                        setError(undefined);
                      }}
                    >
                      <T>Cancel</T>
                    </Button>
                    <Button size="sm" disabled={busy || stale} onClick={() => void changeStatus()}>
                      <T>Update GitHub</T>
                    </Button>
                  </>
                )}
              </div>
              {stale && !busy ? (
                <p role="alert" className="text-xs text-warning">
                  <T>
                    The status changed while you were editing. Check the latest status and choose
                    again.
                  </T>
                </p>
              ) : (
                error && (
                  <p role="alert" className="text-xs text-destructive">
                    {error}
                  </p>
                )
              )}
            </section>
            {tab === "overview" && <ExtraFields item={item} fields={boardFields(project)} />}
            {item.preview && (
              <BoardContent
                environmentId={environmentId}
                boardId={board.id}
                item={item}
                tab={tab}
                onTab={(next) => {
                  panel.current?.scrollIntoView({ block: "start" });
                  setTab(next);
                }}
              />
            )}
            <div className="space-y-4" hidden={tab !== "overview"}>
              {issue && (
                <BoardThreads
                  environmentId={environmentId}
                  board={board}
                  issue={issue}
                  item={item}
                  disabled={busy}
                />
              )}
              {findings.length > 0 && (
                <Suggestions
                  environmentId={environmentId}
                  board={board}
                  directory={directory}
                  findings={findings}
                />
              )}
            </div>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function Suggestions({
  environmentId,
  board,
  directory,
  findings,
}: {
  environmentId: EnvironmentId;
  board: ProjectBoard;
  directory: BoardDirectory;
  findings: BoardFinding[];
}) {
  const review = useBoardBot(environmentId, board);
  const canEdit = useAtomValue(serverEnvironment.changeBotWatch.permissionAtom(environmentId));
  const bots = useEnvironmentQuery(serverEnvironment.personalBots({ environmentId, input: {} }));
  const change = useAtomCommand(serverEnvironment.changeBotWatch);
  const [pending, setPending] = useState(false);
  const resolve = async (finding: BoardFinding) => {
    if (pending || !canEdit) return;
    setPending(true);
    await change({
      environmentId,
      input: resolveBoardFinding(finding),
    });
    setPending(false);
  };
  return (
    <section className="space-y-3 border-t border-border/70 pt-4">
      <h3 className="font-medium">
        <T>Bot suggestions</T>
      </h3>
      {findings.map((finding) => {
        const { botId, watchId, config, alert } = finding;
        const bot = directory.bots.find((b) => b.id === botId);
        const linked = bots.data?.threads.some(
          (t) =>
            t.botId === botId &&
            t.insightTopic === alert.topic &&
            t.insightVersion === alert.version,
        );
        return (
          <div
            key={watchId + ":" + alert.topic}
            className="rounded-xl border border-border/70 px-3 pt-3"
          >
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <BotIcon className="size-3.5" />
              {bot?.name}
              {alert.done && (
                <span className="ml-auto">
                  <T>Handled</T>
                </span>
              )}
            </div>
            <WatchFinding
              alert={alert}
              config={config}
              linked={!!linked}
              busy={pending || review.busy || !canEdit || !!bot?.archived}
              canOpen={review.allowed}
              onOpen={() =>
                void review.open(botId, config.modelSelection, {
                  insight: { watchId, topic: alert.topic, version: alert.version },
                })
              }
              onResolve={() => void resolve(finding)}
            />
          </div>
        );
      })}
    </section>
  );
}
