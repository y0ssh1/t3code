import { useBotReviewModel } from "./useBotReviewModel";
import {
  DEFAULT_SLACK_REVIEW_LIMIT,
  SlackChannelIds,
  slackSelection,
  slackTargets,
  type BotProfile,
  type ProviderInstanceId,
  type BotChange,
  type EnvironmentId,
  type SlackReviewLimit,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT, useLocale } from "gt-react";
import { RadioIcon } from "lucide-react";
import { useState } from "react";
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
import { FollowUpHint } from "./FollowUps";
import { ReviewLimitSelect } from "./ReviewLimitSelect";

import {
  channelId,
  channelIds,
  SlackChannelPicker,
  type SlackChannelDraft,
} from "./SlackChannelPicker";

const validChannels = Schema.is(SlackChannelIds);

export function useSlackSource(
  bot: BotProfile | null,
  environmentId: EnvironmentId,
  busy: boolean,
  supportsChannels: boolean,
  inline: boolean,
) {
  const gt = useGT();
  const locale = useLocale();
  const previous = bot?.slack;
  const [kind, setKind] = useState(
    previous?.target === "direct" || previous?.target === "mentions"
      ? previous.target
      : inline || bot
        ? "channel"
        : "mentions",
  );
  const [draft, setDraft] = useState<
    | {
        instanceId: ProviderInstanceId;
        value: SlackChannelDraft;
      }
    | undefined
  >(() =>
    previous && previous.target !== "direct" && previous.target !== "mentions"
      ? {
          instanceId: previous.modelSelection.instanceId,
          value: slackTargets(previous).map((id) => ({
            id,
            label: bot?.slackChannelNames?.[id] ?? id,
          })),
        }
      : undefined,
  );
  const { model, picker } = useBotReviewModel(environmentId, busy, previous?.modelSelection, () =>
    setDraft(undefined),
  );
  const channels = draft?.instanceId === model?.instanceId ? (draft?.value ?? []) : [];
  const legacyChannel = typeof channels === "string" ? channels : "";
  function setChannels(value: SlackChannelDraft) {
    if (model) setDraft({ instanceId: model.instanceId, value });
  }
  const [reviewLimit, setReviewLimit] = useState<SlackReviewLimit>(
    previous?.reviewLimit ?? DEFAULT_SLACK_REVIEW_LIMIT,
  );
  const ids = supportsChannels ? channelIds(channels) : [channelId(legacyChannel)];
  const source =
    kind === "off"
      ? null
      : kind !== "channel"
        ? { target: kind }
        : validChannels(ids)
          ? slackSelection(ids)
          : null;
  const valid = !!model && !!source;
  const previousTargets = previous ? slackTargets(previous) : [];
  const changed =
    previous &&
    (previous.modelSelection.instanceId !== model?.instanceId ||
      previousTargets.some((target) =>
        kind === "channel" ? !ids.includes(target) : target !== kind,
      ));
  const choices = [
    ...(inline && previous ? [{ value: "off", label: gt`Off` }] : []),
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

  const selector = (
    <Select
      disabled={busy}
      value={kind}
      onValueChange={(value) => {
        if (value) setKind(value);
      }}
    >
      <SelectTrigger
        id="slack-source"
        aria-label={gt`Watch for`}
        size={inline ? "xs" : "default"}
        variant={inline ? "ghost" : "default"}
      >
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
  );
  const fields = (
    <>
      {kind === "channel" &&
        model &&
        (supportsChannels ? (
          <SlackChannelPicker
            showLabel={!inline}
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
    </>
  );
  const slack =
    source && model
      ? {
          ...source,
          locale: previous?.locale ?? locale,
          modelSelection: model,
          ...(reviewLimit !== DEFAULT_SLACK_REVIEW_LIMIT ||
          previous?.reviewLimit !== undefined ||
          !previous
            ? { reviewLimit }
            : {}),
        }
      : undefined;
  return {
    slack,
    model,
    picker,
    kind,
    valid,
    changed,
    fallback,
    selector,
    fields,
    reviewLimit,
    setReviewLimit,
    empty: kind === "off" || (kind === "channel" && !ids.length),
  };
}

export function SlackSetup({
  bot,
  environmentId,
  supportsChannels,
  busy,
  onSave,
  onClose,
}: {
  bot: BotProfile | null;
  environmentId: EnvironmentId;
  supportsChannels: boolean;
  busy: boolean;
  onSave: (input: typeof BotChange.Type) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const gt = useGT();
  const [error, setError] = useState<string>();
  const previous = bot?.slack;
  const [removing, setRemoving] = useState(false);
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const {
    model,
    slack,
    valid,
    picker,
    changed,
    selector,
    fields,
    kind,
    fallback,
    reviewLimit,
    setReviewLimit,
  } = useSlackSource(bot, environmentId, busy, supportsChannels, false);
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
              {previous ? gt`Edit Slack sources` : gt`Watch Slack`}
              {bot && <span className="truncate text-muted-foreground">· {bot.name}</span>}
            </span>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            {removing ? (
              <p>
                <T>
                  Stop watching Slack and clear its pending requests? Other sources and existing T3
                  threads will stay in place.
                </T>
              </p>
            ) : (
              <>
                <div className="grid gap-1.5">
                  <label htmlFor="slack-source">
                    <T>Watch for</T>
                  </label>
                  {selector}
                </div>
                {fields}
                {!bot && (
                  <>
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
                  </>
                )}
                {model ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <T>Review model</T>
                    {picker}
                  </div>
                ) : (
                  <p role="alert" className="text-sm text-destructive">
                    <T>Connect a local Codex account with Slack enabled.</T>
                  </p>
                )}
                <ReviewLimitSelect value={reviewLimit} disabled={busy} onChange={setReviewLimit} />
                {reviewLimit > 0 && <FollowUpHint />}
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {kind === "channel" && slack?.additionalChannels ? (
                    <T>
                      Channels are checked in rotation without AI and share one review limit.
                      Reviews send excerpts to the selected model. This watch never posts to Slack.
                    </T>
                  ) : (
                    <T>
                      This bot checks Slack about once a minute without AI. Reviews send excerpts to
                      the selected model. This watch never posts to Slack.
                    </T>
                  )}{" "}
                  {reviewLimit === 0
                    ? gt`Messages wait until you start a review.`
                    : gt`DMs, mentions and urgent messages take priority. Other messages are grouped for about 15 minutes. Automatic reviews are limited to four per hour.`}
                </p>
                {kind === "mentions" && (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    <T>
                      Until you mark a request handled, the bot also checks its replies for changes
                      even without another mention.
                    </T>
                  </p>
                )}
                {changed && (
                  <p className="text-xs text-muted-foreground">
                    <T>
                      Removing a source clears its pending requests. Other sources and T3 threads
                      stay in place.
                    </T>
                  </p>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          {previous && !removing && (
            <div className="mr-auto">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(true)}>
                <T>Stop watching Slack</T>
              </Button>
            </div>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => (removing ? setRemoving(false) : onClose())}
          >
            <T>Cancel</T>
          </Button>
          {removing && bot && previous ? (
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                void onSave({ type: "setSlack", botId: bot.id, previous, slack: null }).then(
                  setError,
                );
              }}
            >
              <T>Stop watching Slack</T>
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={busy || !valid}
              onClick={() => {
                if (!slack) return;
                setError(undefined);
                void onSave(
                  bot
                    ? {
                        type: "setSlack",
                        botId: bot.id,
                        previous: previous ?? null,
                        slack,
                      }
                    : {
                        type: "create",
                        name: name.trim() || fallback,
                        slack,
                        ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
                      },
                ).then(setError);
              }}
            >
              {busy ? gt`Connecting…` : previous ? gt`Save changes` : gt`Start watching`}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
