import { BoardViewId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { createFileRoute } from "@tanstack/react-router";

import { BoardsPage } from "../components/boards/BoardsPage";

const isView = Schema.is(BoardViewId);
export const Route = createFileRoute("/_chat/boards")({
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.machine === "string" ? { machine: search.machine } : {}),
    ...(typeof search.board === "string" ? { board: search.board } : {}),
    ...(typeof search.bot === "string" ? { bot: search.bot } : {}),
    ...(typeof search.item === "string" ? { item: search.item } : {}),
    ...(isView(search.view) ? ({ view: search.view } as const) : {}),
  }),
  component: BoardsRoute,
});

function BoardsRoute() {
  return <BoardsPage {...Route.useSearch()} />;
}
