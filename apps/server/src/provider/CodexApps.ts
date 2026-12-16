import { BotError, BotGmailAddress, type BotGmailOptions } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { withCodexAppServerClient } from "./CodexProvider.ts";

type Launch = Omit<Parameters<typeof withCodexAppServerClient>[0], "cwd">;
const server = "codex_apps";

// A separate ephemeral session never starts a model turn or enters a user's project.
export const connect = Effect.fn("CodexApps.connect")(function* (
  launch: Launch,
  reason: "gmail" | "slack",
) {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-codex-apps-" });
  const { client } = yield* withCodexAppServerClient({ ...launch, cwd });
  const { config } = yield* client.request("config/read", { cwd, includeLayers: false });
  const servers = Object.keys(config.mcp_servers ?? {});
  if (servers.some((name) => name.includes("."))) return yield* new BotError({ reason });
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
  return { tools, client, thread, server };
});

const validAddress = Schema.is(BotGmailAddress);

export const gmailAccounts = Effect.fn("CodexApps.gmailAccounts")(
  function* (launch: Launch) {
    const { tools } = yield* connect(launch, "gmail");
    const tool = tools.find((entry) => entry.name === "gmail.get_profile");
    if (
      !Predicate.isObject(tool?.annotations) ||
      tool.annotations.readOnlyHint !== true ||
      !Predicate.isObject(tool._meta) ||
      !Array.isArray(tool._meta.link_accounts)
    )
      return [];
    const accounts = new Map<string, BotGmailOptions["accounts"][number]>();
    const ambiguous = new Set<string>();
    for (const item of tool._meta.link_accounts) {
      if (
        !Predicate.isObject(item) ||
        typeof item.link_id !== "string" ||
        !item.link_id ||
        !validAddress(item.profile_email)
      )
        continue;
      const email = item.profile_email;
      const key = email.toLowerCase();
      if (accounts.has(key)) ambiguous.add(key);
      const label = typeof item.link_name === "string" ? item.link_name.slice(0, 96).trim() : "";
      accounts.set(key, { email, ...(label && label !== email ? { label } : {}) });
    }
    for (const key of ambiguous) accounts.delete(key);
    return [...accounts.values()];
  },
  Effect.scoped,
  Effect.timeout("20 seconds"),
  Effect.mapError(BotError.wrap("gmail")),
);
