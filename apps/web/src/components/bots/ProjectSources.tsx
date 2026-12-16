import type { BotProjectSource } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { useProjects } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";

export function ProjectSources({
  value,
  disabled,
  onChange,
}: {
  value: readonly BotProjectSource[];
  disabled: boolean;
  onChange: (rows: readonly BotProjectSource[]) => void;
}) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const { environments } = useEnvironments();
  const projects = useProjects().flatMap((p) => {
    const env = environments.find(
      (e) => e.environmentId === p.environmentId && e.connection.phase === "connected",
    );
    if (!env || p.archivedAt || p.isScratch) return [];
    const item = {
      environmentId: p.environmentId,
      projectId: p.id,
      name: p.title.slice(0, 200),
      machine: environments.some(
        (e) => e.environmentId !== env.environmentId && e.label === env.label,
      )
        ? `${env.label.slice(0, 184)} · ${env.environmentId.slice(0, 6)}`
        : env.label.slice(0, 200),
    };
    const index = value.findIndex(
      (v) => v.environmentId === item.environmentId && v.projectId === item.projectId,
    );
    return [{ item, index, root: p.workspaceRoot }];
  });
  const choices = projects.filter(({ item, root }) =>
    `${item.name} ${item.machine} ${root}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <legend className="mb-1 flex w-full items-center justify-between gap-2 font-medium">
        <T>T3 projects</T>
        <span className="text-xs text-muted-foreground">{value.length} / 4</span>
      </legend>
      {projects.length > 5 && (
        <Input
          type="search"
          size="sm"
          aria-label={gt`Find a project`}
          placeholder={gt`Find a project`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <div className="max-h-36 overflow-y-auto overscroll-contain">
        {!choices.length && (
          <p className="py-1 text-xs text-muted-foreground">
            <T>No matching projects on connected servers.</T>
          </p>
        )}
        {choices.map(({ item, index }) => (
          <label
            key={`${item.environmentId}:${item.projectId}`}
            className="flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1.5 hover:bg-accent"
          >
            <Checkbox
              checked={index !== -1}
              disabled={disabled || (index === -1 && value.length >= 4)}
              onCheckedChange={(checked) =>
                onChange(checked ? [...value, item] : value.filter((_, i) => i !== index))
              }
            />
            <span className="min-w-0 flex-1 truncate">{item.name}</span>
            <span className="max-w-1/2 truncate text-xs text-muted-foreground">{item.machine}</span>
          </label>
        ))}
      </div>
      {value.length > 0 && projects.length > 5 && (
        <p className="text-xs text-muted-foreground wrap-anywhere">
          {value.map((v) => `${v.name} (${v.machine})`).join(" · ")}
        </p>
      )}
    </fieldset>
  );
}
