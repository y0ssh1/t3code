import { createFileRoute } from "@tanstack/react-router";

import { BotsPage } from "../components/bots/BotsPage";

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.machine === "string" ? { machine: search.machine } : {}),
    ...(typeof search.bot === "string" ? { bot: search.bot } : {}),
  }),
  component: BotsRoute,
});

function BotsRoute() {
  const { machine, bot } = Route.useSearch();
  return <BotsPage machine={machine} botId={bot} />;
}
