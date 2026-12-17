import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";
import { getClientSettings } from "~/hooks/useSettings";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "~/threadNotifications";
import { ProjectFeed } from "./ProjectFeed";
import { toastManager } from "../ui/toast";

function useWatchSummary(environmentId: EnvironmentId, personal: boolean) {
  const allowed = useAtomValue(serverEnvironment.changeBot.permissionAtom(environmentId));
  const updates = useEnvironmentQuery(
    allowed && personal ? serverEnvironment.botWatches({ environmentId, input: {} }) : null,
  ).data;
  const slack = useEnvironmentQuery(
    allowed && !personal ? serverEnvironment.slackWatch({ environmentId, input: {} }) : null,
  ).data;
  return personal ? updates : slack;
}

function SlackDot({
  boards,
  environmentId,
  personal,
}: {
  environmentId: EnvironmentId;
  boards?: boolean;
  personal: boolean;
}) {
  const watches = useWatchSummary(environmentId, personal);
  if (
    !watches?.some(
      (watch) => watch.pending > 0 && Boolean("boardId" in watch && watch.boardId) === !!boards,
    )
  )
    return null;
  return (
    <span
      aria-hidden
      className="absolute right-1 top-1 size-2 rounded-full bg-primary ring-2 ring-sidebar"
    />
  );
}

function EnvironmentNotifications({
  environmentId,
  personal,
}: {
  environmentId: EnvironmentId;
  personal: boolean;
}) {
  const watches = useWatchSummary(environmentId, personal);
  const gt = useGT();
  const router = useRouter();
  const seen = useRef(new Map<string, string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notify only for alerts that arrived after this window subscribed
  useEffect(() => {
    if (!watches) return;
    for (const watch of watches) {
      const board = "boardId" in watch ? watch.boardId : undefined;
      const key = "watchId" in watch ? watch.watchId : watch.botId;
      const previous = seen.current.get(key);
      const latest = watch.latest ?? "";
      if (previous !== undefined && latest <= previous) continue;
      seen.current.set(key, latest);
      if (previous === undefined || !watch.pending || watch.status === "paused") continue;
      const looking = document.visibilityState === "visible" && document.hasFocus();
      const { pathname, search } = router.state.location;
      if (
        looking &&
        (board ? pathname === "/boards" && search.board === board : pathname === "/bots") &&
        search.machine === environmentId &&
        search.bot === watch.botId
      )
        continue;
      const mode = getClientSettings().notificationMode;
      const open = () => {
        if (board)
          void router.navigate({
            to: "/boards",
            search: { machine: environmentId, board, bot: watch.botId },
          });
        else
          void router.navigate({
            to: "/bots",
            search: { machine: environmentId, bot: watch.botId },
          });
      };
      const title = personal
        ? gt`A bot found something to review`
        : gt`A Slack request needs your attention`;
      if (hasNotificationSound(mode)) {
        void playNotificationSound("input", () =>
          hasNotificationSound(getClientSettings().notificationMode),
        );
      }
      if (looking) {
        const toast = toastManager.add({
          type: "info",
          title,
          actionProps: {
            children: gt`View request`,
            onClick: () => {
              toastManager.close(toast);
              open();
            },
          },
        });
        continue;
      }
      if (
        !hasDesktopNotifications(mode) ||
        typeof Notification === "undefined" ||
        Notification.permission !== "granted"
      )
        continue;
      try {
        const notification = new Notification(title, {
          tag: `${personal ? "bot" : "slack"}:${environmentId}:${key}`,
          silent: true,
        });
        notification.addEventListener("click", () => {
          notification.close();
          window.focus();
          open();
        });
      } catch {
        // Some browser profiles expose Notification but do not allow presentation.
      }
    }
  }, [environmentId, gt, personal, router, watches]);
  if (!personal) return null;
  return (
    watches?.map((watch) =>
      "feed" in watch && watch.feed ? (
        <ProjectFeed key={watch.watchId} host={environmentId} watch={watch} />
      ) : null,
    ) ?? null
  );
}

export function SlackNotifications({
  badge = false,
  boards = false,
}: {
  badge?: boolean;
  boards?: boolean;
}) {
  const configs = useServerConfigs();
  const Component = badge ? SlackDot : EnvironmentNotifications;
  return [...configs].flatMap(([id, config]) => [
    !boards && config.environment.capabilities.slackWatch ? (
      <Component key={id} personal={false} environmentId={id} />
    ) : null,
    config.environment.capabilities.botWatches ? (
      <Component key={`watch:${id}`} personal boards={boards} environmentId={id} />
    ) : null,
  ]);
}
