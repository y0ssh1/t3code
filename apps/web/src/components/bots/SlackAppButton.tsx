import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type BotProfile,
  type EnvironmentId,
  type SlackAppCommand,
  SlackAppError,
  type SlackAppStatus,
} from "@t3tools/contracts";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ClipboardPasteIcon,
  KeyRoundIcon,
  MessagesSquareIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useOpenInSystemBrowser } from "~/browser/useOpenInSystemBrowser";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Badge } from "../ui/badge";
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
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { useBotReviewModel } from "./useBotReviewModel";

const managerUrl =
  "https://api.slack.com/apps?new_app=1&manifest_json=" +
  encodeURIComponent(
    JSON.stringify({
      display_information: { name: "T3 Personal Setup" },
      oauth_config: {
        scopes: {
          user: ["app_configurations:read", "app_configurations:write", "managed_apps:install"],
        },
      },
    }),
  );
const isAppError = Schema.is(SlackAppError);
type Props = {
  environmentId: EnvironmentId;
  bot: BotProfile;
  canReview: boolean;
  onReview: (topic: string) => void;
};
type Page = "home" | "setup" | "edit" | "disconnect" | "forget";

export function SlackAppButton(props: Props) {
  const { environmentId, bot } = props;
  const allowed = useAtomValue(serverEnvironment.changeBotSlackApp.permissionAtom(environmentId));
  const query = useEnvironmentQuery(
    allowed
      ? serverEnvironment.botSlackAppStatus({ environmentId, input: { botId: bot.id } })
      : null,
  );
  const [open, setOpen] = useState(false);
  if (!allowed) return null;
  const app = query.data?.app;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {app?.status === "online" ? (
          <span className="size-2 rounded-full bg-success" />
        ) : (
          <MessagesSquareIcon />
        )}
        {app ? <T>Slack app</T> : <T>Add to Slack</T>}
      </Button>
      {open && query.data ? (
        <SlackAppDialog {...props} status={query.data} onClose={() => setOpen(false)} />
      ) : null}
      {open && !query.data ? (
        <Dialog open onOpenChange={setOpen}>
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>
                <T>Slack app</T>
              </DialogTitle>
            </DialogHeader>
            <DialogPanel>{query.error ?? <T>Connecting…</T>}</DialogPanel>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}

function SlackAppDialog({
  environmentId,
  bot,
  status,
  canReview,
  onReview,
  onClose,
}: Props & { status: SlackAppStatus; onClose: () => void }) {
  const gt = useGT();
  const open = useOpenInSystemBrowser(null);
  const change = useAtomCommand(serverEnvironment.changeBotSlackApp);
  const { app, workspaces } = status;
  const [step, setStep] = useState<Page>("home");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [team, setTeam] = useState<string>();
  const workspace =
    workspaces.find((row) => row.teamId === (app?.workspace.teamId ?? team)) ??
    (!app ? workspaces.at(-1) : undefined);
  const show = (next: Page) => {
    setError(undefined);
    setStep(next);
  };
  const visit = (url: string) =>
    void open(url).catch(() => setError(gt`Could not open Slack in your browser.`));
  const submit = async (input: SlackAppCommand) => {
    setBusy(true);
    setError(undefined);
    const result = await change({ environmentId, input });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const reason = squashAtomCommandFailure(result);
        setError(
          isAppError(reason)
            ? reason.message
            : gt`Could not update this Slack app. Check your connection and permissions.`,
        );
      }
      return;
    }
    if (input.type === "connectWorkspace" || input.type === "forgetWorkspace") setTeam(undefined);
    if (input.type === "disconnect") return onClose();
    show("home");
  };
  const cancel = (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={() => {
        if (step === "home") return onClose();
        show("home");
      }}
    >
      {step === "home" ? gt`Cancel` : gt`Back`}
    </Button>
  );
  const forget = workspace ? (
    <Button size="xs" variant="ghost" disabled={busy} onClick={() => show("forget")}>
      <KeyRoundIcon />
      <T>Forget setup access</T>
    </Button>
  ) : null;

  const common = { busy, error, submit };
  let content: ReactNode;
  if (step === "setup" || (!app && !workspace)) {
    content = <WorkspaceSetup {...common} visit={visit} cancel={cancel} setError={setError} />;
  } else if (step === "forget" && workspace) {
    content = (
      <SlackPage
        heading={gt`Forget setup access?`}
        error={error}
        footer={
          <>
            {" "}
            {cancel}
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => void submit({ type: "forgetWorkspace", teamId: workspace.teamId })}
            >
              <T>Forget setup access</T>
            </Button>
          </>
        }
      >
        {" "}
        <p className="font-medium">{workspace.name}</p>
        <p>
          <T>
            Remove the setup token from this server. Existing bots keep working. To install another
            app, reconnect the workspace.
          </T>
        </p>
      </SlackPage>
    );
  } else if (step === "disconnect" && app) {
    content = (
      <SlackPage
        heading={gt`Disconnect this app?`}
        error={error}
        footer={
          <>
            {" "}
            {cancel}
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => void submit({ type: "disconnect", botId: bot.id, appId: app.appId })}
            >
              <T>Disconnect</T>
            </Button>
          </>
        }
      >
        {" "}
        <p className="font-medium">
          {app.name} · {app.workspace.name}
        </p>
        <p>
          <T>
            Stop replies and remove this app’s credentials and Slack history from this server.
            Private T3 threads remain. Uninstall the app separately in Slack.
          </T>
        </p>
      </SlackPage>
    );
  } else if (!app || step === "edit") {
    content = (
      <ReplyEditor
        key={app?.appId ?? "new"}
        {...common}
        cancel={cancel}
        forget={forget}
        bot={bot}
        status={status}
        workspace={workspace}
        environmentId={environmentId}
        setTeam={setTeam}
        onSetup={() => show("setup")}
      />
    );
  } else {
    content = (
      <ConnectedApp
        {...common}
        app={app}
        botId={bot.id}
        workspace={workspace}
        forget={forget}
        visit={visit}
        show={show}
        onClose={onClose}
        onReview={onReview}
        canReview={canReview}
      />
    );
  }
  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(value) => {
        if (!value && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-lg">{content} </DialogPopup>
    </Dialog>
  );
}

