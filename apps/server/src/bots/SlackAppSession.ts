import {
  SlackAlert,
  SlackAppError,
  type SlackAppProfile,
  type SlackAppStatus,
  SlackChannelId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Socket from "effect/socket/Socket";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as SlackAppApi from "./SlackAppApi.ts";
import * as SlackAppStore from "./SlackAppStore.ts";

const envelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.String,
      envelope_id: Schema.optionalKey(Schema.String),
      connection_info: Schema.optionalKey(Schema.Struct({ app_id: Schema.String })),
      payload: Schema.optionalKey(Schema.Unknown),
    }),
  ),
);
const EventPayload = Schema.Struct({
  team_id: Schema.String,
  api_app_id: Schema.String,
  event: Schema.Struct({
    type: Schema.String,
    bot_id: Schema.optionalKey(Schema.String),
    subtype: Schema.optionalKey(Schema.String),
    channel: Schema.optionalKey(SlackChannelId),
    user: Schema.optionalKey(Schema.String),
    text: Schema.optionalKey(Schema.String),
    ts: Schema.optionalKey(SlackAlert.fields.timestamp),
    thread_ts: Schema.optionalKey(SlackAlert.fields.timestamp),
  }),
});
const payload = Schema.decodeUnknownOption(EventPayload);
const isSlackError = Schema.is(SlackAppError);
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
type Message = {
  topic: string;
  channel: string;
  thread: string;
  ts: string;
  user: string;
  text: string;
};
type App = NonNullable<SlackAppStatus["app"]>;
type Publish = (
  patch: Pick<Partial<App>, "status" | "conversations"> & { issue?: App["issue"] },
) => Effect.Effect<void>;

function addressed(
  event: (typeof EventPayload.Type)["event"],
  profile: SlackAppProfile,
  self: string,
  active: (topic: string) => boolean,
): Message | undefined {
  const { channel, ts, thread_ts, user, text, type } = event;
  if (!channel || !ts || !text?.trim() || !user || user === self || event.bot_id || event.subtype)
    return;
  const thread = thread_ts ?? ts;
  const topic = `${profile.appId}:${channel}:${thread}`;
  const mention = `<@${self}>`;
  // One mention can arrive both as app_mention and as message, in either order.
  if (type === "app_mention") {
    if (!text.includes(mention)) return;
  } else if (
    type !== "message" ||
    !profile.threadReplies ||
    !thread_ts ||
    /<@[A-Z0-9]+[>|]/.test(text) ||
    !active(topic)
  )
    return;
  return {
    topic,
    channel,
    thread,
    ts,
    user,
    text: text.replaceAll(mention, "").trim().slice(0, 2400) || "👋",
  };
}

