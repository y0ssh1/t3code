import { SlackAppError, SlackAppProfile, SlackAppWorkspace } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as Socket from "effect/socket/Socket";

type Token = Redacted.Redacted<string>;
const TokenSchema = Schema.RedactedFromValue(Schema.String);
const envelope = Schema.Struct({
  ok: Schema.Boolean,
  error: Schema.optionalKey(Schema.String),
  app_id: Schema.optionalKey(Schema.String),
  app_token: Schema.optionalKey(TokenSchema),
  api_access_tokens: Schema.optionalKey(
    Schema.Struct({ bot_access_token: Schema.optionalKey(TokenSchema) }),
  ),
  team: Schema.optionalKey(Schema.String),
  team_id: Schema.optionalKey(Schema.String),
  is_enterprise_install: Schema.optionalKey(Schema.Boolean),
  user_id: Schema.optionalKey(Schema.String),
  bot_id: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
});
const decode = Schema.decodeUnknownEffect(envelope);
const isSlackError = Schema.is(SlackAppError);
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const workspace = Schema.is(SlackAppWorkspace);
const appId = Schema.is(SlackAppProfile.fields.appId);

const botScopes = (threadReplies: boolean) => [
  "app_mentions:read",
  "chat:write",
  ...(threadReplies ? ["channels:history", "groups:history"] : []),
];

type Installation =
  | { status: "approval" | "pending" | "denied" }
  | { status: "installed"; botToken: Token; userId: string };

export class SlackAppApi extends Context.Service<
  SlackAppApi,
  {
    readonly workspace: (token: Token) => Effect.Effect<SlackAppWorkspace, SlackAppError>;
    readonly create: (
      token: Token,
      name: string,
      threadReplies: boolean,
    ) => Effect.Effect<{ appId: string; appToken: Token }, SlackAppError>;
    readonly install: (
      token: Token,
      app: SlackAppProfile,
      requestApproval: boolean,
    ) => Effect.Effect<Installation, SlackAppError>;
    readonly socket: (token: Token) => Effect.Effect<Socket.Socket, SlackAppError>;
    readonly post: (
      token: Token,
      channel: string,
      thread: string,
      text: string,
    ) => Effect.Effect<void, SlackAppError>;
  }
