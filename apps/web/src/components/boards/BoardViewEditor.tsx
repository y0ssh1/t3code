import { useAtomValue } from "@effect/atom-react";
import { boardDateFields } from "@t3tools/client-runtime/state/boards";
import { boardVisibleFields } from "@t3tools/shared/boardViews";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  BoardLayout,
  canonicalJsonDigest,
  type BoardField,
  type BoardViewSpec,
  type EnvironmentId,
  type ProjectBoard,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChartGanttIcon,
  KanbanIcon,
  PlusIcon,
  Table2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { randomUUID } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

export const layoutIcons = { table: Table2Icon, board: KanbanIcon, roadmap: ChartGanttIcon };
export type ViewAction = "new" | "duplicate" | "edit" | "rename" | "delete";

function FieldSelect({
  label,
  fields,
  value,
  onChange,
  required,
}: {
  label: string;
  fields: readonly BoardField[];
  value: string | null;
  onChange: (name: string | null) => void;
  required?: boolean;
}) {
  const gt = useGT();
  const none = gt`None`;
  return (
    <Select value={value ?? ""} onValueChange={(name) => onChange(name || null)}>
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue>
          <span className="block truncate">{value ?? none}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {!required && <SelectItem value="">{none}</SelectItem>}
        {fields.map((field) => (
          <SelectItem key={field.name} value={field.name}>
            {field.name}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function DateFields({
  view,
  fields,
  change,
}: {
  view: BoardViewSpec;
  fields: readonly BoardField[];
  change: (next: BoardViewSpec) => void;
}) {
  const gt = useGT();
  const { dates, start, end } = boardDateFields(view, fields);
  return (
    <div className="grid grid-cols-2 gap-3 text-sm">
      <div className="grid min-w-0 gap-1">
        <T>Start date</T>
        <FieldSelect
          label={gt`Start date`}
          fields={dates}
          value={start?.name ?? null}
          onChange={(startField) => change({ ...view, startField })}
        />
      </div>
      <div className="grid min-w-0 gap-1">
        <T>End date</T>
        <FieldSelect
          label={gt`End date`}
          fields={dates}
          value={end?.name ?? null}
          onChange={(endField) => change({ ...view, endField })}
        />
      </div>
    </div>
  );
}

export function BoardViewEditor({
  environmentId,
  board,
  action,
  original,
  view,
  fields,
  onClose,
  onApply,
  onSaved,
}: {
  environmentId: EnvironmentId;
  board: ProjectBoard;
  action: ViewAction;
  original: BoardViewSpec;
  view: BoardViewSpec;
  fields: readonly BoardField[];
  onClose: () => void;
  onApply: (next: BoardViewSpec) => void;
  onSaved: (id: string | undefined) => void;
}) {
  const gt = useGT();
  const allowed = useAtomValue(serverEnvironment.changeBoard.permissionAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.changeBoard, { reportFailure: false });
  const local = original.id.startsWith("local-");
  const deleting = action === "delete";
  const creating = action === "new" || action === "duplicate" || !local;
  const [draft, setDraft] = useState<BoardViewSpec>(() => {
    if (action === "new")
      return {
        id: "local-" + canonicalJsonDigest(randomUUID()),
        name: "",
        layout: "table",
        filter: "",
        groupBy: null,
        columns: "Status",
        fields: [],
        sort: [],
      };
    if (action === "rename" || deleting) return original;
    if (creating)
      return {
        ...view,
        id: "local-" + canonicalJsonDigest(randomUUID()),
        name: gt`Copy of ${{ name: view.name }}`.slice(0, 120),
      };
    return view;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const layouts = { table: gt`Table`, board: gt`Board`, roadmap: gt`Roadmap` };
  const titles = {
    new: gt`New view`,
    duplicate: gt`Duplicate view`,
    edit: gt`View options`,
    rename: gt`Rename view`,
    delete: gt`Delete view`,
  };
  const properties = fields.filter((f) => f.dataType !== "TITLE");
  const ordered = boardVisibleFields(draft, fields).map((f) => f.name);
  const options = [
    ...ordered.slice(1),
    ...properties.map((f) => f.name).filter((name) => !ordered.includes(name)),
  ];
  const reorder = (index: number, direction: number) => {
    const next = [...ordered];
    const [value] = next.splice(index, 1);
    if (value) next.splice(index + direction, 0, value);
    setDraft({ ...draft, fields: next });
  };
  const update = async () => {
    if (!allowed || busy || !draft.name.trim()) return;
    setBusy(true);
    setError(undefined);
    const result = await save({
      environmentId,
      input: deleting
        ? {
            type: "deleteView",
            boardId: board.id,
            id: original.id,
            previous: canonicalJsonDigest(original),
          }
        : {
            type: "saveView",
            boardId: board.id,
            view: { ...draft, name: draft.name.trim(), filter: draft.filter.trim() },
            previous: creating ? null : canonicalJsonDigest(original),
          },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setError(String(squashAtomCommandFailure(result)));
      return;
    }
    onSaved(deleting ? undefined : draft.id);
  };
  const full = action === "new" || action === "edit";
  const grouped = properties.filter((field) => field.dataType !== "SUB_ISSUES_PROGRESS");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      disablePointerDismissal
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{titles[action]}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            {deleting ? (
              <p>{gt`Delete “${{ name: original.name }}” from T3? The items and GitHub views will stay in place.`}</p>
            ) : (
              <>
                <label className="grid gap-1.5">
                  <T>View name</T>
                  <Input
                    value={draft.name}
                    maxLength={120}
                    autoFocus={action !== "edit"}
                    placeholder={gt`New view`}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing) void update();
                    }}
                  />
                </label>
                {creating && (
                  <p className="text-xs text-muted-foreground">
                    <T>Saved on this T3 server. The items stay linked to GitHub.</T>
                  </p>
                )}
                {full && (
                  <>
                    <ToggleGroup
                      aria-label={gt`Layout`}
                      value={[draft.layout]}
                      onValueChange={([next]) => {
                        const layout = BoardLayout.literals.find((l) => l === next);
                        if (layout)
                          setDraft({
                            ...draft,
                            layout,
                            columns:
                              layout === "board" ? (draft.columns ?? "Status") : draft.columns,
                          });
                      }}
                    >
                      {BoardLayout.literals.map((layout) => {
                        const Icon = layoutIcons[layout];
                        return (
                          <Toggle key={layout} value={layout}>
                            <Icon />
                            {layouts[layout]}
                          </Toggle>
                        );
                      })}
                    </ToggleGroup>
                    <label className="grid gap-1.5">
                      <T>Filter</T>
                      <Input
                        value={draft.filter}
                        maxLength={2048}
                        placeholder="is:open no:parent-issue"
                        onChange={(e) => setDraft({ ...draft, filter: e.target.value })}
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="grid min-w-0 gap-1">
                        <T>Group by</T>
                        <FieldSelect
                          label={gt`Group by`}
                          fields={grouped}
                          value={draft.groupBy}
                          onChange={(groupBy) => setDraft({ ...draft, groupBy })}
                        />
                      </div>
                      {draft.layout === "board" && (
                        <div className="grid min-w-0 gap-1">
                          <T>Column field</T>
                          <FieldSelect
                            required
                            label={gt`Column field`}
                            fields={grouped}
                            value={draft.columns ?? "Status"}
                            onChange={(columns) => setDraft({ ...draft, columns })}
                          />
                        </div>
                      )}
                    </div>
                    {draft.layout === "roadmap" && (
                      <DateFields view={draft} fields={fields} change={setDraft} />
                    )}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <T>Sort by</T>
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={draft.sort.length >= Math.min(10, fields.length)}
                          onClick={() => {
                            const next = fields.find(
                              (f) => !draft.sort.some((s) => s.field === f.name),
                            );
                            if (next)
                              setDraft({
                                ...draft,
                                sort: [...draft.sort, { field: next.name, direction: "ASC" }],
                              });
                          }}
                        >
                          <PlusIcon />
                          <T>Add sort</T>
                        </Button>
                      </div>
                      {draft.sort.map(({ field, direction }, i) => (
                        <div key={field} className="flex items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <FieldSelect
                              label={gt`Sort by`}
                              fields={fields.filter(
                                (f) => !draft.sort.some((s, j) => j !== i && s.field === f.name),
                              )}
                              required
                              value={field}
                              onChange={(name) => {
                                if (name)
                                  setDraft({
                                    ...draft,
                                    sort: draft.sort.with(i, { field: name, direction }),
                                  });
                              }}
                            />
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                sort: draft.sort.with(i, {
                                  field,
                                  direction: direction === "ASC" ? "DESC" : "ASC",
                                }),
                              })
                            }
                          >
                            {direction === "ASC" ? <ArrowUpIcon /> : <ArrowDownIcon />}
                            {direction === "ASC" ? gt`Ascending` : gt`Descending`}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={gt`Remove sort`}
                            onClick={() =>
                              setDraft({ ...draft, sort: draft.sort.filter((_, j) => j !== i) })
                            }
                          >
                            <XIcon />
                          </Button>
                        </div>
                      ))}
                    </div>
                    {draft.layout !== "roadmap" && (
                      <fieldset className="min-w-0 border-t border-border/60 pt-3">
                        <legend className="pr-2">
                          <T>Visible fields</T>
                        </legend>
                        <div className="max-h-48 overflow-y-auto overscroll-contain">
                          {options.map((name) => {
                            const index = ordered.indexOf(name);
                            return (
                              <div key={name} className="flex min-h-8 items-center gap-1">
                                <label className="flex min-w-0 flex-1 items-center gap-2">
                                  <Checkbox
                                    checked={index > 0}
                                    onCheckedChange={(checked) =>
                                      setDraft({
                                        ...draft,
                                        fields: checked
                                          ? [...ordered, name]
                                          : ordered.filter((f) => f !== name),
                                      })
                                    }
                                  />
                                  <span className="truncate">{name}</span>
                                </label>
                                {index > 0 && (
                                  <>
                                    <Button
                                      size="icon-xs"
                                      variant="ghost"
                                      disabled={index === 1}
                                      aria-label={gt`Move up`}
                                      onClick={() => reorder(index, -1)}
                                    >
                                      <ArrowUpIcon />
                                    </Button>
                                    <Button
                                      size="icon-xs"
                                      variant="ghost"
                                      disabled={index === ordered.length - 1}
                                      aria-label={gt`Move down`}
                                      onClick={() => reorder(index, 1)}
                                    >
                                      <ArrowDownIcon />
                                    </Button>
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </fieldset>
                    )}
                  </>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={busy} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          {action === "edit" && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                onApply({
                  ...draft,
                  id: original.id,
                  name: original.name,
                  filter: draft.filter.trim(),
                })
              }
            >
              <T>Apply</T>
            </Button>
          )}
          <Button
            variant={deleting ? "destructive" : "default"}
            size="sm"
            disabled={!allowed || busy || !draft.name.trim()}
            onClick={() => void update()}
          >
            {deleting
              ? gt`Delete view`
              : action === "new"
                ? gt`Create view`
                : creating
                  ? gt`Save a copy`
                  : gt`Save changes`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
