import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId, type SlackAppStatus, SlackAppCommand } from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Socket from "effect/socket/Socket";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as BotStore from "./BotStore.ts";
import * as SlackAppApi from "./SlackAppApi.ts";
import * as SlackApps from "./SlackApps.ts";

const teamId = "T00000001";
const channel = "C00000001";
const root = "1797300000.000001";
const next = "1797300005.000002";
const bot = { id: "orders", name: "Orders", memory: "Private note", gmail: "internal@example.com" };
const other = { id: "shipping", name: "Shipping" };
const instanceId = ProviderInstanceId.make("codex");
const create = {
  type: "create",
  botId: bot.id,
  name: bot.name,
  teamId,
  threadReplies: true,
  instructions: "Answer about orders.",
  modelSelection: { instanceId, model: "test-model" },
} as const;
const connect = Schema.decodeSync(SlackAppCommand)({
  type: "connectWorkspace",
  token: "xoxp-manager",
});
const parse = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const layer = Layer.mergeAll(
  BotStore.layer,
  ServerSecretStore.layer,
  ProviderInstallationGate.layer,
  ProviderInstanceRegistry.layerEmpty,
).pipe(
  Layer.provideMerge(
    ServerConfig.layerTest(".", { prefix: "t3-team-test-" }).pipe(
      Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);

const fixture = Effect.fn("test.slackApps")(function* (approval = false) {
  const bots = yield* BotStore.BotRegistry;
  yield* bots.save({ profiles: [bot, other], threads: [] });
  const prompts: string[] = [];
  const instances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const instance: Partial<ProviderInstance> = {
    instanceId,
    enabled: true,
    slack: {
      canReply: Effect.succeed(true),
      connect: Effect.die("personal Slack connector"),
      assess: () => Effect.die("personal watch"),
      reply: ({ prompt }) => {
        prompts.push(prompt);
        return Effect.succeed("Reply <!channel>");
      },
    },
  };
  const sockets = yield* Queue.unbounded<{
    appId: string;
    emit: (packet: unknown) => void;
    closed: () => boolean;
  }>();
  const acks = yield* Queue.unbounded<string>();
  const posts = yield* Queue.unbounded<{ appId: string; body: Record<string, unknown> }>();
  const manifests: Record<string, unknown>[] = [];
  const installs: Record<string, unknown>[] = [];
  const transport = Layer.succeed(Socket.WebSocketConstructor, (url) => {
    const appId = url.split("/").at(-1)!;
    let closed = false;
    return {
      readyState: 1,
      close: () => {
        closed = true;
      },
      send: (data) => {
        Queue.offerUnsafe(acks, String(data));
      },
      addEventListener(type, listener) {
        if (type === "message") {
          const emit = (packet: unknown) => listener({ type, data: encode(packet) });
          Queue.offerUnsafe(sockets, { appId, emit, closed: () => closed });
        }
      },
      removeEventListener: () => {},
    };
  });
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      assert.equal(request.method, "POST");
      assert.match(request.url, /^https:\/\/slack\.com\/api\//);
      const auth = request.headers.authorization ?? "";
      const body = parse(
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "{}",
      );
      const response = (data: unknown) =>
        HttpClientResponse.fromWeb(
          request,
          Response.json(data, {
            headers: { "x-oauth-scopes": "app_configurations:write,managed_apps:install" },
          }),
        );
      switch (request.url.split("/").at(-1)) {
        case "auth.test":
          if (auth === "Bearer xoxp-manager")
            return response({ ok: true, team_id: teamId, team: "Example" });
          assert.match(auth, /^Bearer xoxb-A/);
          return response({
            ok: true,
            team_id: teamId,
            user_id: "U" + auth.slice(-4),
            bot_id: "B" + auth.slice(-4),
          });
        case "apps.manifest.create": {
          assert.equal(auth, "Bearer xoxp-manager");
          assert.isTrue(body.generate_app_token);
          manifests.push(parse(body.manifest));
          const id = "A000" + manifests.length;
          return response({ ok: true, app_id: id, app_token: "xapp-" + id });
        }
        case "apps.managedInstall": {
          assert.equal(auth, "Bearer xoxp-manager");
          installs.push(body);
          if (approval && installs.length <= 2)
            return response({
              ok: false,
              error: body.request_approval
                ? "app_approval_request_pending"
                : "app_approval_request_eligible",
            });
          return response({
            ok: true,
            app_id: body.app_id,
            team_id: teamId,
            api_access_tokens: { bot_access_token: "xoxb-" + String(body.app_id) },
          });
        }
        case "apps.connections.open":
          assert.match(auth, /^Bearer xapp-A/);
          return response({ ok: true, url: "wss://example.slack.com/" + auth.slice(-5) });
        case "chat.postMessage":
          assert.match(auth, /^Bearer xoxb-A/);
          Queue.offerUnsafe(posts, { appId: auth.slice(-5), body });
          return response({ ok: true });
        default:
          throw new Error("unexpected Slack API");
      }
    }),
  );
  const services = Layer.merge(
    SlackAppApi.layer.pipe(
      Layer.provide(Layer.merge(transport, Layer.succeed(HttpClient.HttpClient, http))),
    ),
    Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
      ...instances,
      getInstance: () => Effect.succeed(instance as ProviderInstance),
    }),
  );
  const make = SlackApps.make().pipe(Effect.provide(services));
  let apps = yield* make;
  const restart = Effect.gen(function* () {
    yield* apps.configure({ ...bot, archived: true });
    apps = yield* make;
    yield* apps.start;
    return apps;
  });
  const state = (botId: string, phase?: NonNullable<SlackAppStatus["app"]>["status"]) =>
    apps.status({ botId }).pipe(
      Stream.filter((value) => !phase || value.app?.status === phase),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  const online = Effect.fn("test.online")(function* (botId: string) {
    const socket = yield* Queue.take(sockets);
    socket.emit({ type: "hello", connection_info: { app_id: socket.appId } });
    assert.equal((yield* state(botId, "online")).app?.appId, socket.appId);
    const send = Effect.fn("test.send")(function* (
      event: unknown,
      app = socket.appId,
      team = teamId,
    ) {
      socket.emit({
        type: "events_api",
        envelope_id: "e",
        payload: { team_id: team, api_app_id: app, event },
      });
      assert.equal(yield* Queue.take(acks), encode({ envelope_id: "e" }));
    });
    return { ...socket, send };
  });
  yield* apps.start;
  yield* apps.change(connect);
  return { apps, state, online, posts, manifests, installs, prompts, bots, restart };
});

