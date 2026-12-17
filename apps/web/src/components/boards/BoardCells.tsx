import { boardCalendarDate, boardDay } from "@t3tools/client-runtime/state/boards";
import { boardValues, type BoardGroup } from "@t3tools/shared/boardViews";
import type { BoardField, BotProjectItem } from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import {
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
} from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const colors: Readonly<Record<string, string>> = {
  BLUE: "text-blue-500",
  GREEN: "text-emerald-500",
  YELLOW: "text-amber-500",
  ORANGE: "text-orange-500",
  RED: "text-red-500",
  PINK: "text-pink-500",
  PURPLE: "text-violet-500",
};

export function GroupDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-3.5 shrink-0 rounded-full border-2 border-current bg-current/10",
        colors[color] ?? "text-muted-foreground",
      )}
    />
  );
}

export function ItemIcon({ item }: { item: BotProjectItem }) {
  const gt = useGT();
  const issue = item.issue;
  const Icon = !issue ? CircleDashedIcon : issue.closed ? CircleCheckIcon : CircleDotIcon;
  return (
    <Icon
      aria-label={!issue ? gt`Draft` : issue.closed ? gt`Closed` : gt`Open`}
      className={cn(
        "size-4 shrink-0",
        !issue ? "text-muted-foreground" : issue.closed ? "text-muted-foreground" : "text-success",
      )}
    />
  );
}

export function ItemTitle({
  item,
  number,
  attention,
}: {
  item: BotProjectItem;
  number: number;
  attention: boolean;
}) {
  const gt = useGT();
  return (
    <span className="flex h-full min-w-0 items-center gap-2 px-3 text-sm">
      <span className="w-6 shrink-0 pr-1 text-right text-xs text-muted-foreground tabular-nums @max-md/boards:hidden">
        {number}
      </span>
      <ItemIcon item={item} />
      <span className={cn("min-w-0 flex-1 truncate", !item.issue && "text-muted-foreground")}>
        {item.title}
      </span>
      {attention && (
        <BotIcon aria-label={gt`Needs attention`} className="size-3.5 shrink-0 text-warning" />
      )}
      {item.issue && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          #{item.issue.number}
        </span>
      )}
    </span>
  );
}

export function GroupLabel({
  group,
  field,
  collapsed,
}: {
  group: BoardGroup;
  field: string;
  collapsed: boolean;
}) {
  const gt = useGT();
  const Icon = collapsed ? ChevronRightIcon : ChevronDownIcon;
  return (
    <span className="flex h-full min-w-0 items-center gap-2 px-3 text-sm font-semibold">
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <GroupDot color={group.color} />
      <SharedTooltipTrigger
        render={<span className="truncate" />}
        label={group.name}
        disabled={!group.name}
      >
        {group.name ?? gt`No ${{ field }}`}
      </SharedTooltipTrigger>
      <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground tabular-nums">
        {group.items.length}
      </span>
    </span>
  );
}

export function groupOffsets(groups: readonly BoardGroup[]) {
  const offsets = [0];
  for (const group of groups) offsets.push(offsets[offsets.length - 1]! + group.items.length);
  return offsets;
}

type HintProps = {
  item: BotProjectItem;
  fields: readonly BoardField[];
  period?: string | undefined;
};

export function ItemButton({
  item,
  fields,
  period,
  children,
  ...props
}: ComponentProps<"button"> & HintProps) {
  return (
    <SharedTooltipTrigger
      render={<button type="button" {...props} />}
      label={<ItemHint item={item} fields={fields} period={period} />}
    >
      {children}
    </SharedTooltipTrigger>
  );
}

function isDetail(field: BoardField) {
  return field.dataType === "DATE" || field.dataType === "TEXT";
}

function ItemHint({ item, fields, period }: HintProps) {
  const { preview } = item;
  const details = fields
    .filter(
      (field) => isDetail(field) && preview?.values && Object.hasOwn(preview.values, field.name),
    )
    .slice(0, 3);
  const assignees = preview?.assignees.map((name) => "@" + name).join(", ");
  const meta = [period, assignees].filter(Boolean).join(" · ");
  return (
    <div className="space-y-1.5 py-1 text-left leading-relaxed wrap-anywhere">
      <p className="line-clamp-3 font-semibold">{item.title}</p>
      {meta && <p className="text-muted-foreground">{meta}</p>}
      {preview?.summary && preview.summary !== item.title && (
        <p className="line-clamp-3">{preview.summary}</p>
      )}
      {details.map((field) => (
        <p key={field.name} className="line-clamp-3">
          <span className="mr-2 font-medium text-muted-foreground">{field.name}</span>
          <FieldValue item={item} field={field} expanded />
        </p>
      ))}
      {preview?.nextTask && (
        <p className="line-clamp-3 border-t border-border pt-1.5">☐ {preview.nextTask}</p>
      )}
    </div>
  );
}

export function FieldValue({
  item,
  field,
  expanded = false,
}: {
  item: BotProjectItem;
  field: BoardField;
  expanded?: boolean;
}) {
  const locale = useLocale();
  const values = boardValues(item, field.name);
  if (!values.length) return null;
  const first = values[0]!;
  const day = field.dataType === "DATE" ? boardDay(first) : null;
  const text =
    day === null
      ? values.map((v) => (field.name === "Assignees" ? "@" + v : v)).join(", ")
      : boardCalendarDate(day).toLocaleDateString(locale, {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        });
  if (field.dataType === "SUB_ISSUES_PROGRESS") {
    const [done, total] = first.split("/").map(Number);
    if (total && done != null)
      return (
        <span className="inline-flex items-center gap-2 text-xs tabular-nums">
          <progress
            aria-label={field.name}
            max={total}
            value={done}
            className="h-1.5 w-16 overflow-hidden rounded-full accent-primary"
          />
          {first}
        </span>
      );
  }
  if (field.options?.length)
    return (
      <span
        className={cn(
          "flex min-w-0 items-center gap-1",
          expanded ? "flex-wrap" : "overflow-hidden",
        )}
      >
        {values.map((value) => {
          const color = field.options?.find((o) => o.name === value)?.color;
          return (
            <span
              key={value}
              className={cn(
                "inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full bg-current/10 px-2 py-0.5 text-xs font-medium",
                colors[color ?? ""] ?? "text-muted-foreground",
              )}
            >
              <span className="size-2 shrink-0 rounded-full bg-current" />
              <span className="truncate text-foreground">{value}</span>
            </span>
          );
        })}
      </span>
    );
  return (
    <span
      className={cn(
        "min-w-0",
        expanded ? "wrap-anywhere" : "block truncate",
        day !== null && "tabular-nums",
      )}
    >
      {text}
    </span>
  );
}

export function ExtraFields({
  item,
  fields,
}: {
  item: BotProjectItem;
  fields: readonly BoardField[];
}) {
  const extras = fields.filter(
    (field) =>
      item.preview?.values &&
      Object.hasOwn(item.preview.values, field.name) &&
      boardValues(item, field.name).length,
  );
  if (!extras.length) return null;
  return (
    <details className="text-sm" open={extras.length <= 6 && extras.some(isDetail)}>
      <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
        <T>Project fields</T> · {extras.length}
      </summary>
      <dl className="mt-3 grid grid-cols-[minmax(6rem,30%)_minmax(0,1fr)] gap-2">
        {extras.map((field) => (
          <div key={field.name} className="contents">
            <dt className="text-muted-foreground wrap-anywhere">{field.name}</dt>
            <dd>
              <FieldValue item={item} field={field} expanded />
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