>()("t3/bots/SlackAppApi") {}

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const construct = yield* Socket.WebSocketConstructor;
  const call = Effect.fn("SlackAppApi.call")(
    function* (
      method:
        | "auth.test"
        | "apps.manifest.create"
        | "apps.managedInstall"
        | "apps.connections.open"
        | "chat.postMessage",
      token: Token,
      body: Record<string, Schema.Json> = {},
    ) {
      const request = HttpClientRequest.post("https://slack.com/api/" + method).pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.bodyJsonUnsafe(body),
      );
      const response = yield* http.execute(request);
      if (response.status === 429) return yield* new SlackAppError({ reason: "limited" });
      if (response.status !== 200) return yield* new SlackAppError({ reason: "network" });
      const data = yield* decode(yield* response.json);
      const scopes = response.headers["x-oauth-scopes"]?.split(",").map((s) => s.trim()) ?? [];
      if (data.ok) return { data, scopes };
      switch (data.error) {
        case "invalid_auth":
        case "not_authed":
        case "token_expired":
        case "account_inactive":
        case "token_revoked":
          return yield* new SlackAppError({ reason: "token" });
        case "missing_scope":
          return yield* new SlackAppError({ reason: "permissions" });
        case "invalid_manifest":
        case "invalid_app_name":
        case "name_taken":
          return yield* new SlackAppError({ reason: "name" });
        case "ratelimited":
          return yield* new SlackAppError({ reason: "limited" });
        case "feature_not_enabled":
        case "not_allowed_token_type":
        case "enterprise_only_feature":
          return yield* new SlackAppError({ reason: "unsupported" });
        default:
          if (method === "apps.managedInstall") return { data, scopes };
          return yield* new SlackAppError({ reason: "install" });
      }
    },
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.timeout("18 seconds"),
    Effect.mapError((error) =>
      isSlackError(error) ? error : new SlackAppError({ reason: "network" }),
    ),
  );

  const identify = Effect.fn("SlackAppApi.workspace")(function* (token: Token) {
    if (!Redacted.value(token).startsWith("xoxp-"))
      return yield* new SlackAppError({ reason: "token" });
    const { data, scopes } = yield* call("auth.test", token);
    const team = { teamId: data.team_id, name: data.team };
    if (!workspace(team) || data.bot_id || data.is_enterprise_install)
      return yield* new SlackAppError({ reason: "workspace" });
    if (!["app_configurations:write", "managed_apps:install"].every((s) => scopes.includes(s)))
      return yield* new SlackAppError({ reason: "permissions" });
    return team;
  });

  const invalidManifest = () => new SlackAppError({ reason: "name" });
  const create = Effect.fn("SlackAppApi.create")(function* (
    token: Token,
    name: string,
    threadReplies: boolean,
  ) {
    const manifest = yield* encode({
      display_information: { name },
      features: { bot_user: { display_name: name, always_online: false } },
      oauth_config: { scopes: { bot: botScopes(threadReplies) } },
      settings: {
        socket_mode_enabled: true,
        event_subscriptions: {
          bot_events: [
            "app_mention",
            "app_uninstalled",
            ...(threadReplies ? ["message.channels", "message.groups"] : []),
          ],
        },
      },
    }).pipe(Effect.mapError(invalidManifest));
    const { data } = yield* call("apps.manifest.create", token, {
      manifest,
      generate_app_token: true,
    });
    if (
      !appId(data.app_id) ||
      !data.app_token ||
      !Redacted.value(data.app_token).startsWith("xapp-")
    )
      return yield* new SlackAppError({ reason: "unsupported" });
    return { appId: data.app_id, appToken: data.app_token };
  });

  const install = Effect.fn("SlackAppApi.install")(function* (
    token: Token,
    app: SlackAppProfile,
    requestApproval: boolean,
  ): Effect.fn.Return<Installation, SlackAppError> {
    const { data } = yield* call("apps.managedInstall", token, {
      app_id: app.appId,
      team_id: app.workspace.teamId,
      bot_scopes: botScopes(app.threadReplies),
      ...(requestApproval ? { request_approval: true } : {}),
    });
    if (!data.ok) {
      switch (data.error) {
        case "app_approval_request_eligible":
          return { status: "approval" };
        case "app_approval_request_pending":
        case "admin_approval_required":
          return { status: "pending" };
        case "app_approval_request_denied":
        case "installation_denied":
          return { status: "denied" };
        default:
          return yield* new SlackAppError({ reason: "install" });
      }
    }
    const botToken = data.api_access_tokens?.bot_access_token;
    if (
      data.app_id !== app.appId ||
      data.team_id !== app.workspace.teamId ||
      !botToken ||
      !Redacted.value(botToken).startsWith("xoxb-")
    )
      return yield* new SlackAppError({ reason: "install" });
    const { data: bot } = yield* call("auth.test", botToken);
    if (
      !bot.user_id ||
      !bot.bot_id ||
      bot.team_id !== app.workspace.teamId ||
      bot.is_enterprise_install
    )
      return yield* new SlackAppError({ reason: "install" });
    return { status: "installed", botToken, userId: bot.user_id };
  });

  const socket = Effect.fn("SlackAppApi.socket")(function* (token: Token) {
    const { data } = yield* call("apps.connections.open", token);
    if (!data.url || !/^wss:\/\/[a-z0-9-]+\.slack\.com\//i.test(data.url))
      return yield* new SlackAppError({ reason: "network" });
    return yield* Socket.makeWebSocket(data.url, { openTimeout: "15 seconds" }).pipe(
      Effect.provideService(Socket.WebSocketConstructor, construct),
    );
  });
  const post = Effect.fn("SlackAppApi.post")(function* (
    token: Token,
    channel: string,
    thread: string,
    text: string,
  ) {
    const answer = text
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .slice(0, 2900);
    yield* call("chat.postMessage", token, {
      channel,
      thread_ts: thread,
      text: answer,
      unfurl_links: false,
      unfurl_media: false,
      mrkdwn: false,
      parse: "none",
      reply_broadcast: false,
      blocks: [{ type: "section", text: { type: "plain_text", text: answer } }],
    });
  });
  return SlackAppApi.of({ workspace: identify, create, install, socket, post });
});
export const layer = Layer.effect(SlackAppApi, make);
