import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CodexSettings, ProviderInstanceId } from "@t3tools/contracts";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import * as MailChecks from "../../apps/server/src/bots/MailChecks.ts";
import * as ServerConfig from "../../apps/server/src/config.ts";
import { makeCodexTextGeneration } from "../../apps/server/src/textGeneration/CodexTextGeneration.ts";
import { address, cases } from "./cases.ts";

const now = 1797300000000;
const id = "012345ab";
const box = {
  address,
  identity: address,
  through: now,
  seen: [id],
  queue: [{ id, thread: id, at: now, queuedAt: now, priority: true }],
};
const settings = Schema.decodeEffect(CodexSettings);
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decode = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        model: Schema.String,
        passed: Schema.Boolean,
      }),
    ),
  ),
);

export function decision(proposals: number | undefined, outcome?: "alert" | "follow-up") {
  if (proposals === 0 && !outcome) return "skip";
  return proposals === 1 && outcome ? outcome : "invalid";
}

const command = Command.make(
  "mail-review",
  {
    out: Flag.String("out"),
    model: Flag.String("model"),
    samples: Flag.Int("samples").pipe(Flag.withDefault(3)),
    only: Flag.String("case").pipe(Flag.withDefault("")),
    baseline: Flag.String("baseline").pipe(Flag.withDefault("")),
  },
  Effect.fn("MailReview.run")(function* ({ out, model, samples, only, baseline }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const selected = cases.filter((c) => !only || only.split(",").includes(c.id));
    if (!selected.length || samples < 1) return yield* Effect.fail("Check --case and --samples.");
    const before = baseline ? yield* fs.readFileString(baseline).pipe(Effect.flatMap(decode)) : [];
    const service = yield* makeCodexTextGeneration(yield* settings({}));
    const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model };
    const rows = [];
    const summary = [];
    for (const c of selected) {
      const previous = before.filter((r) => r.id === c.id && r.model === model);
      if (baseline && !previous.length)
        return yield* Effect.fail(`Missing baseline for ${c.id} on ${model}.`);
      const headers = (["from", "to", "cc", "subject"] as const).map((name) => ({
        name,
        value: c[name],
      }));
      for (let sample = 1; sample <= samples; sample++) {
        let tokens = 0;
        let proposals: number | undefined;
        const result = yield* MailChecks.review(
          {
            invalidate: Effect.void,
            mailbox: () => ({
              identity: address,
              profileName: c.profileName,
              search: () => Effect.die("Unexpected search"),
              latestInThread: () => Effect.die("Unexpected recheck"),
              metadata: () =>
                Effect.succeed({
                  id,
                  label_ids: ["INBOX"],
                  snippet: c.snippet,
                  payload: { headers },
                }),
            }),
          },
          {
            available: service.canReviewPrivately,
            assess: (input) =>
              service.assessBot(input).pipe(
                Effect.map((alerts) => {
                  proposals = alerts.length;
                  return alerts;
                }),
              ),
          },
          { id: "office", name: "Office", gmail: address },
          {
            watchId: "inbox",
            botId: "office",
            scope: "test",
            paused: false,
            since: now,
            checked: now,
            config: { kind: "gmail", accounts: [address], limit: 12, locale: "ja", modelSelection },
            mail: [box],
            alerts: [],
            reviews: [],
          },
          box,
          now,
          false,
          new Map(),
          new Set(),
          () => Effect.void,
          (n) => {
            tokens += n;
          },
        );
        if (result.error) return yield* result.error;
        const waiting = result.mail[0]?.queue.some((item) => item.recheck);
        const actual = decision(
          proposals,
          result.updates.length ? "alert" : waiting ? "follow-up" : undefined,
        );
        const passed = actual === c.expected;
        rows.push({
          id: c.id,
          model,
          sample,
          tokens,
          passed,
          actual,
          expected: c.expected,
          finding: result.updates[0]?.action,
        });
        yield* Console.log(`${c.id} ${sample} ${actual} (${passed ? "pass" : "fail"})`);
      }
      const passed = rows.filter((r) => r.id === c.id && r.passed).length;
      summary.push({
        id: c.id,
        passed,
        samples,
        ok: passed * 2 > samples,
        ...(baseline && {
          before: previous.filter((r) => r.passed).length,
          previousSamples: previous.length,
        }),
      });
    }
    yield* fs.makeDirectory(out, { recursive: true });
    yield* fs.writeFileString(path.join(out, "results.json"), yield* encode(rows));
    yield* fs.writeFileString(
      path.join(out, "summary.json"),
      yield* encode({ model, tokens: rows.reduce((total, r) => total + r.tokens, 0), summary }),
    );
  }),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(
      ServerConfig.layerTest(".", { prefix: "t3-mail-eval-" }).pipe(
        Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
    NodeRuntime.runMain,
  );
}
