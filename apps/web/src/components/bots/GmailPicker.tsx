import {
  botGmailAddresses,
  type BotSources,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { MailIcon, RefreshCwIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { SourcePicker } from "./SourcePicker";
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
  disabled = false,
  pinned,
  status,
}: {
  environmentId: EnvironmentId;
  value: GmailDraft;
  onChange: (next: GmailDraft) => void;
  invalid: boolean;
  disabled?: boolean;
  pinned?: ProviderInstanceId | undefined;
  status?: ReactNode;
}) {
  const gt = useGT();
  const manual = typeof value === "string";
  const [manualInstance, setManualInstance] = useState(pinned);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <label className="flex items-center gap-2 font-medium" htmlFor="bot-gmail">
        <MailIcon className="size-4 text-muted-foreground" />
        <T>Gmail accounts</T>
      </label>
      {status}
      {manual && (
        <Button
          size="xs"
          variant="ghost"
          disabled={disabled || invalid}
          onClick={() => {
            const instanceId = pinned ?? manualInstance;
            onChange({
              ...(instanceId && { instanceId }),
              accounts: botGmailAddresses(gmailSource(value)),
            });
          }}
        >
          <T>Choose connected accounts</T>
        </Button>
      )}
      {manual ? (
        <Input
          id="bot-gmail"
          className="basis-full"
          value={value}
          type="email"
          multiple
          disabled={disabled}
          aria-invalid={invalid}
          placeholder={gt`Enter addresses separated by commas`}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <SourcePicker
          id="bot-gmail"
          label={gt`Gmail accounts`}
          addLabel={gt`Add account`}
          selected={value.accounts.map((email) => ({ id: email, label: email }))}
          disabled={disabled}
          value={value}
          onChange={onChange}
          clear={(draft) => ({ ...draft, accounts: [] })}
          onManual={(draft) => {
            setManualInstance(draft.instanceId);
            onChange(draft.accounts.join(", "));
          }}
          onRemove={(id) =>
            onChange({ ...value, accounts: value.accounts.filter((a) => a !== id) })
          }
        >
          {(draft, select) => (
            <ConnectedAccounts
              environmentId={environmentId}
              value={draft}
              onChange={select}
              pinned={pinned}
            />
          )}
        </SourcePicker>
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
  pinned,
}: {
  environmentId: EnvironmentId;
  value: Selection;
  pinned: ProviderInstanceId | undefined;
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
      {data && !pinned && data.instances.length > 1 && (
        <Select
          value={instanceId ?? ""}
          onValueChange={(next) => {
            const chosen = data.instances.find((entry) => entry.instanceId === next);
            if (chosen && chosen.instanceId !== instanceId) {
              setInstanceId(chosen.instanceId);
              onChange({ instanceId: chosen.instanceId, accounts: instanceId ? [] : selected });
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
                checked={selected.some((a) => a.toLowerCase() === email.toLowerCase())}
                onCheckedChange={(checked) => {
                  if (!data.instanceId) return;
                  onChange({
                    instanceId: data.instanceId,
                    accounts: checked
                      ? [...selected, email]
                      : selected.filter((address) => address.toLowerCase() !== email.toLowerCase()),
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
