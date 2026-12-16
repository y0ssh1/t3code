import { useAtomValue } from "@effect/atom-react";
import { createModelSelection } from "@t3tools/shared/model";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { readCodexSetupMode } from "../settings/CodexSetupSection.logic";
import { scheduledTaskDefaultModel } from "../settings/scheduledTasksSettings.logic";
import type { ModelSelection, EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { useState } from "react";
export function useBotReviewModel(
  environmentId: EnvironmentId,
  busy: boolean,
  initial?: ModelSelection,
  onInstanceChange?: () => void,
  pinned?: ProviderInstanceId,
) {
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);
  const entries = providerInstanceEntriesFor(providers, settings, null).filter(
    (entry) =>
      entry.driverKind === "codex" &&
      (!pinned || pinned === entry.instanceId) &&
      readCodexSetupMode(settings.providerInstances[entry.instanceId]?.config) === "existing",
  );
  const [selection, setSelection] = useState<ModelSelection | null>(initial ?? null);
  const preferred = scheduledTaskDefaultModel(settings, null, entries);
  const light = entries
    .find((e) => e.instanceId === preferred?.instanceId)
    ?.models.find((m) => !m.isLegacy && m.slug.endsWith("-luna"));
  const model =
    selection ??
    (preferred && light ? createModelSelection(preferred.instanceId, light.slug) : preferred);

  return {
    model,
    picker: model ? (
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
        onInstanceModelChange={(instance, slug) => {
          if (instance !== model.instanceId) onInstanceChange?.();
          setSelection(createModelSelection(instance, slug));
        }}
      />
    ) : null,
  };
}
