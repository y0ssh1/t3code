import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { msg, type Msg } from "gt-i18n";

import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import type { DetailRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { IssuesScreen } from "../issues/IssuesScreen.tsx";
import { PullRequestsScreen } from "../pull-requests/PullRequestsScreen.tsx";
import { WorkflowsScreen } from "../workflows/WorkflowsScreen.tsx";

export type ForgeList = "pulls" | "issues" | "workflows";

export const forgeListAtom = Atom.make<ForgeList>("pulls").pipe(Atom.keepAlive);

export function selectForgeList(list: ForgeList): void {
  appAtomRegistry.set(forgeListAtom, list);
}

const LABELS: Record<ForgeList, string | Msg> = {
  pulls: msg("Pull requests"),
  issues: msg({ context: "screen title, list of issues" })`Issues`,
  workflows: msg({ context: "navigation tab, durable workflow runs" })`Workflows`,
};

/** The forge tab's leading title, a dropdown between pull requests, issues, and workflows. */
export function useForgeListTitle(list: ForgeList) {
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const boards = [...configs.values()].some((c) => c.environment.capabilities.projectBoards);
  const group = m(msg({ context: "menu section, pull requests or issues" })`List`);
  return {
    text: m(LABELS[list]),
    menu: {
      items: [
        ...(Object.keys(LABELS) as ForgeList[]).map((id) => ({
          id,
          title: m(LABELS[id]),
          group,
          on: id === list,
        })),
        ...(boards ? [{ id: "boards", title: m(msg("Boards")), group, on: false }] : []),
      ],
      onSelect: (id: string) => {
        if (id === "boards") navigation.push("Boards");
        else selectForgeList(id as ForgeList);
      },
    },
  };
}

/** The forge tab root: pull requests, issues, or workflows, switched from the title menu. */
export function ForgeListScreen() {
  const list = useAtomValue(forgeListAtom);
  if (list === "workflows") return <WorkflowsScreen />;
  return list === "pulls" ? <PullRequestsScreen /> : <IssuesScreen />;
}
