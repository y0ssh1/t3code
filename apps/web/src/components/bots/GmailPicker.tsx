import { type BotSources, type EnvironmentId, type ProviderInstanceId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, MailIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

type Selection = { accounts: readonly string[]; instanceId?: ProviderInstanceId };
export type GmailDraft = Selection | string;

export function gmailSource(value: GmailDraft): BotSources["gmail"] {
  const [first, ...others] =
    typeof value === "string"
      ? [
          ...new Set(
            value
              .toLowerCase()
              .split(/[\s,;]+/)
              .filter(Boolean),
          ),
        ]
      : value.accounts;
  if (!first) return undefined;
  if (typeof value === "string") return others.length ? { accounts: [first, ...others] } : first;
  return { ...value, accounts: [first, ...others] };
}

export function GmailPicker({
  environmentId,
  value,
  onChange,
  invalid,
}: {
  environmentId: EnvironmentId;
  value: GmailDraft;
  onChange: (next: GmailDraft) => void;
  invalid: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const manual = typeof value === "string";
  const selected = manual ? [] : value.accounts;
  return (
    <div className="grid min-w-0 gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="bot-gmail">
          <T>Gmail accounts</T>
        </label>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            setOpen(false);
            onChange(manual ? { accounts: [] } : selected.join(", "));
          }}
        >
          {manual ? gt`Choose connected accounts` : gt`Enter manually`}
        </Button>
      </div>
      {manual ? (
        <Input
          id="bot-gmail"
          value={value}
          type="email"
          multiple
          aria-invalid={invalid}
          placeholder={gt`Enter addresses separated by commas`}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={<Button variant="outline" id="bot-gmail" />}>
            <MailIcon />
            <span className="min-w-0 flex-1 truncate text-left">
              {selected[0] ?? gt`Choose accounts`}
            </span>
            {selected.length > 1 && <span>+{selected.length - 1}</span>}
            <ChevronDownIcon />
          </PopoverTrigger>
          <PopoverPopup
            padding="compact"
            align="start"
            className="w-(--anchor-width)"
            aria-label={gt`Gmail accounts`}
          >
            <ConnectedAccounts environmentId={environmentId} value={value} onChange={onChange} />
            <div className="flex justify-end gap-1 border-t pt-2">
              <Button
                variant="ghost"
                size="xs"
                disabled={!selected.length}
                onClick={() => onChange({ ...value, accounts: [] })}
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
        <p className="text-xs wrap-anywhere text-muted-foreground">{selected.join(" · ")}</p>
      )}
      {invalid && (
        <p role="alert" className="text-xs text-destructive">
          <T>Enter up to 32 valid Gmail addresses.</T>
        </p>
      )}
    </div>
  );
}

function ConnectedAccounts({
  environmentId,
  value,
  onChange,
}: {
  environmentId: EnvironmentId;
  value: Selection;
  onChange: (next: Selection) => void;
}) {
  const gt = useGT();
  const selected = value.accounts;
  const [instanceId, setInstanceId] = useState(value.instanceId);
  const options = useEnvironmentQuery(
    serverEnvironment.botGmailAccounts({
      environmentId,
      input: instanceId ? { instanceId } : {},
    }),
  );
  const data = options.data;
  return (
    <>
      <div className="flex items-center gap-2 pb-1 text-xs text-muted-foreground">
        <span className="flex-1">
          <T>Connected to Codex</T>
        </span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Refresh accounts`}
          disabled={options.isPending}
          onClick={options.refresh}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      {data && data.instances.length > 1 && (
        <Select
          value={instanceId ?? ""}
          onValueChange={(next) => {
            const chosen = data.instances.find((entry) => entry.instanceId === next);
            if (chosen && chosen.instanceId !== instanceId) {
              setInstanceId(chosen.instanceId);
              onChange({ instanceId: chosen.instanceId, accounts: [] });
            }
          }}
        >
          <SelectTrigger aria-label={gt`Codex connection`}>
            <SelectValue>
              {data.instances.find((entry) => entry.instanceId === instanceId)?.displayName ??
                gt`Choose a Codex connection`}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {data.instances.map((entry) => (
              <SelectItem key={entry.instanceId} value={entry.instanceId}>
                {entry.displayName}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      )}
      {options.error ? (
        <p role="alert" className="py-2 text-sm">
          <T>Could not load Gmail accounts. Retry or enter addresses manually.</T>
        </p>
      ) : !data ? (
        <p role="status" className="py-2 text-sm">
          <T>Loading accounts…</T>
        </p>
      ) : data.accounts.length ? (
        <div className="max-h-72 overflow-y-auto overscroll-contain">
          {data.accounts.map(({ email, label }) => (
            <label
              key={email}
              className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-accent"
            >
              <Checkbox
                checked={selected.includes(email)}
                onCheckedChange={(checked) => {
                  if (!data.instanceId) return;
                  onChange({
                    instanceId: data.instanceId,
                    accounts: checked
                      ? [...selected, email]
                      : selected.filter((address) => address !== email),
                  });
                }}
              />
              <span className="min-w-0">
                <span className="block truncate text-sm">{email}</span>
                {label && (
                  <span className="block truncate text-xs text-muted-foreground">{label}</span>
                )}
              </span>
            </label>
          ))}
        </div>
      ) : (
        (data.instanceId || data.instances.length === 0) && (
          <p className="py-2 text-sm">
            <T>No Gmail accounts found. Connect Gmail to Codex or enter addresses manually.</T>
          </p>
        )
      )}
    </>
  );
}