type Controls = {
  error: string | undefined;
  busy: boolean;
  submit: (input: SlackAppCommand) => Promise<void>;
};
type Workspace = SlackAppStatus["workspaces"][number] | undefined;
function SlackPage({
  heading,
  error,
  children,
  footer,
}: {
  heading: string;
  error: string | undefined;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <>
      {" "}
      <DialogHeader>
        <DialogTitle>
          <span className="flex items-center gap-2">
            <MessagesSquareIcon className="size-5" />
            {heading}
          </span>
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-4 text-sm">
          {children}{" "}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>{footer}</DialogFooter>
    </>
  );
}

function WorkspaceSetup({
  busy,
  error,
  cancel,
  visit,
  submit,
  setError,
}: Controls & {
  cancel: ReactNode;
  visit: (url: string) => void;
  setError: (error: string | undefined) => void;
}) {
  const gt = useGT();
  const [token, setToken] = useState("");
  const paste = async () => {
    const value = (await navigator.clipboard?.readText().catch(() => ""))?.trim();
    if (!value?.startsWith("xoxp-")) {
      setToken("");
      setError(gt`Paste the User OAuth Token into the field.`);
      return;
    }
    setToken(value);
    setError(undefined);
  };
  return (
    <SlackPage
      heading={gt`Connect a Slack workspace`}
      error={error}
      footer={
        <>
          {" "}
          {cancel}
          <Button
            size="sm"
            disabled={busy || !token.startsWith("xoxp-")}
            onClick={() => void submit({ type: "connectWorkspace", token: Redacted.make(token) })}
          >
            {busy ? gt`Connecting…` : gt`Connect workspace`}
          </Button>
        </>
      }
    >
      {" "}
      <p className="text-muted-foreground">
        <T>Set up once per workspace. Each bot gets its own Slack app, name and conversations.</T>
      </p>
      <ol className="list-decimal space-y-3 pl-5 marker:text-muted-foreground">
        <li className="pl-1">
          <T>Choose a workspace and create T3 Personal Setup with the prefilled settings.</T>
          <div className="mt-2">
            <Button size="sm" variant="outline" onClick={() => visit(managerUrl)}>
              <T>Create setup app</T>
              <ArrowUpRightIcon />
            </Button>
          </div>
        </li>
        <li className="pl-1">
          <T>In OAuth &amp; Permissions, install it to your workspace and click Allow.</T>
        </li>
        <li className="pl-1">
          <T>Copy the User OAuth Token from that page and paste it here.</T>
        </li>
      </ol>
      <div className="grid gap-1.5">
        <label htmlFor="slack-setup-token">
          <T>User OAuth Token</T>
        </label>
        <div className="flex gap-2">
          <Input
            id="slack-setup-token"
            type="password"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="xoxp-…"
            value={token}
            onChange={(event) => setToken(event.target.value.trim())}
            disabled={busy}
          />
          <Button size="sm" variant="outline" onClick={() => void paste()} disabled={busy}>
            <ClipboardPasteIcon />
            <T>Paste</T>
          </Button>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          <T>
            This token lets Personal manage and install apps. It stays in the selected server’s
            secret store. You can forget it after installation.
          </T>
        </p>
      </div>
    </SlackPage>
  );
}

