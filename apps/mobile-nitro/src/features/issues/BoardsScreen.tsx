import { useAtomValue, useAtomRefresh } from "@effect/atom-react";
import {
  boardList,
  boardIssueKey,
  boardThreadModel,
  resolveBoardFinding,
  type BoardFinding,
} from "@t3tools/client-runtime/state/boards";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  botIssueUrl,
  CommandId,
  type BoardDirectory,
  type BotProject,
  type BotProjectItem,
  type EnvironmentId,
  type ProjectBoard,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useState, type ReactNode } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { openUrl, randomUUID } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { setComposerDraftText } from "../../state/composerDrafts.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { commandError, forgeEnvironmentsAtom, formatQueryError } from "../../state/forge.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { ButtonChip } from "../../ui/MenuChips.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { FilterChips } from "../forge/ForgeUI.tsx";
import { IssueThreadLinks } from "./IssueScreen.tsx";

const idle = Atom.make(AsyncResult.initial<never>());

export function BoardsScreen() {
  const m = useMessages();
  const theme = useTheme();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const available = useAtomValue(forgeEnvironmentsAtom).filter(
    (e) => e.connected && configs.get(e.environmentId)?.environment.capabilities.projectBoards,
  );
  const [choice, setChoice] = useState<EnvironmentId>();
  const environmentId = choice
    ? available.find((e) => e.environmentId === choice)?.environmentId
    : available[0]?.environmentId;
  const [chosen, setChosen] = useState<string>();
  const allowed = useAtomValue(serverEnvironment.changeBoard.permissionAtom(environmentId ?? null));
  const query = useAtomValue(
    allowed && environmentId ? serverEnvironment.boards({ environmentId, input: {} }) : idle,
  );
  const data = AsyncResult.getOrElse(query, () => null);
  const active = data?.boards.filter((b) => !b.archived) ?? [];
  const board = active.find((b) => b.id === chosen) ?? active[0];
  const selector = (
    <>
      {(available.length > 1 || !environmentId) && (
        <FilterChips
          large
          options={available.map((e) => ({ value: e.environmentId, label: e.label }))}
          selected={environmentId ?? ""}
          onSelect={(id) => {
            const found = available.find((e) => e.environmentId === id);
            if (found) setChoice(found.environmentId);
          }}
        />
      )}
      {active.length > 1 && board && (
        <FilterChips
          large
          options={active.map((b) => ({ value: b.id, label: b.name }))}
          selected={board.id}
          onSelect={setChosen}
        />
      )}
    </>
  );
  if (environmentId && data && board && allowed)
    return (
      <Cards
        key={environmentId + board.id}
        environmentId={environmentId}
        board={board}
        directory={data}
        selector={selector}
      />
    );
  return (
    <ScrollPage paddingTop={16} gap={12} paddingHorizontal={16} background={theme.screen}>
      {selector}
      <Text color={theme.foreground} fontSize={16}>
        {!environmentId
          ? m(msg("Connect an environment"))
          : !allowed
            ? m(msg("You need permission to operate threads on this server."))
            : query._tag === "Failure"
              ? formatQueryError(query.cause, m)
              : !data
                ? m(msg("Loading…"))
                : m(msg("Add a GitHub Project in Boards on web or desktop."))}
      </Text>
    </ScrollPage>
  );
}

