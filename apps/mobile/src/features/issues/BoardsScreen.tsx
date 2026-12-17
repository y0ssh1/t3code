import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  boardCommentExcerpt,
  boardList,
  resolveBoardFinding,
  boardIssueKey,
  boardThreadModel,
  type BoardFinding,
} from "@t3tools/client-runtime/state/boards";
import {
  botIssueUrl,
  CommandId,
  type BoardDirectory,
  type BotProject,
  type BotProjectItem,
  type EnvironmentId,
  type ProjectBoard,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { setComposerDraftText, waitForComposerDraftsLoaded } from "../../state/use-composer-drafts";
import { relativeTime } from "../../lib/time";
import { uuidv4 } from "../../lib/uuid";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceState } from "../../state/workspace";
import { PullRequestMarkdown } from "../pull-requests/PullRequestMarkdown";
import { useOpenThread } from "../threads/thread-inspector-navigation";
import { LinkedThreads } from "./IssueRouteScreen";

export function BoardsScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const available = useWorkspaceState().environments.filter(
    (e) =>
      e.connectionState === "connected" &&
      configs.get(e.environmentId)?.environment.capabilities.projectBoards,
  );
  const [choice, setChoice] = useState<EnvironmentId>();
  const environmentId = choice
    ? available.find((e) => e.environmentId === choice)?.environmentId
    : available[0]?.environmentId;
  return (
    <View className="flex-1 bg-screen">
      <AppBar title={gt`Boards`} onBack={() => navigation.goBack()} />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-4 pt-3"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {(available.length > 1 || !environmentId) && (
          <View className="flex-row flex-wrap gap-2">
            {available.map((e) => (
              <Chip
                size="large"
                key={e.environmentId}
                label={e.environmentLabel}
                selected={e.environmentId === environmentId}
                onPress={() => setChoice(e.environmentId)}
              />
            ))}
          </View>
        )}
        {environmentId ? (
          <BoardPicker key={environmentId} environmentId={environmentId} />
        ) : (
          <Text>
            <T>Connect an environment</T>
          </Text>
        )}
      </ScreenScrollView>
    </View>
  );
}

function BoardPicker({ environmentId }: { environmentId: EnvironmentId }) {
  const allowed = useAtomValue(serverEnvironment.changeBoard.permissionAtom(environmentId));
  const [chosen, setChosen] = useState<string>();
  const { data, error } = useEnvironmentQuery(
    allowed ? serverEnvironment.boards({ environmentId, input: {} }) : null,
  );
  const active = data?.boards.filter((b) => !b.archived) ?? [];
  const board = active.find((b) => b.id === chosen) ?? active[0];
  if (!allowed)
    return (
      <Text>
        <T>You need permission to operate threads on this server.</T>
      </Text>
    );
  if (error) return <Text>{error}</Text>;
  if (!data)
    return (
      <Text>
        <T>Loading…</T>
      </Text>
    );
  if (!board)
    return (
      <Text>
        <T>Add a GitHub Project in Boards on web or desktop.</T>
      </Text>
    );
  return (
    <>
      {active.length > 1 && (
        <View className="flex-row flex-wrap gap-2">
          {active.map((b) => (
            <Chip
              size="large"
              key={b.id}
              label={b.name}
              selected={b.id === board.id}
              onPress={() => setChosen(b.id)}
            />
          ))}
        </View>
      )}
      <Cards key={board.id} environmentId={environmentId} board={board} directory={data} />
    </>
  );
}

