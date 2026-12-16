import { useGT } from "gt-react";
import type { EnvironmentId, ThreadId, ProjectId } from "@t3tools/contracts";
import { ScheduledTaskEditorDialog } from "../settings/ScheduledTasksSettings";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";

export default function BotSchedule({
  environmentId,
  threadId,
  projectId,
  name,
  issue,
  onClose,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projectId: ProjectId;
  name: string;
  issue: string | undefined;
  onClose: () => void;
}) {
  const gt = useGT();
  return (
    <SettingsScopeProvider search={{ machine: environmentId }} onChange={() => undefined}>
      <ScheduledTaskEditorDialog
        initialEnvironmentId={environmentId}
        task={null}
        onClose={onClose}
        template={{
          projectId,
          threadId,
          threadMode: "continue",
          workspaceMode: "root",
          runtimeMode: "approval-required",
          title: [name, issue].filter(Boolean).join(" · "),
          prompt: issue
            ? gt`Review this issue and its comments. Report changes, the review date, open questions and proposed next steps here. Do not post or make changes.`
            : gt`Check this bot's sources for new information. Report what needs attention and suggest next steps here. Do not send or change anything.`,
        }}
      />
    </SettingsScopeProvider>
  );
}
