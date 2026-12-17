import { useAtomValue } from "@effect/atom-react";
import {
  canonicalJsonDigest,
  isBotThread,
  isListedThreadLineage,
  EnvironmentId,
  ProjectId,
  type BotProjectExcerpts,
  type BotWatchStatus,
  type BotThreadExcerpt,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useRef } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { orchestrationEnvironment } from "~/state/orchestration";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

const ApprovedProjects = Schema.NonEmptyArray(
  Schema.Struct({ environmentId: EnvironmentId, projectId: ProjectId }),
).check(Schema.isMaxLength(4));
const Grant = Schema.NullOr(Schema.Struct({ watchId: Schema.String, projects: ApprovedProjects }));

// Other connected servers may publish watches. None can choose which conversations leave this client.
export function useProjectGrant(host: EnvironmentId, botId: string, boardId?: string) {
  return useLocalStorage(
    `t3:bot-projects:${encodeURIComponent(host)}:${encodeURIComponent(botId)}${boardId ? `:${boardId}` : ""}`,
    null,
    Grant,
  );
}

export function ProjectFeed({ host, watch }: { host: EnvironmentId; watch: BotWatchStatus }) {
  const [specific] = useProjectGrant(host, watch.botId, watch.boardId);
  const [legacy] = useProjectGrant(host, watch.botId);
  const grant = specific?.watchId === watch.watchId ? specific : legacy;
  const allowed = useAtomValue(serverEnvironment.changeBotWatch.permissionAtom(host));
  if (!allowed || grant?.watchId !== watch.watchId || watch.status === "paused" || !watch.feed)
    return null;
  return <SyncProjects key={watch.watchId} host={host} watch={watch} approved={grant.projects} />;
}

function SyncProjects({
  host,
  watch,
  approved,
}: {
  host: EnvironmentId;
  watch: BotWatchStatus;
  approved: typeof ApprovedProjects.Type;
}) {
  const shells = useQuietThreadShells();
  const { environments } = useEnvironments();
  const projects = useProjects();
  const read = useAtomCommand(orchestrationEnvironment.botThreadExcerpt, { reportFailure: false });
  const change = useAtomCommand(serverEnvironment.changeBotWatch, { reportFailure: false });
  const cache = useRef(new Map<string, BotThreadExcerpt | null>());
  const connected = approved.every(
    (p) =>
      environments.some(
        (e) => e.environmentId === p.environmentId && e.connection.phase === "connected",
      ) &&
      projects.some(
        (project) =>
          project.environmentId === p.environmentId &&
          project.id === p.projectId &&
          !project.archivedAt,
      ),
  );
  const selected = approved.map(({ environmentId, projectId }) => ({
    environmentId,
    projectId,
    threads: shells
      .filter(
        (t) =>
          t.environmentId === environmentId &&
          t.projectId === projectId &&
          !t.deletedAt &&
          !t.archivedAt &&
          !isBotThread(t.id) &&
          isListedThreadLineage(t.lineage),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 6)
      .map((t) => ({
        threadId: t.id,
        key: canonicalJsonDigest([
          environmentId,
          projectId,
          t.id,
          t.updatedAt,
          t.latestRun?.runId,
          t.latestRun?.completedAt,
          t.latestUserMessageAt,
          t.issues?.map((i) => i.url),
        ]),
      })),
  }));
  const revision = canonicalJsonDigest(selected);
  const send = useEffectEvent(async (signal: AbortSignal, expected: string) => {
    if (expected !== revision) return;
    const next = new Map<string, BotThreadExcerpt | null>();
    const sources: BotProjectExcerpts[number][] = [];
    for (const { environmentId, projectId, threads } of selected) {
      const items: BotThreadExcerpt[] = [];
      for (const { threadId, key } of threads) {
        if (signal.aborted) return;
        let excerpt = cache.current.get(key);
        if (excerpt === undefined) {
          const result = await read({ environmentId, input: { threadId, projectId } }, { signal });
          if (result._tag === "Failure") return;
          excerpt = result.value;
        }
        next.set(key, excerpt);
        if (excerpt) items.push(excerpt);
      }
      sources.push({ environmentId, projectId, threads: items });
    }
    const [first, ...rest] = sources;
    if (signal.aborted || !first) return;
    cache.current = next;
    const digest = canonicalJsonDigest(sources);
    await change(
      {
        environmentId: host,
        input: {
          type: "threads",
          botId: watch.botId,
          watchId: watch.watchId,
          digest,
          ...(watch.feed?.digest === digest ? {} : { sources: [first, ...rest] }),
        },
      },
      { signal },
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renew the host's in-memory snapshot only while this approving client stays connected
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    let timer: number;
    const renew = async () => {
      await send(controller.signal, revision);
      if (!controller.signal.aborted) timer = window.setTimeout(() => void renew(), 180_000);
    };
    timer = window.setTimeout(() => void renew(), 400);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [connected, revision]);
  return null;
}