type Scope = { environmentId: EnvironmentId; board: ProjectBoard; directory: BoardDirectory };
function Cards({ environmentId, board, directory }: Scope) {
  const gt = useGT();
  const input = { boardId: board.id };
  const query = useEnvironmentQuery(serverEnvironment.board({ environmentId, input }));
  const watches = useEnvironmentQuery(
    board.botIds.length ? serverEnvironment.botWatches({ environmentId, input }) : null,
  );
  const [search, setSearch] = useState("");
  const [timeline, setTimeline] = useState(false);
  const [attention, setAttention] = useState(false);
  const [limit, setLimit] = useState(30);
  const [selected, setSelected] = useState<string>();
  const project = query.data;
  const { rows, more } = boardList(
    project,
    board,
    watches.data,
    search,
    attention,
    limit,
    timeline,
  );
  const members = directory.bots.filter((b) => board.botIds.includes(b.id) && !b.archived);
  return (
    <>
      <View className="gap-1">
        <View className="flex-row items-center justify-between gap-2">
          <Text textRole="title" className="min-w-0 flex-1 font-t3-medium">
            {board.name}
          </Text>
          <Button
            label={gt`Refresh`}
            disabled={!project && query.isPending}
            onPress={query.refresh}
          />
        </View>
        {members.length > 0 && (
          <Text textRole="footnote" className="text-foreground-muted">
            <T>Bots</T> · {members.map((b) => b.name).join(" · ")}
          </Text>
        )}
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Chip
          size="large"
          label={gt`Status`}
          selected={!timeline}
          onPress={() => {
            setTimeline(false);
            setLimit(30);
          }}
        />
        <Chip
          size="large"
          label={gt`Timeline`}
          selected={timeline}
          onPress={() => {
            setTimeline(true);
            setLimit(30);
          }}
        />
      </View>
      <View className="flex-row items-center gap-2">
        <TextInput
          className="min-h-[44px] android:min-h-[48px] min-w-0 flex-1 rounded-xl bg-subtle px-3"
          placeholder={gt`Search issues`}
          accessibilityLabel={gt`Search issues`}
          value={search}
          onChangeText={(s) => {
            setSearch(s);
            setLimit(30);
          }}
        />
        <Chip
          size="large"
          label={gt`Needs attention`}
          selected={attention}
          onPress={() => {
            setAttention(!attention);
            setLimit(30);
          }}
        />
      </View>
      {watches.error && <Text>{watches.error}</Text>}
      {query.error ? (
        <Text>{query.error}</Text>
      ) : !project ? (
        <Text>
          <T>Loading…</T>
        </Text>
      ) : !rows.length ? (
        <Text>
          <T>No matching items.</T>
        </Text>
      ) : null}
      {project?.truncated && (
        <Text>
          <T>Showing the first 500 project items.</T>
        </Text>
      )}
      {project &&
        rows.map(({ item, entries, heading, group, assignees, progress, needsAttention }) => {
          const expanded = item.id === selected;
          const { issue, preview } = item;
          const details = [
            item.start && gt`Start ${{ date: item.start }}`,
            item.target && gt`Review ${{ date: item.target }}`,
            assignees,
            item.candidate && gt`Candidate ${{ name: item.candidate }}`,
            progress && gt`Checklist ${{ progress }}`,
            preview?.comments ? gt`Comments ${{ count: preview.comments }}` : null,
            needsAttention ? gt`Needs attention` : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <View key={item.id} className="gap-2">
              {heading && (
                <Text textRole="headline" className="font-t3-medium">
                  {timeline ? "●  " + (group ?? gt`Unscheduled`) : (group ?? gt`No status`)}
                </Text>
              )}
              <View className={timeline ? "ml-1 border-l-2 border-border pl-3" : undefined}>
                <View className="rounded-2xl bg-grouped-card">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded }}
                    onPress={() => setSelected(expanded ? undefined : item.id)}
                    className="gap-1.5 p-4 active:opacity-70"
                  >
                    <Text textRole="caption" className="text-foreground-muted">
                      {issue ? `${issue.repository}#${issue.number}` : gt`Draft`}
                      {timeline && " · " + (item.status ?? gt`No status`)}
                      {preview?.epic && " · " + preview.epic}
                      {issue?.closed && (
                        <>
                          {" "}
                          · <T>Closed</T>
                        </>
                      )}
                    </Text>
                    <Text textRole="body" className="font-t3-medium">
                      {item.title}
                    </Text>
                    {!!preview?.summary && (
                      <Text textRole="footnote" numberOfLines={expanded ? undefined : 2}>
                        {preview.summary}
                      </Text>
                    )}
                    {!!preview?.nextTask && (
                      <Text textRole="footnote" numberOfLines={expanded ? undefined : 2}>
                        <Text className="font-t3-medium">
                          <T>Next task</T>
                        </Text>{" "}
                        · {preview.nextTask}
                      </Text>
                    )}
                    {!!details && (
                      <Text textRole="footnote" className="text-foreground-muted">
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
                      project={project}
                      item={item}
                      findings={entries}
                      onMove={() => setSelected(undefined)}
                    />
                  )}
                </View>
              </View>
            </View>
          );
        })}
      {more && <Button label={gt`Show more`} onPress={() => setLimit(limit + 30)} />}
      <Button
        label={gt`Open project in GitHub`}
        tone="text"
        onPress={() => void tryOpenExternalUrl(board.githubProject)}
      />
    </>
  );
}

