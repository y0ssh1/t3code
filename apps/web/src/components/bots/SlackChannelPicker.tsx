import { SlackChannelId, type EnvironmentId, type ProviderInstanceId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, HashIcon, LockKeyholeIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Textarea } from "../ui/textarea";

type Selected = readonly { id: string; label: string }[];
export type SlackChannelDraft = Selected | string;
const isId = Schema.is(SlackChannelId);

export function channelId(value: string) {
  const trimmed = value.trim();
  const link =
    /^https:\/\/[a-z0-9-]+\.slack\.com\/(?:archives|client\/[A-Z0-9]+)\/([CG][A-Z0-9]+)(?:[/?#]|$)/i.exec(
      trimmed,
    );
  return (link?.[1] ?? trimmed).toUpperCase();
}

export function channelIds(value: SlackChannelDraft) {
  return typeof value === "string"
    ? [
        ...new Set(
          value
            .split(/[\s,;]+/)
            .filter(Boolean)
            .map(channelId),
        ),
      ]
    : value.map(({ id }) => id);
}

export function SlackChannelPicker({
  environmentId,
  instanceId,
  value,
  onChange,
  disabled,
}: {
  environmentId: EnvironmentId;
  instanceId: ProviderInstanceId;
  value: SlackChannelDraft;
  onChange: (next: SlackChannelDraft) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const manual = typeof value === "string";
  const selected = manual ? [] : value;
  const ids = channelIds(value);
  const invalid = !ids.every(isId);
  return (
    <div className="grid min-w-0 gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="slack-channels">
          {manual ? gt`Slack channel links or IDs` : gt`Slack channels`}
        </label>
        <Button
          size="xs"
          variant="ghost"
          disabled={disabled}
          onClick={() => {
            setOpen(false);
            onChange(manual ? ids.filter(isId).map((id) => ({ id, label: id })) : ids.join(", "));
          }}
        >
          {manual ? gt`Choose channels` : gt`Enter manually`}
        </Button>
      </div>
      {manual ? (
        <Textarea
          id="slack-channels"
          rows={2}
          value={value}
          disabled={disabled}
          aria-invalid={invalid}
          placeholder={gt`Paste links or IDs separated by commas or new lines`}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={<Button variant="outline" id="slack-channels" disabled={disabled} />}
          >
            <HashIcon />
            <span className="min-w-0 flex-1 truncate text-left">
              {selected[0]?.label.replace(/^#/, "") ?? gt`Choose channels`}
            </span>
            {selected.length > 1 && <span>+{selected.length - 1}</span>}
            <ChevronDownIcon />
          </PopoverTrigger>
          <PopoverPopup
            padding="compact"
            align="start"
            className="w-(--anchor-width)"
            aria-label={gt`Slack channels`}
          >
            <JoinedChannels
              environmentId={environmentId}
              instanceId={instanceId}
              selected={selected}
              onChange={onChange}
            />
            <div className="flex items-center justify-end gap-1 border-t pt-2">
              <span aria-live="polite" className="flex-1 text-xs text-muted-foreground">
                {gt`${{ count: selected.length }} selected`}
              </span>
              <Button
                variant="ghost"
                size="xs"
                disabled={!selected.length}
                onClick={() => onChange([])}
              >
                <T>Clear</T>
              </Button>
              <Button size="xs" onClick={() => setOpen(false)}>
                <T>Done</T>
              </Button>
            </div>
          </PopoverPopup>
        </Popover>
      )}
      {selected.length > 1 && (
        <p className="max-h-16 overflow-y-auto text-xs wrap-anywhere text-muted-foreground">
          {selected.map(({ label }) => label).join(" · ")}
        </p>
      )}
      {invalid && (
        <p role="alert" className="text-xs text-destructive">
          <T>Use Slack channel links or IDs starting with C or G.</T>
        </p>
      )}
    </div>
  );
}

function JoinedChannels({
  environmentId,
  instanceId,
  selected,
  onChange,
}: {
  environmentId: EnvironmentId;
  instanceId: ProviderInstanceId;
  selected: Selected;
  onChange: (next: Selected) => void;
}) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const options = useEnvironmentQuery(
    serverEnvironment.botSlackChannels({ environmentId, input: { instanceId } }),
  );
  const filter = search.trim().toLowerCase().replace(/^#/, "");
  const channels = options.data?.channels.filter(
    ({ name, id }) => name.toLowerCase().includes(filter) || id.toLowerCase().includes(filter),
  );
  const ids = new Set(selected.map(({ id }) => id));
  return (
    <>
      <div className="flex items-center gap-1 pb-1">
        <Input
          type="search"
          value={search}
          aria-label={gt`Search channels`}
          placeholder={gt`Search channels`}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Refresh channels`}
          disabled={options.isPending}
          onClick={options.refresh}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      {options.error ? (
        <p role="alert" className="py-2 text-sm">
          <T>Could not load Slack channels. Retry or enter links or IDs manually.</T>
        </p>
      ) : !channels ? (
        <p role="status" className="py-2 text-sm">
          <T>Loading channels…</T>
        </p>
      ) : channels.length ? (
        <div className="max-h-60 overflow-y-auto overscroll-contain">
          {channels.map(({ id, name, isPrivate }) => (
            <label
              key={id}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent"
            >
              <Checkbox
                checked={ids.has(id)}
                onCheckedChange={(checked) =>
                  onChange(
                    checked
                      ? [...selected, { id, label: `#${name}` }]
                      : selected.filter((entry) => entry.id !== id),
                  )
                }
              />
              {isPrivate ? (
                <LockKeyholeIcon
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-label={gt`Private channel`}
                />
              ) : (
                <HashIcon className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 text-sm wrap-anywhere">{name}</span>
            </label>
          ))}
        </div>
      ) : (
        <p className="py-2 text-sm">
          {filter ? gt`No matching channels` : gt`No joined channels found.`}
        </p>
      )}
    </>
  );
}
