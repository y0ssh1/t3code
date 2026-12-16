import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { BotError, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as BotStore from "./BotStore.ts";

const encodeError = Schema.encodeEffect(Schema.fromJsonString(BotError));
const mail = {
  id: "mail",
  name: "Orders",
  gmail: "orders@example.com",
  gmailLinkId: "link_orders",
  memory: "Use the order date.",
};
const other = {
  id: "other",
  name: "Shipping",
  gmail: "shipping@example.com",
  gmailLinkId: "link_shipping",
  memory: "Use the dispatch date.",
};
const thread = {
  botId: mail.id,
  revision: BotStore.scopeRevision(mail),
  projectId: ProjectId.make("project"),
  threadId: ThreadId.make("personal-bot-test"),
};

describe("Bot scope", () => {
  it.effect(
    "loads just this bot's current notes across turns and rejects changes to the source or project",
    () =>
      Effect.gen(function* () {
        const store = yield* BotStore.makeWriter();
        const start = () => store.binding(thread.threadId, thread.projectId);
        yield* store.save({ profiles: [other, mail], threads: [thread] });
        const first = BotStore.botContext(yield* start());
        for (const expected of [mail.memory, mail.gmail, mail.gmailLinkId])
          assert.include(first, expected);
        for (const excluded of [other.memory, other.gmail, other.gmailLinkId])
          assert.notInclude(first, excluded);
        const edited = { ...mail, memory: "Only report unpaid orders." };
        yield* store.save({ profiles: [edited, other], threads: [thread] });
        const second = BotStore.botContext(yield* start());
        assert.include(second, edited.memory);
        assert.notInclude(second, mail.memory);
        assert.equal(
          (yield* store.binding(thread.threadId, ProjectId.make("another")).pipe(Effect.flip))
            .reason,
          "scope",
        );
        for (const replacement of [
          { ...mail, gmail: other.gmail },
          { ...mail, gmailLinkId: other.gmailLinkId },
        ]) {
          yield* store.save({ profiles: [replacement], threads: [thread] });
          assert.equal((yield* start().pipe(Effect.flip)).reason, "scope");
        }
        yield* store.save({ profiles: [mail, mail], threads: [thread] });
        assert.equal((yield* start().pipe(Effect.flip)).reason, "configuration");
        const fs = yield* FileSystem.FileSystem;
        yield* fs.writeFileString(store.filePath, mail.gmail + "invalid");
        const error = yield* start().pipe(Effect.flip);
        const wire = yield* encodeError(error);
        assert.notInclude(wire, mail.gmail);
        assert.equal(error.reason, "configuration");
      }).pipe(
        Effect.provide(
          ServerConfig.layerTest(".", { prefix: "t3-bot-scope-" }).pipe(
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      ),
  );
});