function ItemContent({
  environmentId,
  boardId,
  item,
}: {
  environmentId: EnvironmentId;
  boardId: string;
  item: BotProjectItem;
}) {
  const [view, setView] = useState<"overview" | "body" | "comments">("overview");
  const [pages, setPages] = useState<string[]>([]);
  const before = pages.at(-1);
  const atom = serverEnvironment.boardItem({
    environmentId,
    input: { boardId, itemId: item.id, ...(before ? { before } : {}) },
  });
  const choose = (tab: typeof view) => {
    setPages([]);
    setView(tab);
  };
  const gt = useGT();
  const messages = useMessages();
  const { data, error, refresh } = useEnvironmentQuery(atom);
  const older = data?.older;
  const latest = data?.comments[0];
  return (
    <View className="gap-3 border-t border-border pt-3">
      <View className="flex-row flex-wrap gap-2">
        <Chip
          size="large"
          label={gt`Overview`}
          selected={view === "overview"}
          onPress={() => choose("overview")}
        />
        <Chip
          size="large"
          label={gt({ context: "GitHub issue or draft body" })`Description`}
          selected={view === "body"}
          onPress={() => choose("body")}
        />
        {item.issue && (
          <Chip
            size="large"
            label={gt`Comments`}
            selected={view === "comments"}
            onPress={() => choose("comments")}
          />
        )}
      </View>
      {error ? (
        <>
          <Text>{error}</Text>
          <Button label={gt`Retry`} onPress={refresh} />
        </>
      ) : !data ? (
        <Text>
          <T>Loading…</T>
        </Text>
      ) : view === "body" ? (
        data.body.trim() ? (
          <PullRequestMarkdown markdown={data.body} lineBreaks />
        ) : (
          <Text>
            <T>No description provided.</T>
          </Text>
        )
      ) : view === "overview" ? (
        latest && (
          <View className="gap-1.5">
            <Text textRole="footnote" className="text-foreground-muted">
              <T>Latest comment</T> · {latest.author ? "@" + latest.author : gt`Unknown author`} ·{" "}
              {relativeTime(latest.createdAt, undefined, messages)}
            </Text>
            <Text textRole="footnote" numberOfLines={3}>
              {boardCommentExcerpt(latest.body)}
            </Text>
          </View>
        )
      ) : (
        <>
          {!!pages.length && (
            <Button label={gt`Newer comments`} onPress={() => setPages(pages.slice(0, -1))} />
          )}
          {!data.comments.length && (
            <Text>
              <T>No comments yet.</T>
            </Text>
          )}
          {data.comments.map((c) => (
            <View key={c.url} className="gap-2 border-t border-border pt-3">
              <Text textRole="footnote" className="text-foreground-muted">
                {c.author ? "@" + c.author : gt`Unknown author`} ·{" "}
                {relativeTime(c.createdAt, undefined, messages)}
              </Text>
              <PullRequestMarkdown markdown={c.body} lineBreaks />
            </View>
          ))}
          {older && (
            <Button label={gt`Older comments`} onPress={() => setPages([...pages, older])} />
          )}
        </>
      )}
    </View>
  );
}