describe("Slack apps", () => {
  it.effect(
    "keeps identities, Slack threads, retries and private context separate even for equal timestamps",
    () =>
      Effect.gen(function* () {
        const { apps, state, online, posts, prompts, manifests, installs, bots } = yield* fixture();
        yield* apps.change(create);
        const orders = yield* online(bot.id);
        yield* apps.change({
          ...create,
          botId: other.id,
          name: other.name,
          threadReplies: false,
          instructions: "Shipping only.",
        });
        const shipping = yield* online(other.id);
        assert.notEqual(orders.appId, shipping.appId);
        assert.deepEqual(
          installs.map((i) => i.bot_scopes),
          [
            ["app_mentions:read", "chat:write", "channels:history", "groups:history"],
            ["app_mentions:read", "chat:write"],
          ],
        );
        assert.notInclude(encode(manifests[1]), "message.channels");
        assert.notInclude(encode(manifests), "Private note");
        assert.notInclude(encode(yield* bots.read()), "xox");
        const mention = {
          type: "app_mention",
          channel,
          user: "U111",
          ts: root,
          text: "<@U0001> First question",
        };
        const reply = {
          type: "message",
          channel,
          user: "U222",
          ts: next,
          thread_ts: root,
          text: "Next question",
        };
        yield* orders.send(mention, shipping.appId);
        yield* orders.send(mention, orders.appId, "T00000002");
        yield* orders.send({ ...mention, bot_id: "B0001" });
        yield* orders.send({ ...mention, channel: "D00000001" });
        yield* orders.send(reply);
        yield* orders.send({ ...mention, type: "message" });
        yield* orders.send(mention);
        yield* orders.send(mention);
        yield* orders.send({ ...reply, channel: "C99999999" });
        yield* orders.send({ ...reply, text: "<@U0002> For the other app" });
        yield* orders.send(reply);
        for (let i = 0; i < 2; i++) {
          const post = yield* Queue.take(posts);
          assert.equal(post.appId, orders.appId);
          assert.equal(post.body.thread_ts, root);
          assert.equal(post.body.channel, channel);
          assert.equal(post.body.text, "Reply &lt;!channel&gt;");
        }
        yield* shipping.send({ ...mention, text: "<@U0002> Shipping date?" });
        yield* shipping.send(reply);
        assert.equal((yield* Queue.take(posts)).appId, shipping.appId);
        assert.equal(prompts.length, 3);
        assert.include(prompts[1]!, "First question");
        assert.include(prompts[1]!, "U222");
        assert.include(prompts[1]!, "Reply");
        assert.notInclude(prompts[2]!, "First question");
        assert.notInclude(prompts[2]!, "orders");
        assert.notInclude(encode(prompts), "Private note");
        assert.notInclude(encode(prompts), "internal@example.com");
        const visible = yield* state(bot.id);
        assert.notMatch(encode(visible), /xox|xapp|Shipping/);
        const topic = visible.app!.conversations[0]!.topic;
        assert.equal(
          (yield* apps.conversation(other.id, topic).pipe(Effect.flip)).reason,
          "changed",
        );
        yield* apps.change({ type: "pause", botId: bot.id, appId: orders.appId, paused: true });
        assert.isTrue(orders.closed());
        assert.isFalse(shipping.closed());
        yield* apps.change({ type: "pause", botId: bot.id, appId: orders.appId, paused: false });
        const resumed = yield* online(bot.id);
        yield* resumed.send(mention);
        yield* resumed.send(reply);
        yield* resumed.send({ ...mention, ts: "1797300010.000003", text: "<@U0001> Another root" });
        yield* Queue.take(posts);
        assert.equal(prompts.length, 4);
        assert.notInclude(prompts[3]!, "First question");
        yield* resumed.send({ type: "app_uninstalled" });
        yield* state(bot.id, "uninstalled");
        assert.isTrue(resumed.closed());
        assert.equal((yield* state(other.id)).app?.status, "online");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "keeps Slack receipts through socket rotation and server restart beyond the model context",
    () =>
      Effect.gen(function* () {
        const { apps, restart, online, posts, prompts, state } = yield* fixture();
        yield* apps.change(create);
        const first = yield* online(bot.id);
        const event = {
          type: "app_mention",
          channel,
          user: "U111",
          ts: root,
          text: "<@U0001> Opening question",
        };
        yield* first.send(event);
        yield* Queue.take(posts);
        first.emit({ type: "disconnect", reason: "refresh_requested" });
        const rotated = yield* online(bot.id);
        assert.isTrue(first.closed());
        yield* rotated.send(event);
        for (let i = 0; i < 12; i++) {
          yield* rotated.send({
            type: "message",
            thread_ts: root,
            user: "U222",
            channel,
            ts: `1797300010.0000${10 + i}`,
            text: `Follow-up ${i}`,
          });
          yield* Queue.take(posts);
        }
        assert.lengthOf(prompts, 13);
        assert.notInclude(prompts.at(-1)!, "Opening question");
        yield* apps.change({ type: "forgetWorkspace", teamId });
        const restored = yield* restart;
        const final = yield* online(bot.id);
        assert.deepEqual((yield* state(bot.id)).workspaces, []);
        assert.equal(final.appId, first.appId);
        assert.isTrue(rotated.closed());
        yield* final.send(event);
        yield* final.send({
          type: "message",
          thread_ts: root,
          user: "U333",
          channel,
          ts: "1797300020.000005",
          text: "Last follow-up",
        });
        assert.equal((yield* Queue.take(posts)).body.thread_ts, root);
        assert.lengthOf(prompts, 14);
        assert.include(prompts.at(-1)!, "Follow-up 11");
        assert.include(prompts.at(-1)!, "Last follow-up");
        yield* restored.change({ type: "disconnect", botId: bot.id, appId: first.appId });
        assert.isTrue(final.closed());
      }).pipe(Effect.provide(layer)),
  );

  it.effect("retains the created app across approval and only submits approval explicitly", () =>
    Effect.gen(function* () {
      const { apps, state, online, installs, manifests } = yield* fixture(true);
      const ref = { botId: bot.id, appId: "A0001" };
      yield* apps.change(create);
      assert.equal((yield* state(bot.id)).app?.status, "approval");
      assert.isUndefined(installs[0]!.request_approval);
      assert.equal((yield* apps.change(create).pipe(Effect.flip)).reason, "changed");
      yield* apps.change({ type: "install", ...ref, requestApproval: true });
      assert.equal((yield* state(bot.id)).app?.status, "pending");
      yield* apps.change({ type: "install", ...ref, requestApproval: false });
      const socket = yield* online(bot.id);
      assert.deepEqual(
        installs.map((i) => i.app_id),
        ["A0001", "A0001", "A0001"],
      );
      assert.lengthOf(manifests, 1);
      yield* apps.change({ type: "forgetWorkspace", teamId });
      assert.deepEqual((yield* state(bot.id)).workspaces, []);
      assert.isFalse(socket.closed());
      yield* apps.configure({ ...bot, archived: true });
      assert.isTrue(socket.closed());
      yield* apps.configure(bot);
      const restored = yield* online(bot.id);
      assert.equal(
        (yield* apps.change({ type: "disconnect", ...ref, appId: "A0002" }).pipe(Effect.flip))
          .reason,
        "changed",
      );
      yield* apps.change({ type: "disconnect", ...ref });
      assert.isTrue(restored.closed());
      assert.isUndefined((yield* state(bot.id)).app);
      assert.equal(
        (yield* apps
          .change({ type: "connectWorkspace", token: Redacted.make("invalid") })
          .pipe(Effect.flip)).reason,
        "token",
      );
    }).pipe(Effect.provide(layer)),
  );
});
