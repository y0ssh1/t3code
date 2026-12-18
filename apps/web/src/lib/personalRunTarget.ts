import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  deriveLogicalProjectKeyFromSettings,
  type ProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";

// A presentation preference for the two macOS profiles. Never treat it as a peer link:
// threads, RPCs and permissions still belong to their original environment.
export function isRegularProfileFor(
  personal: EnvironmentServerConfig | null | undefined,
  regular: EnvironmentServerConfig | null | undefined,
): boolean {
  return !!(
    personal?.hostname &&
    personal.homeDirectory &&
    personal.environment.capabilities.personalBots &&
    personal.keybindingsConfigPath ===
      `${personal.homeDirectory}/.t3-personal/userdata/keybindings.json` &&
    regular?.hostname === personal.hostname &&
    // Older desktop servers send the absolute keybindings path but omit homeDirectory.
    (regular.homeDirectory === undefined || regular.homeDirectory === personal.homeDirectory) &&
    regular.keybindingsConfigPath === `${personal.homeDirectory}/.t3/userdata/keybindings.json`
  );
}

export function regularRunProject(
  project: EnvironmentProject,
  projects: readonly EnvironmentProject[],
  settings: ProjectGroupingSettings,
  config: EnvironmentServerConfig | null | undefined,
  availableConfig: (
    id: EnvironmentProject["environmentId"],
  ) => EnvironmentServerConfig | null | undefined,
) {
  if (!config?.hostname || !config.environment.capabilities.personalBots || project.isScratch) {
    return undefined;
  }
  const matches = projects.filter(
    (other) =>
      other.environmentId !== project.environmentId &&
      other.archivedAt == null &&
      other.workspaceRoot === project.workspaceRoot &&
      isRegularProfileFor(config, availableConfig(other.environmentId)) &&
      deriveLogicalProjectKeyFromSettings(other, settings) ===
        deriveLogicalProjectKeyFromSettings(project, settings),
  );
  return matches.length === 1 ? matches[0] : undefined;
}
