import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { boardIssueKey, issueThreadLabels } from "@t3tools/client-runtime/state/boards";
import { visibleLinkedThreads } from "@t3tools/client-runtime/state/threads";
import {
  botIssueUrl,
  CommandId,
  type BotIssue,
  type BotProjectItem,
  type EnvironmentId,
  type ModelSelection,
  type ProjectBoard,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, BotIcon, MessageSquareIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { randomUUID } from "~/lib/utils";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useAnyEnvironmentHiding, useEnvironmentThreadRefs, useProjects } from "~/state/entities";
import { issueEnvironment } from "~/state/issues";
import { useEnvironmentQuery } from "~/state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { environmentThreadShells } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { scheduledTaskDefaultModel } from "../settings/scheduledTasksSettings.logic";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useBotThread } from "../bots/useBotThread";

export function BoardThreads({
  environmentId,
  board,
  item,
  issue,
  disabled,
}: {
  environmentId: EnvironmentId;
  board: ProjectBoard;
  item: BotProjectItem;
  issue: BotIssue;
  disabled: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const relations = useEnvironmentQuery(
    issueEnvironment.linkedThreads({
      environmentId,
      input: boardIssueKey(issue),
    }),
  );
  const threads = visibleLinkedThreads(
    relations.data?.threads ?? [],
    environmentId,
    useEnvironmentThreadRefs(environmentId),
    useAtomValue(environmentThreadShells.hiddenThreadKeysAtom),
    useAnyEnvironmentHiding(),
  );
  const allowed = useAtomValue(serverEnvironment.openBoardThread.permissionAtom(environmentId));
  const open = useAtomCommand(serverEnvironment.openBoardThread, { reportFailure: false });
  const review = useBotThread(environmentId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [projectId, setProject] = useState("");
  const [botId, setBot] = useState("");
  const [selection, setSelection] = useState<ModelSelection | null>(null);
  const projects = useProjects().filter(
    (p) => p.environmentId === environmentId && !p.archivedAt && !p.isScratch,
  );
  const project = projects.find((p) => p.id === projectId) ?? null;
  const bots = useEnvironmentQuery(
    board.botIds.length && !issue.closed
      ? serverEnvironment.personalBots({ environmentId, input: {} })
      : null,
  );
  const members =
    bots.data?.profiles.filter((b) => board.botIds.includes(b.id) && !b.archived) ?? [];
  const bot = members.find((b) => b.id === botId);
  const busy = disabled || pending || review.busy;
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);
  const pinned = typeof bot?.gmail === "object" ? bot.gmail.instanceId : undefined;
  const entries = providerInstanceEntriesFor(
    providers,
    settings,
    bot ? null : (project?.id ?? null),
  ).filter(
    (e) => (!bot?.gmail || e.driverKind === "codex") && (!pinned || e.instanceId === pinned),
  );
  const model = selection ?? scheduledTaskDefaultModel(settings, bot ? null : project, entries);
  const launch = async () => {
    if (!model || busy || !allowed || (botId && !bot) || (projectId && !project)) return;
    if (bot)
      return void review.open({
        botId: bot.id,
        boardId: board.id,
        itemId: item.id,
        modelSelection: model,
        request: gt`Review this issue and its comments. Report changes, the review date, open questions and proposed next steps here. Do not post or make changes.`,
      });
    setPending(true);
    setError(undefined);
    const result = await open({
      environmentId,
      input: {
        boardId: board.id,
        itemId: item.id,
        commandId: CommandId.make(randomUUID()),
        ...(project ? { projectId: project.id } : {}),
        modelSelection: model,
      },
    });
    setPending(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setError(String(squashAtomCommandFailure(result)));
      return;
    }
    const ref = scopeThreadRef(environmentId, result.value.threadId);
    useComposerDraftStore.getState().setPrompt(ref, botIssueUrl(issue) + "\n");
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
    });
  };
  return (
    <section className="space-y-3 border-t border-border/70 pt-4">
      {threads.length > 0 && (
        <>
          <h3 className="font-medium">
            <T>Linked threads</T>
          </h3>
          {issueThreadLabels(threads).map((t) => (
            <Link
              key={t.id}
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(scopeThreadRef(environmentId, t.id))}
              className="flex items-center gap-2 text-muted-foreground hover:text-foreground hover:underline"
            >
              <MessageSquareIcon className="size-3.5 shrink-0" />
              <span className="truncate">{t.title}</span>
              {t.archivedAt && (
                <span className="text-xs">
                  <T>Archived</T>
                </span>
              )}
              <ArrowUpRightIcon className="size-3.5 shrink-0" />
            </Link>
          ))}
        </>
      )}
      {relations.error && (
        <p className="text-xs text-destructive" role="alert">
          {relations.error}
        </p>
      )}
      {!issue.closed && (
        <div className="space-y-3">
          <h3 className="font-medium">
            <T>Work on this issue</T>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {members.length > 0 && (
              <div className="min-w-36 flex-1">
                <Select
                  value={botId}
                  disabled={busy}
                  onValueChange={(id) => {
                    setBot(id ?? "");
                    setSelection(null);
                    setProject("");
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Work on this issue`}>
                    <SelectValue>{bot?.name ?? gt`My thread`}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="">
                      <T>My thread</T>
                    </SelectItem>
                    {members.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            )}
            {!bot && projects.length > 0 && (
              <div className="min-w-36 flex-1">
                <Select
                  value={projectId}
                  disabled={busy}
                  onValueChange={(id) => {
                    setProject(id ?? "");
                    setSelection(null);
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Project`}>
                    <SelectValue>{project?.title ?? gt`Board workspace`}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="">
                      <T>Board workspace</T>
                    </SelectItem>
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.title}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {model ? (
              <ProviderModelPicker
                environmentId={environmentId}
                disabled={busy}
                activeInstanceId={model.instanceId}
                model={model.model}
                lockedProvider={null}
                instanceEntries={entries}
                modelOptionsByInstance={getCustomModelOptionsByInstance(
                  settings,
                  providers,
                  model.instanceId,
                  model.model,
                )}
                isComposerOwned={false}
                onInstanceModelChange={(instance, slug) =>
                  setSelection(createModelSelection(instance, slug))
                }
              />
            ) : (
              <span className="text-xs text-muted-foreground">
                <T>Connect a provider to start.</T>
              </span>
            )}
            <Button
              size="sm"
              disabled={
                busy || !allowed || !model || (!!botId && !bot) || (!!projectId && !project)
              }
              onClick={() => void launch()}
            >
              {bot ? (
                <>
                  <BotIcon />
                  <T>Review issue</T>
                </>
              ) : (
                <>
                  <PlusIcon />
                  <T>New thread</T>
                </>
              )}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
