import { useState } from "react";
import { T, useGT } from "gt-react";
import * as Schema from "effect/Schema";
import {
  BotSources,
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

export function BotEditor({
  environmentId,
  supportsGmail,
  bot,
  busy,
  onSave,
  drive,
  onClose,
}: {
  environmentId: EnvironmentId;
  supportsGmail: boolean;
  bot: BotProfile | null;
  busy: boolean;
  onSave: (change: typeof BotChange.Type) => void;
  drive: { instanceId: ProviderInstanceId | undefined; onSaved: () => void } | undefined;
  onClose: () => void;
}) {
  const gt = useGT();
  const workspaces = useWorkspaceOptions(environmentId);
  const [name, setName] = useState("");
  const [mail, setMail] = useState<GmailDraft>(supportsGmail ? { accounts: [] } : "");
  const gmail = supportsGmail ? gmailSource(mail) : typeof mail === "string" ? mail.trim() : "";
  const [url, setUrl] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [purpose, setPurpose] = useState(bot?.purpose ?? "");
  const [memory, setMemory] = useState(bot?.memory ?? "");
  const notes = {
    ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
    ...(memory.trim() ? { memory: memory.trim() } : {}),
  };
  const sources = {
    name: name.trim(),
    ...notes,
    ...(gmail ? { gmail } : {}),
    ...(url.trim() ? { githubProject: projectBoardUrl(url) } : {}),
  };
  const selectedWorkspace = workspaces.find((p) => p.id === workspace);
  const projectId = selectedWorkspace?.id;
  const valid = bot || (validSources(sources) && (!workspace || projectId));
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
          <DialogTitle>{bot ? bot.name : gt`New bot`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            {bot ? (
              <section className="min-w-0 space-y-1.5">
                <h3 className="font-medium">
                  <T>Context for new threads</T>
                </h3>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border border-border/70 p-3 text-xs leading-relaxed">
                  {bot.gmail && (
                    <>
                      <dt className="text-muted-foreground">
                        <T>Gmail accounts</T>
                      </dt>
                      <dd className="wrap-anywhere">{botGmailAddresses(bot.gmail).join(" · ")}</dd>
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
                          disabled={busy}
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
                  {bot.slack && (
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
                  <T>Name</T>
                  <Input
                    value={name}
                    maxLength={80}
                    placeholder={gt`For example, client follow-ups`}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                {supportsGmail ? (
                  <GmailPicker
                    environmentId={environmentId}
                    value={mail}
                    onChange={setMail}
                    invalid={!!gmail && !validMail(gmail)}
                  />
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
                  <Select value={workspace} onValueChange={(value) => setWorkspace(value ?? "")}>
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
                <p className="text-xs leading-relaxed text-muted-foreground">
                  <T>
                    Sources guide the model. They do not change account permissions. Use a new bot
                    to switch accounts.
                  </T>
                </p>
              </>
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
            <label className="grid gap-1.5">
              <T>Bot memory</T>
              <Textarea
                rows={4}
                value={memory}
                maxLength={4000}
                onChange={(e) => setMemory(e.target.value)}
                placeholder={gt`Add names, definitions or review criteria to remember.`}
              />
            </label>
            <p className="text-xs leading-relaxed text-muted-foreground">
              <T>Saved notes apply to future turns. Keep credentials out.</T>
            </p>
          </div>
        </DialogPanel>
        <DialogFooter>
          {bot && !bot.archived ? (
            <div className="mr-auto">
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => onSave({ type: "archive", botId: bot.id, archived: true })}
              >
                <T>Archive bot</T>
              </Button>
            </div>
          ) : null}
          <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            size="sm"
            disabled={!valid || busy}
            onClick={() => {
              if (!valid) return;
              onSave(
                bot
                  ? { type: "notes", botId: bot.id, ...notes }
                  : { type: "create", ...sources, ...(projectId ? { projectId } : {}) },
              );
            }}
          >
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
