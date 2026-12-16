import {
  type BotProjectInput,
  type SlackAppCommand,
  SlackAppError,
  type SlackAppStatus,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as BotStore from "./BotStore.ts";
import * as SlackAppApi from "./SlackAppApi.ts";
import * as SlackAppSession from "./SlackAppSession.ts";
import * as SlackAppStore from "./SlackAppStore.ts";

type App = NonNullable<SlackAppStatus["app"]>;
type State = { workspaces: SlackAppStatus["workspaces"]; apps: ReadonlyMap<string, App> };
const changed = () => new SlackAppError({ reason: "changed" });
const storageError = () => new SlackAppError({ reason: "storage" });

export const make = Effect.fn("SlackApps.make")(function* () {
  const bots = yield* BotStore.BotRegistry;
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const api = yield* SlackAppApi.SlackAppApi;
  const store = yield* SlackAppStore.make();
  const sessions = yield* SlackAppSession.make(store);
  const workers = yield* FiberMap.make<string>();
  const changes = yield* Semaphore.make(1);
  const state = yield* SubscriptionRef.make<State>({ workspaces: [], apps: new Map() });
  const status = ({ botId }: typeof BotProjectInput.Type) =>
    SubscriptionRef.changes(state).pipe(
      Stream.map(({ apps, workspaces }): SlackAppStatus => {
        const app = apps.get(botId);
        return { workspaces, ...(app ? { app } : {}) };
      }),
      Stream.changesWith((a, b) => Equal.equals(a, b)),
    );
  const update = (id: string, modify: (current: App | undefined) => App | undefined) =>
    SubscriptionRef.update(state, (current) => {
      const apps = new Map(current.apps);
      const value = modify(apps.get(id));
      if (value) apps.set(id, value);
      else apps.delete(id);
      return { ...current, apps };
    });
  const refreshWorkspaces = Effect.gen(function* () {
    const managers = (yield* store.managers.get) ?? [];
    yield* SubscriptionRef.update(state, (current) => ({
      ...current,
      workspaces: managers.map((row) => row.workspace),
    }));
  });

  const activate = Effect.fn("SlackApps.activate")(function* (
    id: string,
    connection: SlackAppStore.Connection,
  ) {
    const { profile, install, paused } = connection;
    const history = (yield* store.history(profile.appId).get) ?? { conversations: [], seen: [] };
    yield* update(id, () => ({
      ...profile,
      conversations: SlackAppStore.recent(history.conversations),
      status: install.status !== "installed" ? install.status : paused ? "paused" : "connecting",
    }));
    if (paused || install.status !== "installed") return;
    const session = sessions.run(connection, install, history, ({ issue, ...patch }) =>
      update(id, (current) => {
        if (current?.appId !== profile.appId) return current;
        const { issue: previous, ...app } = current;
        const nextIssue = issue ?? (patch.status || patch.conversations ? previous : undefined);
        return { ...app, ...patch, ...(nextIssue ? { issue: nextIssue } : {}) };
      }),
    );
    const uninstall = changes.withPermits(1)(
      Effect.gen(function* () {
        const revoked = { ...connection, install: { status: "uninstalled" as const } };
        yield* store.bot(id).set(revoked);
        yield* update(id, (current) => current && { ...current, status: "uninstalled" });
      }),
    );
    yield* FiberMap.run(
      workers,
      id,
      session.pipe(
        Effect.andThen(uninstall),
        Effect.catch(() => update(id, (current) => current && { ...current, status: "offline" })),
        Effect.interruptible,
      ),
    );
  });
  const configure = Effect.fn("SlackApps.configure")(
    function* ({ id, archived }: BotStore.Profile) {
      yield* FiberMap.remove(workers, id);
      if (archived) return yield* update(id, () => undefined);
      const connection = yield* store.bot(id).get;
      if (connection) yield* activate(id, connection);
    },
    changes.withPermits(1),
    Effect.catch(() => Effect.logWarning("Could not restore a bot’s Slack app.")),
  );
  const start = Effect.gen(function* () {
    yield* refreshWorkspaces.pipe(
      Effect.catch(() => Effect.logWarning("Could not load Slack workspaces.")),
    );
    const { profiles } = yield* bots.read();
    yield* Effect.forEach(
      profiles.filter((p) => !p.archived),
      configure,
      { discard: true },
    );
  }).pipe(Effect.catch(() => Effect.logWarning("Could not load Slack app settings.")));

  const manager = Effect.fn("SlackApps.manager")(function* (teamId: string) {
    const found = (yield* store.managers.get)?.find((row) => row.workspace.teamId === teamId);
    if (!found) return yield* new SlackAppError({ reason: "workspace" });
    return found;
  });
  const save = Effect.fn("SlackApps.save")(function* (id: string, value: SlackAppStore.Connection) {
    yield* FiberMap.remove(workers, id);
    yield* store.bot(id).set(value);
    yield* activate(id, value);
  });
  const install = Effect.fn("SlackApps.install")(function* (
    id: string,
    value: SlackAppStore.Connection,
    requestApproval: boolean,
  ) {
    if (
      value.install.status === "installed" ||
      (requestApproval && value.install.status !== "approval")
    )
      return yield* changed();
    const { token } = yield* manager(value.profile.workspace.teamId);
    const result = yield* api.install(token, value.profile, requestApproval);
    yield* save(id, { ...value, install: result, paused: false });
  }, Effect.uninterruptible);

  const change = Effect.fn("SlackApps.change")(function* (input: SlackAppCommand) {
    if (input.type === "connectWorkspace" || input.type === "forgetWorkspace") {
      const managers = (yield* store.managers.get) ?? [];
      const setup =
        input.type === "connectWorkspace"
          ? { workspace: yield* api.workspace(input.token), token: input.token }
          : undefined;
      const next = managers.filter(
        (row) =>
          row.workspace.teamId !==
          (input.type === "forgetWorkspace" ? input.teamId : setup?.workspace.teamId),
      );
      if (setup) next.push(setup);
      if (next.length) yield* store.managers.set(next);
      else yield* store.managers.remove;
      return yield* refreshWorkspaces;
    }
    const id = input.botId;
    const { profiles } = yield* bots.read().pipe(Effect.mapError(storageError));
    if (!profiles.some((profile) => profile.id === id && !profile.archived))
      return yield* changed();
    const record = store.bot(id);
    const current = yield* record.get;
    if (input.type === "create" || input.type === "edit") {
      const instance = yield* registry.getInstance(input.modelSelection.instanceId);
      if (!instance?.enabled || !instance.slack?.reply)
        return yield* new SlackAppError({ reason: "provider" });
      if (!(yield* instance.slack.canReply))
        return yield* new SlackAppError({ reason: "instructions" });
    }
    if (input.type === "create") {
      if (current) return yield* changed();
      const { workspace, token } = yield* manager(input.teamId);
      const { name, threadReplies, instructions, modelSelection } = input;
      const connection = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const { appId, appToken } = yield* api.create(token, name, threadReplies);
          const value: SlackAppStore.Connection = {
            profile: { appId, workspace, name, threadReplies, instructions, modelSelection },
            appToken,
            paused: false,
            install: { status: "install" },
          };
          // Persist the new identity before install. Approval and network retries target this same Slack app.
          yield* save(id, value);
          return value;
        }),
      );
      return yield* install(id, connection, false);
    }
    if (!current || current.profile.appId !== input.appId) return yield* changed();
    switch (input.type) {
      case "install":
        return yield* install(id, current, input.requestApproval);
      case "pause":
        if (current.install.status !== "installed") return yield* changed();
        return yield* save(id, { ...current, paused: input.paused });
      case "edit":
        return yield* save(id, {
          ...current,
          profile: {
            ...current.profile,
            instructions: input.instructions,
            modelSelection: input.modelSelection,
          },
        });
      case "disconnect":
        yield* FiberMap.remove(workers, id);
        yield* store.history(current.profile.appId).remove;
        yield* record.remove;
        yield* update(id, () => undefined);
    }
  }, changes.withPermits(1));
  const conversation = Effect.fn("SlackApps.conversation")(function* (id: string, topic: string) {
    const current = yield* store.bot(id).get;
    if (!current || !topic.startsWith(current.profile.appId + ":")) return yield* changed();
    const match = (yield* store.history(current.profile.appId).get)?.conversations.find(
      (row) => row.topic === topic,
    );
    if (!match) return yield* changed();
    return match;
  });
  return { start, configure, change, status, conversation };
});
