import {
  IsoDateTime,
  SlackAlert,
  SlackAppError,
  SlackAppProfile,
  SlackAppTopic,
  SlackAppWorkspace,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

const Token = Schema.RedactedFromValue(Schema.String);
const Managers = Schema.Array(Schema.Struct({ workspace: SlackAppWorkspace, token: Token }));
const Installed = Schema.Struct({
  status: Schema.Literal("installed"),
  userId: Schema.String,
  botToken: Token,
});
export type Installed = typeof Installed.Type;
const Connection = Schema.Struct({
  profile: SlackAppProfile,
  appToken: Token,
  paused: Schema.Boolean,
  install: Schema.Union([
    Installed,
    Schema.Struct({
      status: Schema.Literals(["install", "approval", "pending", "denied", "uninstalled"]),
    }),
  ]),
});
export type Connection = typeof Connection.Type;
const Conversation = Schema.Struct({
  topic: SlackAppTopic,
  title: Schema.String,
  updatedAt: IsoDateTime,
  messages: Schema.Array(
    Schema.Struct({
      ts: SlackAlert.fields.timestamp,
      user: Schema.String,
      text: Schema.String,
      reply: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type Conversation = typeof Conversation.Type;
export function recent(history: readonly Conversation[]) {
  return history.slice(0, 5).map(({ topic, title, updatedAt }) => ({ topic, title, updatedAt }));
}

const storageError = () => new SlackAppError({ reason: "storage" });
export const make = Effect.fn("SlackAppStore.make")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  function record<S extends Schema.Codec<unknown, unknown>>(schema: S) {
    const codec = Schema.fromJsonString(schema);
    const decode = Schema.decodeUnknownEffect(codec);
    const encode = Schema.encodeEffect(codec);
    return (key: string) => ({
      get: secrets.get(key).pipe(
        Effect.flatMap((value) =>
          Option.isSome(value) ? decode(decoder.decode(value.value)) : Effect.undefined,
        ),
        Effect.mapError(storageError),
      ),
      set: (data: S["Type"]) =>
        encode(data).pipe(
          Effect.flatMap((json) => secrets.set(key, encoder.encode(json))),
          Effect.mapError(storageError),
        ),
      remove: secrets.remove(key).pipe(Effect.mapError(storageError)),
    });
  }
  const connection = record(Connection);
  const conversations = record(
    Schema.Struct({
      conversations: Schema.Array(Conversation),
      seen: Schema.Array(Schema.String),
    }),
  );
  return {
    managers: record(Managers)("slack-app-managers"),
    bot: (botId: string) => connection(`slack-app-bot-${botId}`),
    history: (appId: string) => conversations(`slack-chat-${appId}`),
  };
});
export type Store = Effect.Success<ReturnType<typeof make>>;