function Detail({
  environmentId,
  board,
  directory,
  project,
  item,
  findings,
  onMove,
}: Scope & {
  project: BotProject;
  item: BotProjectItem;
  findings: BoardFinding[];
  onMove: () => void;
}) {
  const gt = useGT();
  const [status, setStatus] = useState(item.status);
  const [busy, setBusy] = useState(false);
  const write = useAtomValue(serverEnvironment.setBoardStatus.permissionAtom(environmentId));
  const canOpen = useAtomValue(serverEnvironment.openBoardThread.permissionAtom(environmentId));
  const canResolve = useAtomValue(serverEnvironment.changeBotWatch.permissionAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.setBoardStatus, { label: "board status" });
  const create = useAtomCommand(serverEnvironment.openBoardThread, { label: "board thread" });
  const change = useAtomCommand(serverEnvironment.changeBotWatch, { label: "board finding" });
  const open = useOpenThread();
  const model = boardThreadModel(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)),
    useAtomValue(serverEnvironment.settingsValueAtom(environmentId))?.defaultModelSelection,
  );
  const ref = { boardId: board.id, itemId: item.id };
  const move = async () => {
    if (busy || !write || status === item.status) return;
    setBusy(true);
    const result = await update({
      environmentId,
      input: { ...ref, status, previous: item.status },
    });
    setBusy(false);
    if (result._tag === "Success") onMove();
  };
  const start = async () => {
    if (busy || !model || !canOpen || !item.issue) return;
    setBusy(true);
    const result = await create({
      environmentId,
      input: {
        ...ref,
        creationSource: "mobile",
        commandId: CommandId.make(uuidv4()),
        modelSelection: model,
      },
    });
    if (result._tag === "Success") {
      await waitForComposerDraftsLoaded();
      const { threadId } = result.value;
      setComposerDraftText(
        scopedThreadKey(environmentId, threadId),
        botIssueUrl(item.issue) + "\n",
      );
      open({ environmentId, threadId });
    }
    setBusy(false);
  };
  const issue = item.issue;
  return (
    <View className="gap-3 px-4 pb-4">
      {item.preview && <ItemContent environmentId={environmentId} boardId={board.id} item={item} />}
      {write && project.canUpdate && !!project.statuses?.length && (
        <>
          <View className="flex-row flex-wrap gap-2">
            {[...project.statuses.map((s) => s.name), null].map((s) => (
              <Chip
                size="large"
                key={s ?? ""}
                label={s ?? gt`No status`}
                selected={s === status}
                disabled={busy}
                onPress={() => setStatus(s)}
              />
            ))}
          </View>
          {status !== item.status && (
            <Button
              label={gt`Update GitHub`}
              tone="primary"
              disabled={busy}
              onPress={() => void move()}
            />
          )}
        </>
      )}
      {issue && (
        <>
          <LinkedThreads environmentId={environmentId} input={boardIssueKey(issue)} />
          <View className="flex-row flex-wrap gap-2">
            {!issue.closed && canOpen && (
              <Button
                label={gt`New thread`}
                tone="primary"
                disabled={busy || !model}
                onPress={() => void start()}
              />
            )}
            <Button
              label={gt`Open in GitHub`}
              onPress={() => void tryOpenExternalUrl(botIssueUrl(issue))}
            />
          </View>
        </>
      )}
      {findings.map((finding) => {
        const { alert, botId, watchId } = finding;
        return (
          <View key={watchId + ":" + alert.topic} className="gap-2 border-t border-border pt-3">
            <Text textRole="footnote" className="text-foreground-muted">
              {directory.bots.find((b) => b.id === botId)?.name}
            </Text>
            <Text textRole="body" className="font-t3-medium">
              {alert.title}
            </Text>
            <Text>{alert.action}</Text>
            <Button
              disabled={busy || !canResolve}
              label={alert.done ? gt`Reopen` : gt`Mark handled`}
              onPress={() =>
                void change({
                  environmentId,
                  input: resolveBoardFinding(finding),
                })
              }
            />
          </View>
        );
      })}
    </View>
  );
}
