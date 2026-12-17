import {
  boardGroups,
  boardValues,
  boardVisibleFields,
  type BoardGroup,
} from "@t3tools/shared/boardViews";
import type { BoardField, BoardViewSpec, BotProjectItem } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { BotIcon, ListChecksIcon, MessageSquareIcon } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { FieldValue, GroupDot, GroupLabel, ItemIcon } from "./BoardCells";

export function BoardKanban({
  view,
  fields,
  groups,
  writable,
  hasFinding,
  onOpen,
  onMove,
}: {
  view: BoardViewSpec;
  fields: readonly BoardField[];
  groups: readonly BoardGroup[];
  writable: boolean;
  hasFinding: (item: BotProjectItem) => boolean;
  onOpen: (item: BotProjectItem) => void;
  onMove: (item: BotProjectItem, status: string | null) => void;
}) {
  const gt = useGT();
  const dragging = useRef<BotProjectItem | null>(null);
  const [hover, setHover] = useState<string>();
  const columnField = view.columns ?? "Status";
  const columns = boardGroups(
    groups.flatMap((g) => g.items),
    fields,
    columnField,
    true,
  );
  const visible = boardVisibleFields(view, fields).filter(
    (f) => f.name !== "Title" && f.name !== columnField,
  );
  const editable = writable && columnField === "Status";
  const sizing = { gridTemplateColumns: `repeat(${columns.length}, minmax(17rem, 1fr))` };
  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain pb-2">
      <div className="min-w-full space-y-2" style={{ width: `${columns.length * 18}rem` }}>
        <div className="sticky top-0 z-10 grid gap-3 bg-background" style={sizing}>
          {columns.map(({ name, color, items }) => (
            <h3
              key={name ?? ""}
              className="flex h-10 min-w-0 items-center gap-2 rounded-lg border border-border/80 bg-muted/45 px-3 text-sm font-medium"
            >
              <GroupDot color={color} />
              <span className="truncate">{name ?? gt`No ${{ field: columnField }}`}</span>
              <span className="rounded-full bg-background/70 px-1.5 text-xs text-muted-foreground tabular-nums">
                {items.length}
              </span>
            </h3>
          ))}
        </div>
        {groups.map((group) => {
          const children = view.groupBy
            ? new Map(
                boardGroups(group.items, fields, columnField).map((cell) => [
                  cell.name,
                  cell.items,
                ]),
              )
            : null;
          const row = (
            <div style={sizing} className="grid gap-3">
              {columns.map(({ name, items }) => {
                const key = JSON.stringify([group.name, name]);
                return (
                  <ol
                    key={key}
                    className={cn(
                      "min-h-24 min-w-0 space-y-2 rounded-lg border border-border/60 bg-muted/30 p-2",
                      hover === key && "ring-2 ring-primary/70 ring-inset",
                    )}
                    onDragOver={(event) => {
                      if (!editable || !dragging.current || dragging.current.status === name)
                        return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      setHover(key);
                    }}
                    onDragLeave={(event) => {
                      if (!(
                        event.relatedTarget instanceof Node &&
                        event.currentTarget.contains(event.relatedTarget)
                      ))
                        setHover(undefined);
                    }}
                    onDrop={(event) => {
                      const item = dragging.current;
                      if (!editable || !item || item.status === name) return;
                      event.preventDefault();
                      dragging.current = null;
                      setHover(undefined);
                      onMove(item, name);
                    }}
                  >
                    {(children ? (children.get(name) ?? []) : items).map((item) => {
                      const preview = item.preview;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            draggable={editable}
                            onDragStart={(e) => {
                              if (!editable) return;
                              dragging.current = item;
                              e.dataTransfer.effectAllowed = "move";
                              e.dataTransfer.setData("text/plain", item.title);
                            }}
                            onDragEnd={() => {
                              dragging.current = null;
                              setHover(undefined);
                            }}
                            onClick={() => onOpen(item)}
                            className="block w-full cursor-pointer space-y-2 rounded-lg border border-border bg-background p-3 text-left text-sm shadow-xs hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                          >
                            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <ItemIcon item={item} />
                              {item.issue ? (
                                <>
                                  <span className="truncate">{item.issue.repository}</span>
                                  <span className="shrink-0">#{item.issue.number}</span>
                                </>
                              ) : (
                                <T>Draft</T>
                              )}
                              <span className="ml-auto flex items-center gap-1">
                                {hasFinding(item) && (
                                  <BotIcon
                                    aria-label={gt`Needs attention`}
                                    className="size-3.5 text-warning"
                                  />
                                )}
                                {!!preview?.comments && (
                                  <>
                                    <MessageSquareIcon className="size-3.5" />
                                    {preview.comments}
                                  </>
                                )}
                                {!!preview?.total && (
                                  <>
                                    <ListChecksIcon className="size-3.5" />
                                    {preview.completed}/{preview.total}
                                  </>
                                )}
                              </span>
                            </span>
                            <span className="block font-medium wrap-anywhere">{item.title}</span>
                            {preview?.summary && preview.summary !== item.title && (
                              <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
                                {preview.summary}
                              </span>
                            )}
                            {visible
                              .filter((field) => boardValues(item, field.name).length > 0)
                              .map((field) => (
                                <span
                                  key={field.name}
                                  className="flex min-w-0 items-baseline gap-2 text-xs"
                                >
                                  <span className="max-w-24 shrink-0 truncate text-muted-foreground">
                                    {field.name}
                                  </span>
                                  <span className="line-clamp-3 min-w-0">
                                    <FieldValue item={item} field={field} expanded />
                                  </span>
                                </span>
                              ))}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                );
              })}
            </div>
          );
          return view.groupBy ? (
            <details key={group.name ?? ""} open className="group">
              <summary className="sticky left-0 mb-2 h-10 w-fit max-w-[90cqw] cursor-pointer list-none [&_svg]:-rotate-90 group-open:[&_svg]:rotate-0">
                <GroupLabel group={group} field={view.groupBy} collapsed={false} />
              </summary>
              {row}
            </details>
          ) : (
            row
          );
        })}
      </div>
    </div>
  );
}
