import {
  canonicalJsonDigest,
  BotError,
  BotGmailAddress,
  type BotGmailOptions,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as RcRef from "effect/RcRef";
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

type AppTools = Effect.Success<ReturnType<typeof connect>>["tools"];

function connections(tools: AppTools, name: string) {
  const tool = tools.find((entry) => entry.name === name);
  const accounts = new Map<string, BotGmailOptions["accounts"][number] & { link: string }>();
  if (
    !Predicate.isObject(tool?.annotations) ||
    tool.annotations.readOnlyHint !== true ||
    !Predicate.isObject(tool._meta) ||
    !Array.isArray(tool._meta.link_accounts)
  )
    return accounts;
  const ambiguous = new Set<string>();
  const owners = new Map<string, string>();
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
    const previous = owners.get(item.link_id);
    if (previous || accounts.has(key)) ambiguous.add(key);
    if (previous) ambiguous.add(previous);
    owners.set(item.link_id, key);
    const label = typeof item.link_name === "string" ? item.link_name.slice(0, 96).trim() : "";
    accounts.set(key, {
      email,
      link: item.link_id,
      ...(label && label !== email ? { label } : {}),
    });
  }
  for (const key of ambiguous) accounts.delete(key);
  return accounts;
}

export const gmailAccounts = Effect.fn("CodexApps.gmailAccounts")(
  function* (launch: Launch) {
    const { tools } = yield* connect(launch, "gmail");
    return [...connections(tools, "gmail.get_profile").values()].map(
      ({ link: _link, ...account }) => account,
    );
  },
  Effect.scoped,
  Effect.timeout("20 seconds"),
  Effect.mapError(BotError.wrap("gmail")),
);

const decodeText = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const gmailSearch = "gmail.search_emails";
const gmailRead = "gmail.read_email";
const gmailThread = "gmail.read_email_thread";
const acquireMail = Effect.fn("CodexApps.acquireMail")(
  function* (launch: Launch) {
    const { tools, client, thread } = yield* connect(launch, "gmail");
    const profiles = connections(tools, "gmail.get_profile");
    const search = connections(tools, gmailSearch);
    const read = connections(tools, gmailRead);
    const threads = connections(tools, gmailThread);
    const call = Effect.fn("CodexApps.readMail")(
      function* (
        tool: typeof gmailSearch | typeof gmailRead | typeof gmailThread,
        link: string,
        args: Record<string, Schema.Json>,
      ) {
        const result = yield* client.request("mcpServer/tool/call", {
          server,
          threadId: thread.id,
          tool,
          arguments: { ...args, link_id: link },
        });
        if (result.isError) return yield* new BotError({ reason: "gmail" });
        if (result.structuredContent != null) return result.structuredContent;
        const block = result.content[0];
        if (!Predicate.isObject(block) || typeof block.text !== "string")
          return yield* new BotError({ reason: "gmail" });
        return yield* decodeText(block.text);
      },
      Effect.timeout("20 seconds"),
      Effect.mapError(BotError.wrap("gmail")),
    );
    return { profiles, search, read, threads, call };
  },
  Effect.timeout("30 seconds"),
  Effect.mapError(BotError.wrap("gmail")),
);

export const makeMail = Effect.fn("CodexApps.makeMail")(function* (launch: Launch) {
  const ref = yield* RcRef.make({ acquire: acquireMail(launch), idleTimeToLive: "3 minutes" });
  const invalidate = RcRef.invalidate(ref);
  const watch: NonNullable<ProviderInstance["gmailWatch"]> = RcRef.get(ref).pipe(
    Effect.map(({ profiles, search, read, threads, call }) => ({
      invalidate,
      mailbox: (address) => {
        const key = address.toLowerCase();
        const link = profiles.get(key)?.link;
        if (!link || search.get(key)?.link !== link || read.get(key)?.link !== link)
          return undefined;
        return {
          identity: canonicalJsonDigest({ address: key, link }),
          search: (query, page) =>
            call(gmailSearch, link, {
              query,
              max_results: 25,
              ...(page ? { next_page_token: page } : {}),
            }).pipe(Effect.onError(() => invalidate)),
          ...(threads.get(key)?.link === link
            ? {
                latestInThread: (threadId: string) =>
                  call(gmailThread, link, { thread_id: threadId, max_messages: 1 }).pipe(
                    Effect.onError(() => invalidate),
                  ),
              }
            : {}),
          metadata: (messageId) =>
            call(gmailRead, link, {
              message_id: messageId,
              format: "metadata",
              metadata_headers: ["From", "Subject", "Date"],
            }).pipe(Effect.onError(() => invalidate)),
        };
      },
    })),
  );
  return { watch, invalidate };
});
