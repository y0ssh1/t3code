import { useGT } from "gt-react";
import type { EnvironmentId, ThreadId, ProjectId } from "@t3tools/contracts";
import { ScheduledTaskEditorDialog } from "../settings/ScheduledTasksSettings";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";

export default function BotSchedule({
  environmentId,
  threadId,
  projectId,
  name,
  onClose,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projectId: ProjectId;
  name: string;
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
          title: name,
          prompt: gt`Check this bot's sources for new information. Report what needs attention and suggest next steps here. Do not send or change anything.`,
        }}
      />
    </SettingsScopeProvider>
  );
}
