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
import { toastManager } from "../ui/toast";

function useSlackSummary(environmentId: EnvironmentId) {
  const allowed = useAtomValue(serverEnvironment.changeBot.permissionAtom(environmentId));
  return useEnvironmentQuery(
    allowed ? serverEnvironment.slackWatch({ environmentId, input: {} }) : null,
  ).data;
}

function SlackDot({ environmentId }: { environmentId: EnvironmentId }) {
  const watches = useSlackSummary(environmentId);
  if (!watches?.some((watch) => watch.pending > 0)) return null;
  return (
    <span
      aria-hidden
      className="absolute right-1 top-1 size-2 rounded-full bg-primary ring-2 ring-sidebar"
    />
  );
}

function EnvironmentNotifications({ environmentId }: { environmentId: EnvironmentId }) {
  const watches = useSlackSummary(environmentId);
  const gt = useGT();
  const router = useRouter();
  const seen = useRef(new Map<string, string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notify only for alerts that arrived after this window subscribed
  useEffect(() => {
    if (!watches) return;
    for (const watch of watches) {
      const previous = seen.current.get(watch.botId);
      const latest = watch.latest ?? "";
      if (previous !== undefined && latest <= previous) continue;
      seen.current.set(watch.botId, latest);
      if (previous === undefined || !watch.pending || watch.status === "paused") continue;
      const looking = document.visibilityState === "visible" && document.hasFocus();
      const { pathname, search } = router.state.location;
      if (
        looking &&
        pathname === "/bots" &&
        search.machine === environmentId &&
        search.bot === watch.botId
      )
        continue;
      const mode = getClientSettings().notificationMode;
      const open = () => {
        void router.navigate({ to: "/bots", search: { machine: environmentId, bot: watch.botId } });
      };
      const title = gt`A Slack request needs your attention`;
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
          tag: `slack:${environmentId}:${watch.botId}`,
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
  }, [environmentId, gt, router, watches]);
  return null;
}

export function SlackNotifications({ badge = false }: { badge?: boolean }) {
  const configs = useServerConfigs();
  const Component = badge ? SlackDot : EnvironmentNotifications;
  return [...configs].map(([id, config]) =>
    config.environment.capabilities.slackWatch ? <Component key={id} environmentId={id} /> : null,
  );
}
