import { BotError, canonicalJsonDigest } from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Predicate from "effect/Predicate";
import * as RcRef from "effect/RcRef";
import * as Schema from "effect/Schema";
import { withCodexAppServerClient } from "./CodexProvider.ts";

type Slack = NonNullable<ProviderInstance["slack"]>;
type Connection = Effect.Success<Slack["connect"]>;
const server = "codex_apps";
const decodeText = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const decodeUser = Schema.decodeUnknownEffect(Schema.Struct({ result: Schema.String }));
const unavailable = () => new BotError({ reason: "slack" });

// A separate ephemeral session never starts a model turn or enters a user's project.
const acquire = Effect.fn("CodexSlack.acquire")(
  function* (launch: Omit<Parameters<typeof withCodexAppServerClient>[0], "cwd">) {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-slack-" });
    const { client } = yield* withCodexAppServerClient({ ...launch, cwd });
    const { config } = yield* client.request("config/read", { cwd, includeLayers: false });
    const servers = Object.keys(config.mcp_servers ?? {});
    if (servers.some((name) => name.includes("."))) return yield* unavailable();
    const { thread } = yield* client.request("thread/start", {
      ephemeral: true,
      cwd,
      sandbox: "read-only",
      approvalPolicy: "on-request",
      config: {
        ...Object.fromEntries(
          servers
            .filter((name) => name !== server)
            .map((name) => [`mcp_servers.${name}.enabled`, false]),
        ),
        "features.hooks": false,
        "features.codex_hooks": false,
        "features.memories": false,
        "analytics.enabled": false,
      },
    });
    const status = yield* client.request("mcpServerStatus/list", {
      threadId: thread.id,
      serverName: server,
      detail: "toolsAndAuthOnly",
    });
    const tools = Object.values(status.data.find((entry) => entry.name === server)?.tools ?? {});
    const link = (name: string) => {
      const tool = tools.find((t) => t.name === name);
      return tool &&
        Predicate.isObject(tool.annotations) &&
        tool.annotations.readOnlyHint === true &&
        Predicate.isObject(tool._meta) &&
        typeof tool._meta.link_id === "string"
        ? tool._meta.link_id
        : undefined;
    };
    const account = link("slack.slack_read_user_profile");
    if (!account) return yield* unavailable();
    const read = Effect.fn("CodexSlack.read")(
      function* (
        name: Parameters<Connection["read"]>[0] | "read_user_profile",
        args: Parameters<Connection["read"]>[1],
      ) {
        const tool = `slack.slack_${name}`;
        if (link(tool) !== account) return yield* unavailable();
        const result = yield* client.request("mcpServer/tool/call", {
          threadId: thread.id,
          server,
          tool,
          arguments: args,
        });
        if (result.isError) return yield* unavailable();
        if (result.structuredContent != null) return result.structuredContent;
        const block = result.content[0];
        if (!Predicate.isObject(block) || typeof block.text !== "string")
          return yield* unavailable();
        return yield* decodeText(block.text);
      },
      Effect.timeout("20 seconds"),
      Effect.mapError(BotError.wrap("slack")),
    );
    const profile = yield* decodeUser(
      yield* read("read_user_profile", { response_format: "detailed" }),
    );
    const user = /^User ID: ([UW][A-Z0-9]{7,31})\s*$/m.exec(profile.result)?.[1];
    if (!user) return yield* unavailable();
    return { identity: canonicalJsonDigest({ account, user }), user, read } satisfies Connection;
  },
  Effect.timeout("30 seconds"),
  Effect.mapError(BotError.wrap("slack")),
);

export const make = Effect.fn("CodexSlack.make")(function* (launch: Parameters<typeof acquire>[0]) {
  const ref = yield* RcRef.make({ acquire: acquire(launch), idleTimeToLive: "2 minutes" });
  const invalidate = RcRef.invalidate(ref);
  const connect: Slack["connect"] = RcRef.get(ref).pipe(
    Effect.map(({ identity, user, read }) => ({
      identity,
      user,
      read: (name, args) => read(name, args).pipe(Effect.onError(() => invalidate)),
    })),
  );
  return { connect, invalidate };
});
