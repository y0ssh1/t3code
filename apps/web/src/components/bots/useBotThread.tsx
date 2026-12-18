import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  CommandId,
  type BotOpenInput,
  type BotProfile,
  type EnvironmentId,
  type ModelSelection,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { randomUUID } from "~/lib/utils";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useProjects } from "~/state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { scheduledTaskDefaultModel } from "../settings/scheduledTasksSettings.logic";
import { toastManager } from "../ui/toast";

export function useBotThread(environmentId: EnvironmentId, refresh?: () => void) {
  const gt = useGT();
  const navigate = useNavigate();
  const allowed = useAtomValue(serverEnvironment.openBot.permissionAtom(environmentId));
  const launch = useAtomCommand(serverEnvironment.openBot, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const open = async (input: Omit<typeof BotOpenInput.Type, "commandId">) => {
    if (!allowed || busy) return;
    setBusy(true);
    const result = await launch({
      environmentId,
      input: { ...input, commandId: CommandId.make(randomUUID()) },
    });
    setBusy(false);
    refresh?.();
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result))
        toastManager.add({
          type: "error",
          title: gt`Could not open bot thread`,
          description: String(squashAtomCommandFailure(result)),
        });
      return;
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, result.value.threadId)),
    });
  };
  return { allowed, open, busy };
}

export function useBotThreadModel(
  environmentId: EnvironmentId,
  bot: BotProfile | undefined,
  busy: boolean,
  watchModel?: ModelSelection,
  preferred?: ModelSelection | null,
) {
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);
  const project =
    useProjects().find(
      (p) => p.environmentId === environmentId && p.workspaceRoot === bot?.workspaceRoot,
    ) ?? null;
  const gmailInstance = typeof bot?.gmail === "object" ? bot.gmail.instanceId : undefined;
  const entries = providerInstanceEntriesFor(providers, settings, project?.id ?? null).filter(
    (entry) =>
      watchModel
        ? entry.instanceId === watchModel.instanceId
        : !bot?.gmail ||
          (entry.driverKind === "codex" && (!gmailInstance || entry.instanceId === gmailInstance)),
  );
  const [selection, setSelection] = useState<ModelSelection | null>(null);
  const model =
    selection ??
    (preferred && preferred.instanceId === watchModel?.instanceId ? preferred : null) ??
    scheduledTaskDefaultModel(settings, project, entries) ??
    watchModel ??
    null;
  const provider = entries.find((entry) => entry.instanceId === model?.instanceId);
  const picker = model ? (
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
      onInstanceModelChange={(instance, slug) => setSelection(createModelSelection(instance, slug))}
    />
  ) : null;
  return { model, picker, provider };
}