export const make = Effect.fn("SlackAppSession.make")(function* (store: SlackAppStore.Store) {
  const api = yield* SlackAppApi.SlackAppApi;
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const gate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const slots = yield* Semaphore.make(2);

  const run = Effect.fn("SlackAppSession.run")(function* (
    { profile, appToken }: SlackAppStore.Connection,
    { userId, botToken }: SlackAppStore.Installed,
    initial: { conversations: readonly SlackAppStore.Conversation[]; seen: readonly string[] },
    publish: Publish,
  ) {
    const record = store.history(profile.appId);
    let history = initial.conversations;
    let seen = initial.seen;
    const queue = yield* Queue.dropping<Message>(16);
    const pending = new Map<string, string>();
    let attempts: number[] = [];
    const enqueue = Effect.fn("SlackAppSession.enqueue")(function* (message: Message) {
      const key = `${message.channel}:${message.ts}`;
      if (pending.has(key) || seen.includes(key)) return;
      const now = yield* Clock.currentTimeMillis;
      attempts = attempts.filter((at) => now - at < 60_000);
      if (attempts.length >= 24 || !(yield* Queue.offer(queue, message))) {
        yield* publish({ issue: "limited" });
        return;
      }
      attempts.push(now);
      pending.set(key, message.topic);
    });

    const respond = Effect.fn("SlackAppSession.respond")(function* ({
      topic,
      channel,
      thread,
      user,
      text,
      ts,
    }: Message) {
      const current = history.find((row) => row.topic === topic);
      const earlier = current?.messages.slice(-11) ?? [];
      const turn = { user, text, ts };
      const conversation = {
        topic,
        title: current?.title ?? text.replace(/\s+/g, " ").slice(0, 90),
        updatedAt: DateTime.formatIso(yield* DateTime.now),
        messages: [...earlier, turn],
      };
      const others = history.filter((row) => row.topic !== topic).slice(0, 31);
      // Slack can retry after reconnect, even after the original message leaves the model context.
      const next = [conversation, ...others];
      const receipts = [`${channel}:${ts}`, ...seen.slice(0, 255)];
      yield* record.set({ conversations: next, seen: receipts });
      history = next;
      seen = receipts;
      const { modelSelection } = profile;
      const id = modelSelection.instanceId;
      const prompt = yield* encode({
        name: profile.name,
        instructions: profile.instructions,
        conversation: conversation.messages,
      });
      const reply = yield* slots
        .withPermits(1)(
          gate.execute(
            id,
            Effect.gen(function* () {
              const instance = yield* registry.getInstance(id);
              if (!instance?.enabled || !instance.slack?.reply)
                return yield* new SlackAppError({ reason: "provider" });
              return yield* instance.slack.reply({ modelSelection, prompt });
            }),
          ),
        )
        .pipe(Effect.timeout("2 minutes"), Effect.option);
      if (Option.isNone(reply) || !reply.value.trim()) return yield* publish({ issue: "model" });
      const answer = reply.value.trim().slice(0, 2800);
      const sent = yield* api.post(botToken, channel, thread, answer).pipe(Effect.result);
      if (sent._tag === "Failure")
        return yield* publish({ issue: sent.failure.reason === "limited" ? "limited" : "send" });
      history = [
        { ...conversation, messages: [...earlier, { ...turn, reply: answer }] },
        ...others,
      ];
      yield* record.set({ conversations: history, seen });
      yield* publish({ issue: undefined });
    });

    const processNext = Effect.gen(function* () {
      const message = yield* Queue.take(queue);
      yield* respond(message).pipe(
        Effect.catch(() => publish({ issue: "send" })),
        Effect.tap(() => publish({ conversations: SlackAppStore.recent(history) })),
        Effect.ensuring(Effect.sync(() => pending.delete(`${message.channel}:${message.ts}`))),
      );
    });
    yield* Effect.forkScoped(Effect.forever(processNext));

    let retry = 1000;
    const active = (topic: string) =>
      history.some((row) => row.topic === topic) || Array.from(pending.values()).includes(topic);
    const listen = Effect.gen(function* () {
      const socket = yield* api.socket(appToken);
      const read = yield* Socket.readerString(socket);
      const writer = yield* socket.writer;
      let ready = false;
      while (true) {
        for (const raw of yield* ready ? read : read.pipe(Effect.timeout("20 seconds"))) {
          const packet = envelope(raw);
          if (Option.isNone(packet)) continue;
          const frame = packet.value;
          if (frame.envelope_id)
            yield* writer.write(yield* encode({ envelope_id: frame.envelope_id }));
          if (frame.type === "disconnect") return "reconnect";
          if (frame.type === "hello") {
            if (frame.connection_info?.app_id !== profile.appId) return "uninstalled";
            ready = true;
            retry = 1000;
            yield* publish({ status: "online" });
          }
          if (!ready || frame.type !== "events_api" || !frame.envelope_id) continue;
          const data = payload(frame.payload);
          if (
            Option.isNone(data) ||
            data.value.team_id !== profile.workspace.teamId ||
            data.value.api_app_id !== profile.appId
          )
            continue;
          if (data.value.event.type === "app_uninstalled") return "uninstalled";
          const message = addressed(data.value.event, profile, userId, active);
          if (message) yield* enqueue(message);
        }
      }
    }).pipe(
      Effect.scoped,
      Effect.catch((error) =>
        Effect.succeed(isSlackError(error) && error.reason === "token" ? "uninstalled" : "retry"),
      ),
    );
    while (true) {
      const result = yield* listen;
      if (result === "uninstalled") return;
      if (result !== "reconnect") {
        yield* publish({ status: "offline" });
        yield* Effect.sleep(retry);
        retry = Math.min(60_000, retry * 2);
      }
      yield* publish({ status: "connecting" });
    }
  }, Effect.scoped);
  return { run };
});
