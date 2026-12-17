import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { BotDrive, EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { FilesIcon, MailIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

interface Props {
  environmentId: EnvironmentId;
  botId: string;
  instanceId: ProviderInstanceId | undefined;
  addresses: readonly string[];
  current: BotDrive | undefined;
  disabled: boolean;
  watchId?: string;
  onSaved?: () => void;
}

export function DriveButton(props: Props) {
  const [open, setOpen] = useState(false);
  const command = props.watchId ? serverEnvironment.changeBotWatch : serverEnvironment.changeBot;
  const allowed = useAtomValue(command.permissionAtom(props.environmentId));
  if (!allowed || !props.addresses.length) return null;
  return (
    <>
      {props.watchId ? (
        <Button variant="outline" size="sm" disabled={props.disabled} onClick={() => setOpen(true)}>
          <FilesIcon />
          <T>Google Drive</T>
          {props.current && (
            <span className="text-muted-foreground">· {props.current.accounts.length}</span>
          )}
        </Button>
      ) : (
        <Button variant="outline" size="xs" disabled={props.disabled} onClick={() => setOpen(true)}>
          <T>Edit</T>
        </Button>
      )}
      {open && <DriveDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

type Choice = BotDrive["accounts"][number];
type Mode = Choice["mode"] | "off";
function DriveDialog({
  environmentId,
  botId,
  watchId,
  instanceId,
  addresses,
  current,
  onClose,
  onSaved,
}: Props & { onClose: () => void }) {
  const gt = useGT();
  const [first, ...rest] = addresses;
  const accounts = useEnvironmentQuery(
    instanceId && first
      ? serverEnvironment.botDriveAccounts({
          environmentId,
          input: { instanceId, accounts: [first, ...rest] },
        })
      : null,
  );
  const changeBot = useAtomCommand(serverEnvironment.changeBot);
  const changeWatch = useAtomCommand(serverEnvironment.changeBotWatch);
  const [rows, setRows] = useState<readonly Choice[]>(current?.accounts ?? []);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const match = (address: string) => accounts.data?.find((a) => a.address === address);
  const stale = (row: Choice) =>
    row.identity !== match(row.address)?.identity ||
    (current?.instanceId !== instanceId && current?.accounts.includes(row));
  const available = accounts.data ?? [];
  const labels: Record<Mode, string> = {
    off: gt`Off`,
    meet: gt`Gemini notes only`,
    docs: gt`All linked Docs`,
  };
  const submit = async () => {
    const [head, ...more] = rows;
    const drive: BotDrive | null =
      head && instanceId ? { instanceId, accounts: [head, ...more] } : null;
    const result = watchId
      ? await changeWatch({ environmentId, input: { type: "drive", watchId, botId, drive } })
      : await changeBot({ environmentId, input: { type: "drive", botId, drive } });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setFailed(true);
      return;
    }
    onSaved?.();
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <FilesIcon className="size-4" />
              <T>Google Drive</T>
            </span>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              <T>
                Choose which Google Docs this bot can read from email links. Each inbox uses its own
                Drive account.
              </T>
            </p>
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  <T>Gmail accounts</T>
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={saving || !instanceId || accounts.isPending}
                  onClick={accounts.refresh}
                >
                  <RefreshCwIcon />
                  <T>Refresh accounts</T>
                </Button>
              </div>
              <div className="divide-y divide-border/70">
                {addresses.map((address) => {
                  const account = match(address);
                  const choice = rows.find((r) => r.address === address);
                  const mode = choice?.mode ?? "off";
                  const outdated = choice && stale(choice);
                  return (
                    <div
                      key={address}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2 text-sm">
                        <MailIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="wrap-anywhere">{address}</span>
                      </div>
                      {!choice && !account ? (
                        <span className="text-xs text-muted-foreground">
                          {accounts.isPending ? gt`Checking…` : gt`Not connected`}
                        </span>
                      ) : (
                        <Select<Mode>
                          value={outdated ? null : mode}
                          disabled={saving}
                          onValueChange={(next) => {
                            if (!next) return;
                            setFailed(false);
                            const remaining = rows.filter((r) => r.address !== address);
                            setRows(
                              next !== "off" && account
                                ? [...remaining, { ...account, mode: next }]
                                : remaining,
                            );
                          }}
                        >
                          <SelectTrigger className="w-auto" size="sm" aria-label={address}>
                            <SelectValue>
                              {outdated
                                ? accounts.isPending
                                  ? gt`Checking…`
                                  : gt`Choose again`
                                : labels[mode]}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectPopup>
                            {(["off", "meet", "docs"] as const).map((option) => (
                              <SelectItem
                                key={option}
                                value={option}
                                disabled={!account && option !== "off"}
                              >
                                {labels[option]}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            {!instanceId || failed || accounts.error ? (
              <p role="alert" className="text-xs text-destructive">
                <T>Check your Codex connection and refresh the accounts.</T>
              </p>
            ) : (
              !accounts.isPending &&
              available.length < addresses.length && (
                <p className="text-xs text-muted-foreground">
                  <T>
                    Missing an account? In Codex, open Google Drive, choose Connect another account,
                    then refresh here.
                  </T>
                </p>
              )
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              <T>
                Read-only. Watches send short excerpts to the review model. Turning this off keeps
                existing findings and conversations.
              </T>
            </p>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={saving} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            size="sm"
            disabled={saving || rows.some(stale) || (!current && !rows.length)}
            onClick={() => {
              setSaving(true);
              void submit();
            }}
          >
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
