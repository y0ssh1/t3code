import { boardVisibleFields, type BoardGroup } from "@t3tools/shared/boardViews";
import type { BoardField, BoardViewSpec, BotProjectItem } from "@t3tools/contracts";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { FieldValue, GroupLabel, ItemButton, ItemTitle, groupOffsets } from "./BoardCells";

function width(field: BoardField) {
  switch (field.dataType) {
    case "TITLE":
      return "clamp(12rem, 34cqw, 32rem)";
    case "TEXT":
    case "PARENT_ISSUE":
      return "minmax(16rem, 2fr)";
    case "ASSIGNEES":
    case "SINGLE_SELECT":
      return "minmax(10rem, 1fr)";
    default:
      return "minmax(9rem, 1fr)";
  }
}

export function BoardTable({
  view,
  fields,
  groups,
  hasFinding,
  onOpen,
  onChange,
}: {
  view: BoardViewSpec;
  fields: readonly BoardField[];
  groups: readonly BoardGroup[];
  hasFinding: (item: BotProjectItem) => boolean;
  onOpen: (item: BotProjectItem) => void;
  onChange: (next: BoardViewSpec) => void;
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string | null>>(new Set());
  const columns = boardVisibleFields(view, fields);
  const sizing = { gridTemplateColumns: columns.length > 1 ? columns.map(width).join(" ") : "1fr" };
  const offsets = groupOffsets(groups);
  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain rounded-lg border border-border/80">
      <div className="w-max min-w-full text-sm">
        <div
          className="sticky top-0 z-20 grid h-9 border-b border-border bg-background text-xs font-medium text-muted-foreground"
          style={sizing}
        >
          {columns.map((field, i) => {
            const sort = view.sort.find((s) => s.field === field.name);
            return (
              <button
                type="button"
                key={field.name}
                onClick={() => {
                  const rest = view.sort.filter((s) => s.field !== field.name);
                  onChange({
                    ...view,
                    sort:
                      sort?.direction === "DESC"
                        ? rest
                        : [
                            { field: field.name, direction: sort ? "DESC" : "ASC" } as const,
                            ...rest,
                          ].slice(0, 10),
                  });
                }}
                className={cn(
                  "flex min-w-0 cursor-pointer items-center gap-2 border-r border-border/60 px-3 text-left last:border-r-0 hover:bg-muted hover:text-foreground",
                  i === 0 && "sticky left-0 z-10 bg-background @md/boards:pl-12",
                )}
              >
                <span className="truncate">{field.name}</span>
                {sort &&
                  (sort.direction === "ASC" ? (
                    <ArrowUpIcon className="size-3.5" />
                  ) : (
                    <ArrowDownIcon className="size-3.5" />
                  ))}
              </button>
            );
          })}
        </div>
        {groups.map((group, groupIndex) => {
          const hidden = collapsed.has(group.name);
          return (
            <section key={group.name ?? ""}>
              {view.groupBy && (
                <div className="h-11 border-b border-border/80 bg-muted/35">
                  <button
                    type="button"
                    aria-expanded={!hidden}
                    onClick={() => {
                      const next = new Set(collapsed);
                      if (hidden) next.delete(group.name);
                      else next.add(group.name);
                      setCollapsed(next);
                    }}
                    className="sticky left-0 block h-full max-w-[90cqw] cursor-pointer text-left hover:bg-accent/60"
                  >
                    <GroupLabel group={group} field={view.groupBy} collapsed={hidden} />
                  </button>
                </div>
              )}
              {!hidden &&
                group.items.map((item, i) => (
                  <ItemButton
                    key={item.id}
                    onClick={() => onOpen(item)}
                    style={sizing}
                    item={item}
                    fields={fields}
                    className="group grid h-10.5 w-full cursor-pointer border-b border-border/60 text-left hover:bg-muted/45 focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  >
                    {columns.map((field, j) =>
                      j === 0 ? (
                        <span
                          key={field.name}
                          className="sticky left-0 z-10 min-w-0 border-r border-border bg-background group-hover:bg-muted"
                        >
                          <ItemTitle
                            item={item}
                            number={offsets[groupIndex]! + i + 1}
                            attention={hasFinding(item)}
                          />
                        </span>
                      ) : (
                        <span
                          key={field.name}
                          className="flex min-w-0 items-center overflow-hidden border-r border-border/60 px-3 text-sm last:border-r-0"
                        >
                          <FieldValue item={item} field={field} />
                        </span>
                      ),
                    )}
                  </ItemButton>
                ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
