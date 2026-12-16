import { BotError, SlackChannel, slackTargets, type SlackSource } from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

type Connection = Effect.Success<NonNullable<ProviderInstance["slack"]>["connect"]>;
const decodeList = Schema.decodeUnknownEffect(Schema.Struct({ result: Schema.String }));
const decodeChannel = Schema.decodeUnknownEffect(
  Schema.Struct({ owner_id: Schema.String, messages: Schema.String }),
);
const valid = Schema.is(SlackChannel);
const unavailable = () => new BotError({ reason: "slack" });

export const list = Effect.fn("SlackChannels.list")(function* (connection: Connection) {
  const channels = new Map<string, SlackChannel>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const { result } = yield* decodeList(
      yield* connection.read("list_user_channels", {
        types: "public_channel,private_channel",
        exclude_archived: true,
        format: "full",
        limit: 200,
        ...(cursor ? { cursor } : {}),
      }),
    ).pipe(Effect.mapError(BotError.wrap("slack")));
    if (/^You are not a member of any channels\b|^No channels found\b/i.test(result)) break;
    // The connector returns Markdown. Only accept the fixed channel header, never the topic or purpose.
    const entries = result.matchAll(
      /^### #(\S+)\r?\n- \*\*ID:\*\* (\S+)\r?\n- \*\*Type:\*\* (Public|Private) Channel\r?$/gm,
    );
    const expected = /^## My Channels \(showing (\d+)/m.exec(result)?.[1];
    let count = 0;
    for (const [, name, id, kind] of entries) {
      count++;
      const channel = { id, name, isPrivate: kind === "Private" };
      if (valid(channel)) channels.set(channel.id, channel);
    }
    if (expected === undefined || count !== Number(expected)) return yield* unavailable();
    cursor = /^Pagination: .*cursor: "([a-zA-Z0-9+/=_-]{1,2048})"\s*$/im.exec(result)?.[1];
    if (cursor) {
      if (cursors.has(cursor)) return yield* unavailable();
      cursors.add(cursor);
    } else if (/^## My Channels .*more results available/im.test(result))
      return yield* unavailable();
  } while (cursor);
  return { channels: [...channels.values()].sort((a, b) => a.name.localeCompare(b.name)) };
});

export const verify = Effect.fn("SlackChannels.verify")(function* (
  connection: Connection,
  source: SlackSource,
  topic?: string,
) {
  const identity = connection.identity;
  if (source.target === "mentions" || source.target === "direct") return { identity };
  const targets = slackTargets(source);
  const selected = topic?.split(":")[0];
  if (selected && !targets.includes(selected)) return yield* new BotError({ reason: "scope" });
  const names = yield* Effect.forEach(
    selected ? [selected] : targets,
    Effect.fnUntraced(function* (id) {
      const now = Math.ceil(DateTime.toEpochMillis(yield* DateTime.now) / 1000);
      const channel = yield* decodeChannel(
        yield* connection.read("read_channel", {
          channel_id: id,
          oldest: String(now),
          limit: 1,
          response_format: "detailed",
        }),
      ).pipe(Effect.mapError(BotError.wrap("slack")));
      const header = /^(?:Channel: )?#(\S{1,120}) \(([CG][A-Z0-9]+)\)/.exec(channel.messages);
      if (channel.owner_id !== connection.user || header?.[2] !== id) return yield* unavailable();
      return [id, "#" + header[1]] as const;
    }),
    { concurrency: 2 },
  );
  return { identity, channelNames: Object.fromEntries(names) };
});
