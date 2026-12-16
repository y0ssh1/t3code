import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_SLACK_REVIEW_LIMIT,
  SlackChannelIds,
  slackSelection,
  type ProviderInstanceId,
  type BotChange,
  type EnvironmentId,
  type ModelSelection,
  type SlackReviewLimit,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";
import { T, useGT, useLocale } from "gt-react";
import { RadioIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { readCodexSetupMode } from "../settings/CodexSetupSection.logic";
import { scheduledTaskDefaultModel } from "../settings/scheduledTasksSettings.logic";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { SlackReviewSelect } from "./SlackReviewSelect";

import {
  channelId,
  channelIds,
  SlackChannelPicker,
  type SlackChannelDraft,
} from "./SlackChannelPicker";

const validChannels = Schema.is(SlackChannelIds);

export function SlackSetup({
  environmentId,
  supportsChannels,
  busy,
  onSave,
  onClose,
}: {
  environmentId: EnvironmentId;
  supportsChannels: boolean;
  busy: boolean;
  onSave: (input: typeof BotChange.Type) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);
  const entries = providerInstanceEntriesFor(providers, settings, null).filter(
    (entry) =>
      entry.driverKind === "codex" &&
      readCodexSetupMode(settings.providerInstances[entry.instanceId]?.config) === "existing",
  );
  const [selection, setSelection] = useState<ModelSelection | null>(null);
  const [error, setError] = useState<string>();
  const preferred = scheduledTaskDefaultModel(settings, null, entries);
  const light = entries
    .find((e) => e.instanceId === preferred?.instanceId)
    ?.models.find((m) => !m.isLegacy && m.slug.endsWith("-luna"));
  const model =
    selection ??
    (preferred && light ? createModelSelection(preferred.instanceId, light.slug) : preferred);
  const [kind, setKind] = useState("mentions");
  const [draft, setDraft] = useState<{
    instanceId: ProviderInstanceId;
    value: SlackChannelDraft;
  }>();
  const channels = draft?.instanceId === model?.instanceId ? (draft?.value ?? []) : [];
  const legacyChannel = typeof channels === "string" ? channels : "";
  function setChannels(value: SlackChannelDraft) {
    if (model) setDraft({ instanceId: model.instanceId, value });
    setError(undefined);
  }
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [reviewLimit, setReviewLimit] = useState<SlackReviewLimit>(DEFAULT_SLACK_REVIEW_LIMIT);
  const ids = supportsChannels ? channelIds(channels) : [channelId(legacyChannel)];
  const source =
    kind !== "channel" ? { target: kind } : validChannels(ids) ? slackSelection(ids) : null;
  const valid = !!model && !!source;
  const choices = [
    { value: "mentions", label: gt`Mentions of me` },
    { value: "direct", label: gt`Direct messages` },
    { value: "channel", label: supportsChannels ? gt`Channels` : gt`One channel` },
  ];
  const title = choices.find((item) => item.value === kind)?.label;
  const first = typeof channels === "string" ? ids[0] : channels[0]?.label;
  const suffix = ids.length > 1 ? ` +${ids.length - 1}` : "";
  const fallback =
    kind === "channel" && source && first
      ? `Slack · ${first.slice(0, 72 - suffix.length)}${suffix}`
      : `Slack · ${title}`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      disablePointerDismissal
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <RadioIcon className="size-5" />
              <T>Watch Slack</T>
            </span>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            <div className="grid gap-1.5">
              <label htmlFor="slack-source">
                <T>Watch for</T>
              </label>
              <Select
                value={kind}
                onValueChange={(value) => {
                  if (value) setKind(value);
                }}
              >
                <SelectTrigger id="slack-source">
                  <SelectValue>{title}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {choices.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {kind === "channel" &&
              model &&
              (supportsChannels ? (
                <SlackChannelPicker
                  key={model.instanceId}
                  environmentId={environmentId}
                  instanceId={model.instanceId}
                  value={channels}
                  onChange={setChannels}
                  disabled={busy}
                />
              ) : (
                <label className="grid gap-1.5">
                  <T>Slack channel link or ID</T>
                  <Input
                    value={legacyChannel}
                    maxLength={500}
                    onChange={(e) => setChannels(e.target.value)}
                    placeholder="https://example.slack.com/archives/C0123456789"
                    aria-invalid={!!legacyChannel.trim() && !source}
                  />
                </label>
              ))}
            <label className="grid gap-1.5">
              <T>Name</T>
              <Input
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={fallback}
              />
            </label>
            <label className="grid gap-1.5">
              <T>What needs your attention?</T>
              <Textarea
                rows={3}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                maxLength={1500}
                placeholder={gt`For example, flag approvals and deadlines. Skip FYIs and requests I already answered.`}
              />
            </label>
            {model ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <T>Review model</T>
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
                    if (instance !== model.instanceId) setDraft(undefined);
                    setSelection(createModelSelection(instance, slug));
                  }}
                />
              </div>
            ) : (
              <p role="alert" className="text-sm text-destructive">
                <T>Connect a local Codex account with Slack enabled.</T>
              </p>
            )}
            <SlackReviewSelect value={reviewLimit} disabled={busy} onChange={setReviewLimit} />
            <p className="text-xs leading-relaxed text-muted-foreground">
              {kind === "channel" && ids.length > 1 ? (
                <T>
                  Channels are checked in rotation without AI and share one review limit. Reviews
                  send excerpts to the selected model. The bot never posts to Slack.
                </T>
              ) : (
                <T>
                  This bot checks Slack about once a minute without AI. Reviews send excerpts to the
                  selected model. The bot never posts to Slack.
                </T>
              )}{" "}
              {reviewLimit === 0
                ? gt`Messages wait until you start a review.`
                : gt`DMs, mentions and urgent messages take priority. Other messages are grouped for about 15 minutes. Automatic reviews are limited to four per hour.`}
            </p>
            {kind === "mentions" && (
              <p className="text-xs leading-relaxed text-muted-foreground">
                <T>
                  Until you mark a request handled, the bot also checks its replies for changes even
                  without another mention.
                </T>
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            size="sm"
            disabled={busy || !valid}
            onClick={() => {
              if (!source || !model) return;
              setError(undefined);
              void onSave({
                type: "create",
                name: name.trim() || fallback,
                slack: { ...source, locale, modelSelection: model, reviewLimit },
                ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
              }).then(setError);
            }}
          >
            {busy ? gt`Connecting…` : gt`Start watching`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
