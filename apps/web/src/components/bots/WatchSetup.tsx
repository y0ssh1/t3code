import {
  botGmailAddresses,
  type BotProfile,
  type BotWatchConfig,
  type EnvironmentId,
  type SlackReviewLimit,
} from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import { RadioIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ReviewLimitSelect } from "./ReviewLimitSelect";
import { useBotReviewModel } from "./useBotReviewModel";

export function WatchSetup({
  bot,
  environmentId,
  busy,
  error,
  onClose,
  onStart,
}: {
  bot: BotProfile;
  environmentId: EnvironmentId;
  busy: boolean;
  error: string | undefined;
  onClose: () => void;
  onStart: (config: BotWatchConfig) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const addresses = botGmailAddresses(bot.gmail);
  const [accounts, setAccounts] = useState<readonly string[]>([]);
  const [limit, setLimit] = useState<SlackReviewLimit>(12);
  const pinned = typeof bot.gmail === "object" ? bot.gmail.instanceId : undefined;
  const { model, picker } = useBotReviewModel(
    environmentId,
    busy,
    undefined,
    () => setAccounts([]),
    pinned,
  );
  const [first, ...rest] = accounts;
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
            <RadioIcon />
            <T>Watch Gmail</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-5 text-sm">
            <fieldset className="min-w-0 space-y-2" disabled={busy}>
              <legend className="mb-2 font-medium">
                <T>Gmail accounts</T>
              </legend>
              {addresses.map((email) => (
                <label key={email} className="flex items-center gap-2.5 py-1">
                  <Checkbox
                    checked={accounts.includes(email)}
                    onCheckedChange={(checked) =>
                      setAccounts(
                        checked ? [...accounts, email] : accounts.filter((a) => a !== email),
                      )
                    }
                  />
                  <span className="min-w-0 wrap-anywhere">{email}</span>
                </label>
              ))}
              <p className="text-xs leading-relaxed text-muted-foreground">
                <T>
                  Only new mail in checked accounts is considered. Each account is reviewed
                  separately.
                </T>
              </p>
            </fieldset>
            <div className="space-y-2 border-t border-border/70 pt-3">
              {model ? (
                <div className="flex flex-wrap items-center justify-between">
                  <T>Review model</T>
                  {picker}
                </div>
              ) : (
                <p role="alert">
                  <T>Connect a local Codex account to review findings.</T>
                </p>
              )}
              <ReviewLimitSelect disabled={busy} value={limit} onChange={setLimit} />
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              <T>
                New mail is detected without AI. Reviews send short excerpts to the selected model.
                No messages are sent or marked as read.
              </T>{" "}
              {limit > 0 ? (
                <T>
                  Urgent requests take priority. Other mail is grouped for about 10 minutes. The bot
                  shares one limit across accounts, with at most four automatic reviews per hour.
                </T>
              ) : (
                <T>Choose Review now with AI to review waiting messages.</T>
              )}
            </p>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={busy} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            size="sm"
            disabled={!first || !model || busy}
            onClick={() => {
              if (first && model)
                onStart({
                  kind: "gmail",
                  accounts: [first, ...rest],
                  modelSelection: model,
                  locale,
                  limit,
                });
            }}
          >
            {busy ? gt`Checking…` : gt`Start watching`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
