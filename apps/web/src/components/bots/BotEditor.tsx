import { useState, type ReactNode } from "react";
import { T, useGT } from "gt-react";
import * as Equal from "effect/Equal";
import { RadioIcon, TriangleAlertIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import {
  BotSources,
  botFields,
  type BotWatchStatus,
  type SlackWatchStatus,
  projectBoardUrl,
  slackTargets,
  botGmailAddresses,
  type BotChange,
  type BotProfile,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import { useProjects, useServerConfigs } from "~/state/entities";
import { Badge } from "../ui/badge";
import { Checkbox } from "../ui/checkbox";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { ReviewLimitSelect } from "./ReviewLimitSelect";
import { useSlackSource } from "./SlackSetup";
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
import { DriveButton } from "./DriveButton";
import { GmailPicker, gmailSource, type GmailDraft } from "./GmailPicker";

const validSources = Schema.is(BotSources);
const validMail = Schema.is(BotSources.fields.gmail);

function useWorkspaceOptions(environmentId: EnvironmentId) {
  const homeDirectory = useServerConfigs().get(environmentId)?.homeDirectory;
  const projects = useProjects().filter(
    (p) => p.environmentId === environmentId && p.archivedAt == null,
  );
  const counts = new Map<string, number>();
  for (const { title } of projects) counts.set(title, (counts.get(title) ?? 0) + 1);

  return projects.map(({ id, title, workspaceRoot, repositoryIdentity }) => {
    if (counts.get(title) === 1) return { id, title, label: title };
    const relative = workspaceRelativeFilePath(workspaceRoot, homeDirectory);
    const path = relative === "." ? "~" : relative ? `~/${relative}` : workspaceRoot;
    return {
      id,
      title,
      label: (
        <span className="block max-w-(--anchor-width) py-0.5 whitespace-normal wrap-anywhere">
          {title}
          {repositoryIdentity?.displayName && <> · {repositoryIdentity.displayName}</>}
          <span className="block text-xs text-muted-foreground" dir="ltr">
            {path}
          </span>
        </span>
      ),
    };
  });
}

function SourceStatus({
  status,
}: {
  status: BotWatchStatus["status"] | SlackWatchStatus["status"] | undefined;
}) {
  const gt = useGT();
  if (!status) return null;
  if (status === "paused") return <Badge variant="secondary">{gt`Paused`}</Badge>;
  return status === "watching" || status === "checking" ? (
    <Badge variant="success">{gt`Active`}</Badge>
  ) : (
    <Badge variant="warning">{gt`Needs attention`}</Badge>
  );
}

export function BotEditor({
  environmentId,
  supportsGmail,
  editable,
  bot,
  busy,
  onSave,
  drive,
  onClose,
  details,
}: {
  environmentId: EnvironmentId;
  supportsGmail: boolean;
  editable: boolean;
  bot: BotProfile | null;
  busy: boolean;
  onSave: (change: typeof BotChange.Type) => Promise<string | undefined>;
  drive: { instanceId: ProviderInstanceId | undefined; onSaved: () => void } | undefined;
  onClose: () => void;
  details?: {
    watch: BotWatchStatus | undefined;
    slack: SlackWatchStatus | undefined;
    issue: boolean;
    activity: ReactNode;
  };
}) {
  const gt = useGT();
  const workspaces = useWorkspaceOptions(environmentId);
  const [initial] = useState(bot);
  const [activity, setActivity] = useState(false);
  const [error, setError] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [name, setName] = useState(initial?.name ?? "");
  const [purpose, setPurpose] = useState(initial?.purpose ?? "");
  const [memory, setMemory] = useState(initial?.memory ?? "");
  const [url, setUrl] = useState("");
  const [workspace, setWorkspace] = useState("");
  const selectedWorkspace = workspaces.find((p) => p.id === workspace);
  const projectId = selectedWorkspace?.id;
  const slack = useSlackSource(initial, environmentId, busy, true, true);
  const watch = details?.watch;
  const watched = watch?.details?.config.kind === "gmail" ? watch.details.config : undefined;
  const previousMail = botGmailAddresses(initial?.gmail);
  const pinned =
    (typeof initial?.gmail === "object" ? initial.gmail.instanceId : undefined) ??
    watched?.modelSelection.instanceId ??
    initial?.drive?.instanceId;
  const [mail, setMail] = useState<GmailDraft>(() =>
    supportsGmail
      ? { accounts: previousMail, ...(pinned && { instanceId: pinned }) }
      : typeof initial?.gmail === "string"
        ? initial.gmail
        : "",
  );
  const selected = supportsGmail
    ? gmailSource(mail)
    : typeof mail === "string"
      ? mail.trim() || undefined
      : undefined;
  const addresses = botGmailAddresses(selected);
  const mailChanged = !Equal.equals(previousMail, addresses);
  const [first, ...others] = addresses;
  const gmail = !mailChanged
    ? initial?.gmail
    : first && pinned
      ? { accounts: [first, ...others] as const, instanceId: pinned }
      : selected;
  const [preferences, setPreferences] = useState<ReadonlyMap<string, boolean>>(new Map());
  const enabled = addresses.filter(
    (address) =>
      preferences.get(address) ??
      (watched?.accounts.includes(address) || !previousMail.includes(address)),
  );
  const watching = [
    ...(watched?.accounts.filter((address) => enabled.includes(address)) ?? []),
    ...enabled.filter((address) => !watched?.accounts.includes(address)),
  ];
  const [primary, ...remaining] = watching;
  const watchChanged = watched && (mailChanged || !Equal.equals(watching, watched.accounts));
  const removing = !!slack.changed || !!watched?.accounts.some((a) => !watching.includes(a));
  const stopping = !!watched && !primary;
  const notes = {
    ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
    ...(memory.trim() ? { memory: memory.trim() } : {}),
  };
  const sources = {
    name: name.trim(),
    ...notes,
    ...(gmail ? { gmail } : {}),
    ...(editable && slack.slack && { slack: slack.slack }),
    ...(url.trim() ? { githubProject: projectBoardUrl(url) } : {}),
  };
  const valid =
    (initial && !editable) ||
    (validSources(sources) &&
      (!workspace || projectId) &&
      (!editable || slack.valid || slack.empty));
  const dirty =
    !initial ||
    !editable ||
    !!watchChanged ||
    !Equal.equals(botFields(initial), botFields(sources));
  const submit = async () => {
    if (!valid || !dirty || busy) return;
    if (stopping && !confirm) {
      setConfirm(true);
      return;
    }
    setError(undefined);
    const result = await onSave(
      !initial
        ? { type: "create", ...sources, ...(projectId && { projectId }) }
        : editable
          ? {
              type: "edit",
              botId: initial.id,
              previous: botFields(initial),
              next: botFields(sources),
              ...(watch &&
                watched &&
                watchChanged && {
                  watch: {
                    watchId: watch.watchId,
                    previous: watched.accounts,
                    accounts: primary ? [primary, ...remaining] : null,
                  },
                }),
            }
          : { type: "notes", botId: initial.id, ...notes },
    );
    if (result) {
      setConfirm(false);
      setError(result);
    } else if (details) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      disablePointerDismissal={dirty}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pe-6">
            <DialogTitle>{details ? gt`Bot details` : bot ? bot.name : gt`New bot`}</DialogTitle>
            {details && !confirm && (
              <ToggleGroup
                aria-label={gt`Bot details`}
                value={[activity ? "activity" : "settings"]}
                onValueChange={([value]) => {
                  if (value) setActivity(value === "activity");
                }}
              >
                <Toggle value="settings">
                  <T>Settings</T>
                </Toggle>
                <Toggle value="activity">
                  <T>Activity</T>
                  {details.issue && <TriangleAlertIcon aria-label={gt`Check watch status`} />}
                </Toggle>
              </ToggleGroup>
            )}
          </div>
        </DialogHeader>
        <DialogPanel key={confirm ? "confirm" : activity ? "activity" : "settings"}>
          {confirm ? (
            <div className="space-y-2 text-sm">
              <h3 className="font-medium">
                <T>Stop watching Gmail?</T>
              </h3>
              <p>
                <T>
                  This clears the queue, findings, review history and saved inputs. Your mail and T3
                  threads stay intact.
                </T>
              </p>
            </div>
          ) : activity ? (
            details?.activity
          ) : (
            <div className="space-y-4 text-sm">
              {(!bot || editable) && (
                <label className="grid gap-1.5">
                  <T>Name</T>
                  <Input
                    value={name}
                    maxLength={80}
                    placeholder={gt`For example, client follow-ups`}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              )}
              <label className="grid gap-1.5">
                <T>Purpose</T>
                <Textarea
                  rows={2}
                  value={purpose}
                  maxLength={1500}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder={gt`What should this bot check?`}
                />
              </label>

              {(!bot || editable) && (
                <div className="space-y-4 border-y border-border/70 py-4">
                  {supportsGmail ? (
                    <div className="space-y-2">
                      <GmailPicker
                        environmentId={environmentId}
                        value={mail}
                        onChange={setMail}
                        pinned={pinned}
                        disabled={busy}
                        invalid={!!gmail && !validMail(gmail)}
                        status={watched && <SourceStatus status={watch?.status} />}
                      />
                      {watched &&
                        addresses.length > 0 &&
                        (addresses.length > 1 || !primary || mailChanged) && (
                          <details className="text-xs text-muted-foreground">
                            <summary className="cursor-pointer hover:text-foreground">
                              {gt`Watched accounts · ${{ count: watching.length }} of ${{ total: addresses.length }}`}
                            </summary>
                            <div className="mt-2 space-y-2">
                              {addresses.map((address) => (
                                <label
                                  key={address}
                                  className="flex items-center gap-2 wrap-anywhere"
                                >
                                  <Checkbox
                                    checked={watching.includes(address)}
                                    disabled={busy}
                                    onCheckedChange={(value) =>
                                      setPreferences(new Map(preferences).set(address, value))
                                    }
                                  />
                                  {address}
                                </label>
                              ))}
                            </div>
                          </details>
                        )}
                      {gmail && !watched && (
                        <p className="text-xs text-muted-foreground">
                          <T>To check new mail automatically, choose Watch Gmail in Activity.</T>
                        </p>
                      )}
                    </div>
                  ) : (
                    <label className="grid gap-1.5">
                      <T>Gmail account</T>
                      <Input
                        type="email"
                        value={typeof mail === "string" ? mail : ""}
                        placeholder={gt`An address already connected to Codex`}
                        onChange={(e) => setMail(e.target.value)}
                      />
                    </label>
                  )}
                  {editable && (
                    <section className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          htmlFor="slack-source"
                          className="flex items-center gap-2 font-medium"
                        >
                          <RadioIcon className="size-4 text-muted-foreground" />
                          <T>Slack</T>
                        </label>
                        <SourceStatus status={details?.slack?.status} />
                        {slack.selector}
                        {slack.fields}
                      </div>
                      {!slack.model && (
                        <p className="text-xs text-muted-foreground">
                          <T>Connect a local Codex account with Slack enabled.</T>
                        </p>
                      )}
                      {slack.model && slack.kind !== "off" && (
                        <details className="text-xs text-muted-foreground">
                          <summary className="cursor-pointer hover:text-foreground">
                            <T>Review settings</T>
                          </summary>
                          <div className="mt-2 space-y-2 text-sm text-foreground">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <T>Review model</T>
                              {slack.picker}
                            </div>
                            <ReviewLimitSelect
                              value={slack.reviewLimit}
                              disabled={busy}
                              onChange={slack.setReviewLimit}
                            />
                          </div>
                        </details>
                      )}
                      {slack.slack && !initial?.slack && (
                        <p className="text-xs text-muted-foreground">
                          <T>
                            Saving starts the Slack watch. Reviews send excerpts to the selected
                            model. This watch never posts to Slack.
                          </T>
                        </p>
                      )}
                    </section>
                  )}
                </div>
              )}
              <label className="grid gap-1.5">
                <T>Bot memory</T>
                <Textarea
                  rows={2}
                  value={memory}
                  maxLength={4000}
                  onChange={(e) => setMemory(e.target.value)}
                  placeholder={gt`Add names, definitions or review criteria to remember.`}
                />
              </label>
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                  <T>Context for new threads</T>
                </summary>
                <div className="mt-3 space-y-3">
                  {bot ? (
                    <section className="min-w-0 space-y-1.5">
                      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border border-border/70 p-3 text-xs leading-relaxed">
                        {!editable && bot.gmail && (
                          <>
                            <dt className="text-muted-foreground">
                              <T>Gmail accounts</T>
                            </dt>
                            <dd className="wrap-anywhere">
                              {botGmailAddresses(bot.gmail).join(" · ")}
                            </dd>
                          </>
                        )}
                        {bot.gmail && drive && (
                          <>
                            <dt className="self-center text-muted-foreground">
                              <T>Google Drive</T>
                            </dt>
                            <dd className="flex min-w-0 flex-wrap items-center gap-2">
                              <span className="wrap-anywhere">
                                {bot.drive?.accounts.map((a) => a.address).join(" · ") ?? gt`Off`}
                              </span>
                              <DriveButton
                                environmentId={environmentId}
                                botId={bot.id}
                                addresses={botGmailAddresses(bot.gmail)}
                                {...drive}
                                current={bot.drive}
                                disabled={busy || mailChanged}
                              />
                            </dd>
                          </>
                        )}
                        {bot.githubProject && (
                          <>
                            <dt className="text-muted-foreground">
                              <T>GitHub Project</T>
                            </dt>
                            <dd className="wrap-anywhere">{bot.githubProject}</dd>
                          </>
                        )}
                        {!editable && bot.slack && (
                          <>
                            <dt className="text-muted-foreground">
                              <T>Slack</T>
                            </dt>
                            <dd className="wrap-anywhere">
                              {bot.slack.target === "mentions"
                                ? gt`Mentions of me`
                                : bot.slack.target === "direct"
                                  ? gt`Direct messages`
                                  : slackTargets(bot.slack)
                                      .map((id) => bot.slackChannelNames?.[id] ?? id)
                                      .join(" · ")}
                            </dd>
                          </>
                        )}
                        <dt className="text-muted-foreground">
                          <T>Workspace</T>
                        </dt>
                        <dd className="wrap-anywhere">
                          {bot.workspaceRoot ?? gt`Separate folder for this bot`}
                        </dd>
                      </dl>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        <T>
                          Each thread starts with this bot’s sources, purpose and memory. Other
                          conversations stay separate. Connected tools keep their permissions.
                        </T>
                      </p>
                    </section>
                  ) : (
                    <>
                      <label className="grid gap-1.5">
                        <T>GitHub Project URL</T>
                        <Input
                          type="url"
                          value={url}
                          placeholder="https://github.com/orgs/example/projects/1"
                          onChange={(e) => setUrl(e.target.value)}
                        />
                      </label>
                      <div className="grid gap-1.5">
                        <label htmlFor="bot-workspace">
                          <T>Workspace</T>
                        </label>
                        <Select
                          value={workspace}
                          onValueChange={(value) => setWorkspace(value ?? "")}
                        >
                          <SelectTrigger id="bot-workspace">
                            <SelectValue>
                              {selectedWorkspace?.label ?? gt`Separate folder for this bot`}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectPopup>
                            <SelectItem value="">
                              <T>Separate folder for this bot</T>
                            </SelectItem>
                            {workspaces.map((p) => (
                              <SelectItem key={p.id} value={p.id} label={p.title}>
                                {p.label}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      </div>
                    </>
                  )}
                  <p className="text-xs text-muted-foreground">
                    <T>Saved notes apply to future turns. Keep credentials out.</T>
                  </p>
                </div>
              </details>
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          {!confirm && removing && editable && !error && (
            <p
              role="status"
              className="order-last w-full text-xs text-muted-foreground sm:order-first"
            >
              <T>
                Removing a source clears its pending requests. Other sources and T3 threads stay in
                place.
              </T>
            </p>
          )}
          {error && (
            <p role="alert" className="order-last w-full text-sm text-destructive sm:order-first">
              {error}
            </p>
          )}
          {bot && !bot.archived && activity && !confirm && (
            <div className="mr-auto">
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || (editable && dirty)}
                onClick={() => void onSave({ type: "archive", botId: bot.id, archived: true })}
              >
                <T>Archive bot</T>
              </Button>
            </div>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => (confirm ? setConfirm(false) : onClose())}
          >
            {dirty ? gt`Cancel` : gt`Close`}
          </Button>
          {(!activity || dirty) && (
            <Button
              size="sm"
              variant={confirm ? "destructive" : "default"}
              disabled={!valid || !dirty || busy}
              onClick={() => void submit()}
            >
              {confirm ? <T>Stop watching</T> : details ? gt`Save changes` : gt`Save`}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
