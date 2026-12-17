import {
  botGmailAddresses,
  type BotProfile,
  type BotWatchConfig,
  type BotProjectSource,
  type EnvironmentId,
  type SlackReviewLimit,
} from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import { RadioIcon } from "lucide-react";
import { useState } from "react";
import { randomUUID } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { ProjectSources } from "./ProjectSources";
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
import { FollowUpHint } from "./FollowUps";
import { ReviewLimitSelect } from "./ReviewLimitSelect";
import { useBotReviewModel } from "./useBotReviewModel";

export function WatchSetup({
  bot,
  comparison,
  boardId,
  environmentId,
  busy,
  error,
  onClose,
  onStart,
}: {
  bot: BotProfile;
  comparison: boolean;
  boardId?: string | undefined;
  environmentId: EnvironmentId;
  busy: boolean;
  error: string | undefined;
  onClose: () => void;
  onStart: (config: BotWatchConfig) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [projects, setProjects] = useState<readonly BotProjectSource[]>([]);
  const [accounts, setAccounts] = useState<readonly string[]>([]);
  const [limit, setLimit] = useState<SlackReviewLimit>(comparison ? 6 : 12);
  const [includeSlack, setIncludeSlack] = useState(false);
  const pinned =
    typeof bot.gmail === "object"
      ? bot.gmail.instanceId
      : comparison && !bot.gmail
        ? bot.slack?.modelSelection.instanceId
        : undefined;
  const { model, picker } = useBotReviewModel(
    environmentId,
    busy,
    undefined,
    () => {
      setAccounts([]);
      setIncludeSlack(false);
    },
    pinned,
  );
  const options = useEnvironmentQuery(
    comparison && !bot.gmail && model
      ? serverEnvironment.botGmailAccounts({
          environmentId,
          input: { instanceId: model.instanceId },
        })
      : null,
  );
  const addresses = bot.gmail
    ? botGmailAddresses(bot.gmail)
    : (options.data?.accounts.map((a) => a.email) ?? []);
  const [first, ...rest] = accounts;
  const ready = comparison
    ? (!!boardId || projects.length > 0) &&
      !!bot.githubProject &&
      accounts.every((a) => addresses.includes(a))
    : !!first;
  const start = () => {
    if (!model || !ready || busy) return;
    const common = { locale, limit, modelSelection: model };
    if (comparison && bot.githubProject) {
      onStart({
        ...common,
        kind: "project",
        approvalId: randomUUID(),
        githubProject: bot.githubProject,
        ...(boardId ? { boardId } : {}),
        ...(includeSlack ? { includeSlack } : {}),
        projects,
        accounts: first ? [first, ...rest] : [],
      });
    } else if (!comparison && first)
      onStart({ ...common, kind: "gmail", accounts: [first, ...rest] });
  };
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
            {comparison ? gt`Watch project` : gt`Watch Gmail`}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-5 text-sm">
            {comparison && (
              <>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {boardId ? (
                    <T>
                      Choose which sources to compare with open issues. You can also check review
                      dates alone.
                    </T>
                  ) : (
                    <T>
                      Compare open issues with recent conversations and optional email. Choose the
                      sources this bot can use.
                    </T>
                  )}
                </p>
                <ProjectSources value={projects} disabled={busy} onChange={setProjects} />
              </>
            )}
            {comparison && bot.slack && (
              <div className="space-y-1">
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={includeSlack}
                    disabled={busy || model?.instanceId !== bot.slack.modelSelection.instanceId}
                    onCheckedChange={setIncludeSlack}
                  />
                  <T>Include this bot’s unresolved Slack requests</T>
                </label>
                {model && model.instanceId !== bot.slack.modelSelection.instanceId && (
                  <p className="text-xs text-muted-foreground">
                    <T>
                      Choose the same provider account as the Slack monitor to include its requests.
                    </T>
                  </p>
                )}
              </div>
            )}
            <fieldset className="min-w-0 space-y-2" disabled={busy}>
              <legend className="mb-2 font-medium">
                {comparison ? gt`Gmail accounts (optional)` : gt`Gmail accounts`}
              </legend>
              {comparison && !addresses.length && (
                <p className="text-xs text-muted-foreground">
                  {options.isPending
                    ? gt`Loading accounts…`
                    : gt`No connected Gmail accounts. You can continue without email.`}
                </p>
              )}
              <div className="max-h-52 overflow-y-auto overscroll-contain">
                {addresses.map((email) => (
                  <label key={email} className="flex items-center gap-2.5 py-1">
                    <Checkbox
                      checked={accounts.includes(email)}
                      disabled={
                        busy || (comparison && accounts.length >= 8 && !accounts.includes(email))
                      }
                      onCheckedChange={(checked) =>
                        setAccounts(
                          checked ? [...accounts, email] : accounts.filter((a) => a !== email),
                        )
                      }
                    />
                    <span className="min-w-0 wrap-anywhere">{email}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {comparison ? (
                  <T>
                    Up to 50 messages from the last 14 days per selected account. Accounts are
                    reviewed separately.
                  </T>
                ) : (
                  <T>
                    Only new mail in checked accounts is considered. Each account is reviewed
                    separately.
                  </T>
                )}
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
              {limit > 0 && <FollowUpHint />}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {comparison && !projects.length ? (
                <T>
                  The server checks the board even when you close T3. The model receives issue
                  details and relevant excerpts from selected sources. Nothing is posted or changed.
                </T>
              ) : comparison ? (
                <T>
                  Keep this client connected. It shares short excerpts from up to six recent threads
                  per project with the bot server. The model receives relevant excerpts and issue
                  details. Nothing is posted or changed.
                </T>
              ) : (
                <>
                  <T>
                    New mail is detected without AI. Reviews send short excerpts to the selected
                    model. No messages are sent or marked as read.
                  </T>{" "}
                  {limit > 0 ? (
                    <T>
                      Urgent requests take priority. Other mail is grouped for about 10 minutes. The
                      bot shares one limit across accounts, with at most four automatic reviews per
                      hour.
                    </T>
                  ) : (
                    <T>Choose Review now with AI to review waiting messages.</T>
                  )}
                </>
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
          <Button size="sm" disabled={!ready || !model || busy} onClick={start}>
            {busy ? gt`Checking…` : gt`Start watching`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