type Scope = { environmentId: EnvironmentId; board: ProjectBoard; directory: BoardDirectory };
function Cards({ environmentId, board, directory, selector }: Scope & { selector: ReactNode }) {
  const theme = useTheme();
  const m = useMessages();
  const input = { boardId: board.id };
  const atom = serverEnvironment.board({ environmentId, input });
  const query = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const watches = useAtomValue(
    board.botIds.length ? serverEnvironment.botWatches({ environmentId, input }) : idle,
  );
  const [search, setSearch] = useState("");
  const [attention, setAttention] = useState(false);
  const [limit, setLimit] = useState(30);
  const [selected, setSelected] = useState<string>();
  const project = AsyncResult.getOrElse(query, () => null);
  const { rows, more } = boardList(
    project,
    board,
    AsyncResult.getOrElse(watches, () => []),
    search,
    attention,
    limit,
  );
  const members = directory.bots.filter((b) => !b.archived && board.botIds.includes(b.id));
  return (
    <ScrollPage
      paddingTop={12}
      paddingBottom={24}
      gap={12}
      paddingHorizontal={16}
      background={theme.screen}
    >
      {selector}
      <View key="title" layout={{ gap: 6 }}>
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text fontSize={21} fontWeight="semibold" color={theme.foreground} layout={{ flex: 1 }}>
            {board.name}
          </Text>
          <Button
            label={m(msg("Refresh"))}
            onPress={refresh}
            disabled={!project && query.waiting}
          />
        </View>
        {members.length > 0 && (
          <Text fontSize={14} color={theme.secondary}>
            {[m(msg("Bots")), ...members.map((b) => b.name)].join(" · ")}
          </Text>
        )}
      </View>
      <View key="filters" layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View
          layout={{ flex: 1, paddingLeft: 12, paddingRight: 12 }}
          style={{ background: theme.groupedCard, cornerRadius: 12 }}
        >
          <TextInput
            placeholder={m(msg("Search issues"))}
            defaultValue={search}
            onTextChanged={(change) => {
              setSearch(change.text);
              setLimit(30);
            }}
            layout={{ height: 44 }}
          />
        </View>
        <ButtonChip
          chip={{
            id: "attention",
            label: m(msg("Needs attention")),
            active: attention,
            icon: "exclamationmark.circle",
            onPress: () => {
              setAttention(!attention);
              setLimit(30);
            },
          }}
        />
      </View>
      {watches._tag === "Failure" && (
        <Text fontSize={15} color={theme.danger}>
          {formatQueryError(watches.cause, m)}
        </Text>
      )}
      {query._tag === "Failure" || !project || !rows.length ? (
        <Text fontSize={15} color={theme.secondary}>
          {query._tag === "Failure"
            ? formatQueryError(query.cause, m)
            : !project
              ? m(msg("Loading…"))
              : m(msg("No matching items."))}
        </Text>
      ) : null}
      {project?.truncated && (
        <Text fontSize={14} color={theme.secondary}>
          {m(msg("Showing the first 500 project items."))}
        </Text>
      )}
      {project &&
        rows.map(({ item, entries, heading, needsAttention }) => {
          const issue = item.issue;
          const expanded = item.id === selected;
          const details = [
            item.target,
            item.candidate,
            needsAttention ? m(msg("Needs attention")) : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <View key={item.id} layout={{ gap: 8 }}>
              {heading && (
                <Text fontSize={17} fontWeight="semibold" color={theme.foreground}>
                  {item.status ?? m(msg("No status"))}
                </Text>
              )}
              <View style={{ background: theme.groupedCard, cornerRadius: 16 }}>
                <Pressable
                  onPress={() => setSelected(expanded ? undefined : item.id)}
                  layout={{ gap: 6, padding: 16 }}
                >
                  <Text fontSize={13} color={theme.secondary}>
                    {issue
                      ? `${issue.repository}#${issue.number}${issue.closed ? " · " + m(msg("Closed")) : ""}`
                      : m(msg("Draft"))}
                  </Text>
                  <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
                    {item.title}
                  </Text>
                  {!!details && (
                    <Text fontSize={14} color={theme.secondary}>
                      {details}
                    </Text>
                  )}
                </Pressable>
                {expanded && (
                  <Detail
                    key={item.status ?? ""}
                    environmentId={environmentId}
                    board={board}
                    directory={directory}
                    item={item}
                    project={project}
                    findings={entries}
                    onMove={() => setSelected(undefined)}
                  />
                )}
              </View>
            </View>
          );
        })}
      {more && <Button label={m(msg("Show more"))} onPress={() => setLimit(limit + 30)} />}
      <Button
        tone="text"
        label={m(msg("Open project in GitHub"))}
        onPress={() => openUrl(board.githubProject)}
      />
    </ScrollPage>
  );
}