function ReplyEditor({
  environmentId,
  bot,
  status,
  workspace,
  busy,
  error,
  submit,
  cancel,
  forget,
  onSetup,
  setTeam,
}: Controls & {
  environmentId: EnvironmentId;
  bot: BotProfile;
  status: SlackAppStatus;
  workspace: Workspace;
  cancel: ReactNode;
  forget: ReactNode;
  onSetup: () => void;
  setTeam: (id: string) => void;
}) {
  const gt = useGT();
  const { app, workspaces } = status;
  const [name, setName] = useState(bot.name.slice(0, 35));
  const [instructions, setInstructions] = useState(app?.instructions ?? "");
  const [threadReplies, setThreadReplies] = useState(true);
  const { model, picker } = useBotReviewModel(environmentId, busy, app?.modelSelection);
  const ref = app ? { botId: bot.id, appId: app.appId } : undefined;
  return (
    <SlackPage
      heading={app ? gt`Edit Slack replies` : gt`Add to Slack`}
      error={error}
      footer={
        <>
          {" "}
          {!app && <div className="mr-auto">{forget}</div>}
          {cancel}
          <Button
            size="sm"
            disabled={busy || !model || (!app && (!workspace || !name.trim()))}
            onClick={() => {
              if (!model) return;
              const options = { instructions: instructions.trim(), modelSelection: model };
              if (ref) void submit({ type: "edit", ...ref, ...options });
              else if (workspace)
                void submit({
                  type: "create",
                  botId: bot.id,
                  teamId: workspace.teamId,
                  name: name.trim(),
                  threadReplies,
                  ...options,
                });
            }}
          >
            {app ? gt`Save` : busy ? gt`Installing…` : gt`Create and install`}
          </Button>
        </>
      }
    >
      {" "}
      {!app && workspace ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="slack-team">
              <T>Workspace</T>
            </label>
            <Button size="xs" variant="ghost" onClick={onSetup} disabled={busy}>
              <PlusIcon />
              <T>Connect another</T>
            </Button>
          </div>
          <Select
            value={workspace.teamId}
            onValueChange={(value) => {
              if (value) setTeam(value);
            }}
          >
            <SelectTrigger id="slack-team" disabled={busy}>
              <SelectValue>{workspace.name}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {workspaces.map((row) => (
                <SelectItem key={row.teamId} value={row.teamId}>
                  {row.name} · {row.teamId}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      ) : null}
      {!app && (
        <div className="grid gap-1.5">
          <label htmlFor="slack-app-name">
            <T>Slack app name</T>
          </label>
          <Input
            id="slack-app-name"
            value={name}
            maxLength={35}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
      )}
      <div className="grid gap-1.5">
        <label htmlFor="slack-app-instructions">
          <T>Instructions for team replies</T>
        </label>
        <Textarea
          rows={3}
          maxLength={1500}
          id="slack-app-instructions"
          value={instructions}
          disabled={busy}
          onChange={(event) => setInstructions(event.target.value)}
          placeholder={gt`For example, help the team clarify deadlines and next steps.`}
        />
        <p className="text-xs leading-relaxed text-muted-foreground">
          <T>
            Only include information everyone can see. Personal memory, mail and tools stay private.
          </T>
        </p>
      </div>
      {!app && (
        <div className="space-y-1.5">
          <label className="flex items-center gap-2">
            <Checkbox
              checked={threadReplies}
              onCheckedChange={(value) => setThreadReplies(value)}
              disabled={busy}
            />
            <T>Let anyone continue the thread without mentioning the bot again</T>
          </label>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {threadReplies
              ? gt`Requires access to messages in public and private channels the bot joins. It only answers mentions and replies in those threads.`
              : gt`The bot only receives and answers messages that mention it.`}
          </p>
        </div>
      )}
      {model ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <T>Reply model</T>
          {picker}
        </div>
      ) : (
        <p role="alert" className="text-destructive">
          <T>Connect a local Codex account to reply.</T>
        </p>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        <T>
          When this server is running, messages are sent to the selected model and replies are
          posted automatically in Slack.
        </T>
      </p>
    </SlackPage>
  );
}

function ConnectedApp({
  app,
  botId,
  busy,
  error,
  workspace,
  forget,
  submit,
  show,
  onClose,
  visit,
  onReview,
  canReview,
}: Controls &
  Pick<Props, "canReview" | "onReview"> & {
    app: NonNullable<SlackAppStatus["app"]>;
    botId: string;
    workspace: Workspace;
    forget: ReactNode;
    show: (page: Page) => void;
    onClose: () => void;
    visit: (url: string) => void;
  }) {
  const gt = useGT();
  const ref = { botId, appId: app.appId };
  const installed = ["online", "offline", "connecting", "paused"].includes(app.status);
  const labels = {
    install: gt`Install needed`,
    approval: gt`Approval required`,
    pending: gt`Waiting for approval`,
    denied: gt`Approval denied`,
    connecting: gt`Connecting…`,
    online: gt`Online`,
    offline: gt`Reconnecting…`,
    paused: gt`Paused`,
    uninstalled: gt`Disconnected`,
  };
  return (
    <SlackPage
      heading={gt`Slack app`}
      error={error}
      footer={
        <>
          {" "}
          <div className="mr-auto">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => show("disconnect")}>
              <T>Disconnect</T>
            </Button>
          </div>
          {installed || !workspace ? (
            <Button size="sm" disabled={busy} onClick={onClose}>
              <CheckIcon />
              <T>Done</T>
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void submit({
                  type: "install",
                  ...ref,
                  requestApproval: app.status === "approval",
                })
              }
            >
              {busy
                ? gt`Installing…`
                : app.status === "approval"
                  ? gt`Request approval`
                  : gt`Retry installation`}
            </Button>
          )}
        </>
      }
    >
      {" "}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium wrap-anywhere">{app.name}</p>
          <p className="text-xs text-muted-foreground">
            {app.workspace.name} · {app.appId}
          </p>
        </div>
        <Badge variant={app.status === "online" ? "success" : "secondary"}>
          {labels[app.status]}
        </Badge>
      </div>
      {installed ? (
        <div className="space-y-3">
          <p>
            {app.threadReplies ? (
              <T>
                Invite this app to a channel and mention it. Anyone can continue in the same thread.
              </T>
            ) : (
              <T>Invite this app to a channel. Mention it each time you want a reply.</T>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                visit(
                  `https://slack.com/app_redirect?app=${app.appId}&team=${app.workspace.teamId}`,
                )
              }
            >
              <T>Open in Slack</T>
              <ArrowUpRightIcon />
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void submit({ type: "pause", ...ref, paused: app.status !== "paused" })
              }
            >
              {app.status === "paused" ? (
                <>
                  <PlayIcon />
                  <T>Resume</T>
                </>
              ) : (
                <>
                  <PauseIcon />
                  <T>Pause</T>
                </>
              )}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => show("edit")}>
              <T>Edit replies</T>
            </Button>
          </div>
          {app.issue && (
            <p role="alert" className="text-xs text-destructive">
              {app.issue === "model"
                ? gt`The model could not reply. Check your Codex account.`
                : app.issue === "limited"
                  ? gt`Too many requests. Try again in a minute.`
                  : gt`The last reply could not be sent. Check the app in Slack.`}
            </p>
          )}
        </div>
      ) : (
        <>
          <p>
            {app.status === "pending"
              ? gt`After an admin approves this app, retry installation here.`
              : app.status === "approval"
                ? gt`Your workspace requires approval. Send a request to a Slack admin to continue.`
                : gt`Check access in Slack, then retry installation for this app.`}
          </p>
          {!workspace && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => show("setup")}>
              <T>Connect workspace</T>
            </Button>
          )}
        </>
      )}
      {app.conversations.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          <h3 className="font-medium">
            <T>Recent Slack threads</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>Review the conversation in a private T3 thread. Nothing goes back to Slack.</T>
          </p>
          {app.conversations.map((row) => (
            <div key={row.topic} className="flex items-center justify-between gap-3">
              <span className="line-clamp-2 wrap-anywhere">{row.title}</span>
              <Button
                size="xs"
                variant="outline"
                disabled={!canReview || busy}
                onClick={() => onReview(row.topic)}
              >
                <T>Review privately</T>
                <ArrowUpRightIcon />
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-1 border-t pt-2">
        <Button
          size="xs"
          variant="ghost"
          onClick={() => visit(`https://api.slack.com/apps/${app.appId}`)}
        >
          <T>App settings</T>
          <ArrowUpRightIcon />
        </Button>
        {forget}
      </div>
    </SlackPage>
  );
}