function Detail({
  environmentId,
  board,
  directory,
  item,
  project,
  findings,
  onMove,
}: Scope & {
  item: BotProjectItem;
  project: BotProject;
  findings: BoardFinding[];
  onMove: () => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const [status, setStatus] = useState(item.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const write = useAtomValue(serverEnvironment.setBoardStatus.permissionAtom(environmentId));
  const canOpen = useAtomValue(serverEnvironment.openBoardThread.permissionAtom(environmentId));
  const canResolve = useAtomValue(serverEnvironment.changeBotWatch.permissionAtom(environmentId));
  const model = boardThreadModel(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)),
    useAtomValue(serverEnvironment.settingsValueAtom(environmentId))?.defaultModelSelection,
  );
  const ref = { boardId: board.id, itemId: item.id };
  const act = async (action: "move" | "open" | BoardFinding) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (action === "open") {
        if (!model || !canOpen || !item.issue) return;
        const result = await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.openBoardThread,
          {
            environmentId,
            input: {
              ...ref,
              creationSource: "mobile",
              commandId: CommandId.make(randomUUID()),
              modelSelection: model,
            },
          },
          { reportFailure: false },
        );
        if (result._tag === "Success") {
          setComposerDraftText(
            `${environmentId}:${result.value.threadId}`,
            botIssueUrl(item.issue) + "\n",
          );
          navigation.push("Thread", {
            environmentId,
            threadId: result.value.threadId,
            title: item.title,
            subtitle: board.name,
          });
        } else setError(commandError(result, m));
      } else if (action === "move") {
        if (!write || status === item.status) return;
        const result = await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.setBoardStatus,
          { environmentId, input: { ...ref, status, previous: item.status } },
          { reportFailure: false },
        );
        if (result._tag === "Success") onMove();
        else setError(commandError(result, m));
      } else {
        const result = await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.changeBotWatch,
          { environmentId, input: resolveBoardFinding(action) },
          { reportFailure: false },
        );
        setError(commandError(result, m));
      }
    } finally {
      setBusy(false);
    }
  };
  const issue = item.issue;
  return (
    <View layout={{ gap: 12, paddingLeft: 16, paddingRight: 16, paddingBottom: 16 }}>
      {write && project.canUpdate && !!project.statuses?.length && (
        <>
          <FilterChips
            large
            options={[
              ...project.statuses.map((s) => ({ value: s.name, label: s.name })),
              { value: "", label: m(msg("No status")) },
            ]}
            selected={status ?? ""}
            onSelect={(value) => {
              if (!busy) setStatus(value || null);
            }}
          />
          {status !== item.status && (
            <Button
              label={m(msg("Update GitHub"))}
              tone="primary"
              disabled={busy}
              onPress={() => void act("move")}
            />
          )}
        </>
      )}
      {issue && (
        <>
          <IssueThreadLinks environmentId={environmentId} input={boardIssueKey(issue)} />
          <View layout={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            {!issue.closed && canOpen && (
              <Button
                label={m(msg("New thread"))}
                tone="primary"
                disabled={busy || !model}
                onPress={() => void act("open")}
              />
            )}
            <Button label={m(msg("Open in GitHub"))} onPress={() => openUrl(botIssueUrl(issue))} />
          </View>
        </>
      )}
      {findings.map((finding) => (
        <View key={finding.watchId + ":" + finding.alert.topic} layout={{ gap: 8 }}>
          <Text fontSize={14} color={theme.secondary}>
            {directory.bots.find((b) => b.id === finding.botId)?.name}
          </Text>
          <Text fontWeight="medium" fontSize={16} color={theme.foreground}>
            {finding.alert.title}
          </Text>
          <Text fontSize={15} color={theme.foreground}>
            {finding.alert.action}
          </Text>
          <Button
            disabled={busy || !canResolve}
            label={finding.alert.done ? m(msg("Reopen")) : m(msg("Mark handled"))}
            onPress={() => void act(finding)}
          />
        </View>
      ))}
      {error && (
        <Text fontSize={15} color={theme.danger}>
          {error}
        </Text>
      )}
    </View>
  );
}
