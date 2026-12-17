import {
  boardCalendarDate,
  boardDate,
  boardDateFields,
  boardDay,
  boardTimeWindow,
} from "@t3tools/client-runtime/state/boards";
import { type BoardGroup } from "@t3tools/shared/boardViews";
import {
  BoardZoom,
  type BoardField,
  type BoardViewSpec,
  type BotProjectItem,
} from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleDotIcon,
  MilestoneIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { GroupLabel, ItemButton, ItemIcon, ItemTitle, groupOffsets } from "./BoardCells";
import { DateFields } from "./BoardViewEditor";

export function BoardTimeline({
  view,
  fields,
  groups,
  today,
  hasFinding,
  onOpen,
  onChange,
}: {
  view: BoardViewSpec;
  fields: readonly BoardField[];
  groups: readonly BoardGroup[];
  today: string;
  hasFinding: (item: BotProjectItem) => boolean;
  onOpen: (item: BotProjectItem) => void;
  onChange: (view: BoardViewSpec) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const scroll = useRef<HTMLDivElement>(null);
  const titles = useRef<HTMLDivElement>(null);
  const now = boardDay(today)!;
  const [anchor, setAnchor] = useState<number>();
  const { start: fromField, end: toField } = boardDateFields(view, fields);
  const zoom = view.zoom ?? "quarter";
  const labels = { month: gt`Month`, quarter: gt`Quarter`, year: gt`Year`, all: gt`All dates` };
  const fit = zoom === "all";
  const [availableWidth, setAvailableWidth] = useState(720);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fit the calendar to the actual space left by the frozen title column.
  useLayoutEffect(() => {
    const pane = scroll.current;
    const column = titles.current;
    if (!fit || !pane || !column) return;
    const measure = () => setAvailableWidth(Math.max(1, pane.clientWidth - column.offsetWidth));
    measure();
    return observeResize([pane, column], measure);
  }, [fit]);
  const markers = view.markers !== false;
  const iterations = fields.find((f) => f.iterations?.length)?.iterations;
  const sprints = markers && zoom !== "year" && !fit ? iterations : undefined;
  const dates = groups.map((group) => {
    const rows = group.items.map((item) => {
      const from = boardDate(item, fromField, false);
      const to = boardDate(item, toField, true);
      const reversed = from !== null && to !== null && from > to;
      return { item, from: reversed ? to : (from ?? to), to: to ?? from, reversed };
    });
    const dated = rows.filter((row) => row.from !== null && row.to !== null);
    const first = dated.length ? Math.min(...dated.map((r) => r.from!)) : null;
    const last = dated.length ? Math.max(...dated.map((r) => r.to!)) : null;
    return { group, rows, first, last };
  });
  const { start, end, focus, months, ticks, monthly, step } = boardTimeWindow(
    dates.map(({ first, last }) => ({ from: first, to: last })),
    now,
    zoom,
    anchor,
  );
  const scale = fit ? availableWidth / (end - start) : { month: 38, quarter: 17, year: 4 }[zoom];
  const width = (end - start) * scale;
  const x = (day: number) => (day - start) * scale;
  const monthFormat = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const range = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const dateLabel = (from: number, to: number) =>
    range.formatRange(boardCalendarDate(from), boardCalendarDate(to));
  const grid = monthly
    ? `linear-gradient(to right, ${months.map((day) => `transparent ${x(day)}px, var(--border) ${x(day)}px ${x(day) + 1}px, transparent ${x(day) + 1}px`).join(", ")})`
    : `repeating-linear-gradient(to right,var(--border) 0 1px,transparent 1px ${step * scale}px)`;
  const center = (day: number) => {
    const pane = scroll.current;
    if (pane)
      pane.scrollLeft = x(day) - (pane.clientWidth - (titles.current?.clientWidth ?? 0)) * 0.32;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the focused date visible when the calendar grid changes scale.
  useLayoutEffect(() => {
    const pane = scroll.current;
    if (pane)
      pane.scrollLeft =
        (focus - start) * scale - (pane.clientWidth - (titles.current?.clientWidth ?? 0)) * 0.32;
  }, [focus, start, scale]);
  const move = (direction: number) => {
    const pane = scroll.current;
    if (!pane) return;
    const available = pane.clientWidth - (titles.current?.clientWidth ?? 0);
    const next = pane.scrollLeft + direction * available * 0.8;
    if (next >= 0 && next <= pane.scrollWidth - pane.clientWidth) pane.scrollLeft = next;
    else setAnchor(Math.round(start + (next + available * 0.32) / scale));
  };
  const sortedByStart = fromField && view.sort[0]?.field === fromField.name;
  const descending = sortedByStart && view.sort[0]?.direction === "DESC";
  const shown = (from: number | null, to: number | null) =>
    from !== null && to !== null && to >= start && from < end;
  const bar = (from: number, to: number) => ({
    left: Math.max(0, x(from)),
    width: Math.max(4, Math.min(width, x(to + 1)) - Math.max(0, x(from))),
  });
  const offsets = groupOffsets(groups);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 pb-2">
        {iterations?.length && zoom !== "year" && !fit ? (
          <Button
            size="xs"
            variant={markers ? "ghost" : "ghost-muted"}
            aria-pressed={markers}
            onClick={() => onChange({ ...view, markers: !markers })}
          >
            <MilestoneIcon />
            <T>Markers</T>
          </Button>
        ) : null}
        {fromField && (
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              const rest = view.sort.filter((s) => s.field !== fromField.name);
              onChange({
                ...view,
                sort: descending
                  ? rest
                  : [
                      { field: fromField.name, direction: sortedByStart ? "DESC" : "ASC" } as const,
                      ...rest,
                    ].slice(0, 10),
              });
            }}
          >
            {sortedByStart && (descending ? <ArrowDownIcon /> : <ArrowUpIcon />)}
            {fromField.name}
          </Button>
        )}
        <Popover>
          <PopoverTrigger render={<Button size="xs" variant="ghost-muted" />}>
            <CalendarDaysIcon />
            <T>Date fields</T>
          </PopoverTrigger>
          <PopoverPopup align="end">
            <div className="w-64 max-w-full">
              <DateFields view={view} fields={fields} change={onChange} />
            </div>
          </PopoverPopup>
        </Popover>
        <Select
          value={zoom}
          onValueChange={(value) => {
            if (value) onChange({ ...view, zoom: value });
          }}
        >
          <SelectTrigger variant="ghost" size="sm" aria-label={gt`Time scale`}>
            <SelectValue>{labels[zoom]}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {BoardZoom.literals.map((z) => (
              <SelectItem key={z} value={z}>
                {labels[z]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            if (fit) onChange({ ...view, zoom: "quarter" });
            setAnchor(now);
            center(now);
          }}
        >
          <T>Today</T>
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          disabled={fit}
          onClick={() => move(-1)}
          aria-label={gt`Previous period`}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          disabled={fit}
          onClick={() => move(1)}
          aria-label={gt`Next period`}
        >
          <ChevronRightIcon />
        </Button>
      </div>
      <div
        ref={scroll}
        className="min-h-0 flex-1 overflow-auto overscroll-contain rounded-lg border border-border/80 [--titles:clamp(11rem,34cqw,32rem)] @max-sm/boards:[--titles:45cqw]"
      >
        <div
          className="relative isolate min-h-full bg-muted/25"
          style={{ width: `calc(var(--titles) + ${width}px)` }}
        >
          <div
            className="pointer-events-none absolute inset-y-0 right-0 left-(--titles) opacity-60"
            style={{ backgroundImage: grid }}
          />
          {now >= start && now < end && (
            <div
              className="pointer-events-none absolute inset-y-0 w-px bg-destructive/70"
              style={{ left: `calc(var(--titles) + ${x(now) + scale / 2}px)` }}
            />
          )}
          <div className="pointer-events-none absolute inset-0">
            <div className="sticky left-0 h-full w-(--titles) border-r border-border bg-background" />
          </div>
          <div className="sticky top-0 z-30 flex border-b-2 border-border bg-background">
            <div
              ref={titles}
              className="sticky left-0 z-20 flex w-(--titles) shrink-0 flex-col justify-end gap-1 border-r border-border bg-background px-3 py-2 text-xs text-muted-foreground after:absolute after:inset-x-0 after:top-full after:h-1 after:border-t-2 after:border-border after:bg-background"
            >
              <span className="truncate font-medium">{view.groupBy ?? gt`Title`}</span>
              <span className="truncate">
                {fromField?.name} {fromField && toField && "→"} {toField?.name}
              </span>
            </div>
            <div className="min-w-0 flex-1 text-xs text-muted-foreground tabular-nums">
              <div className="relative h-8">
                {months.map((day, i) => (
                  <div
                    key={day}
                    className="absolute inset-y-0 flex items-center overflow-clip px-2 whitespace-nowrap"
                    style={bar(day, (months[i + 1] ?? end) - 1)}
                  >
                    <span className="sticky left-[calc(var(--titles)+0.5rem)]">
                      {monthFormat.format(boardCalendarDate(day))}
                    </span>
                  </div>
                ))}
              </div>
              {sprints && (
                <div className="relative h-6">
                  {sprints.map((it) => {
                    const day = boardDay(it.startDate);
                    if (day === null || !shown(day, day + it.duration - 1)) return null;
                    return (
                      <span
                        key={it.startDate}
                        className="absolute truncate border-l border-border px-2 font-medium"
                        style={bar(day, day + it.duration - 1)}
                      >
                        {it.title}
                      </span>
                    );
                  })}
                </div>
              )}
              <div className="relative h-7">
                {ticks.map((day) => {
                  if (x(day) < 9 || x(day) > width - 9) return null;
                  const date = boardCalendarDate(day);
                  return (
                    <span
                      key={day}
                      className="absolute inset-y-0 flex -translate-x-1/2 items-center justify-center whitespace-nowrap after:absolute after:-bottom-1 after:size-1.5 after:rounded-full after:border after:border-muted-foreground after:bg-background"
                      style={{ left: x(day) }}
                    >
                      {monthly ? date.getUTCMonth() + 1 : date.getUTCDate()}
                    </span>
                  );
                })}
                {now >= start && now < end && (
                  <span
                    className="absolute -bottom-1 size-2 -translate-x-1/2 rounded-full bg-destructive"
                    aria-label={gt`Today`}
                    style={{ left: x(now) + scale / 2 }}
                  />
                )}
              </div>
            </div>
          </div>
          {dates.map(({ group, rows, first, last }, groupIndex) => {
            const entries = rows.map(({ item, from, to, reversed }, index) => {
              const label =
                from === null || to === null
                  ? gt`Unscheduled`
                  : reversed
                    ? gt`Start is after the review date`
                    : dateLabel(from, to);
              const account = item.preview?.assignees[0];
              const offscreen = from !== null && to !== null && !shown(from, to);
              const number = offsets[groupIndex]! + index + 1;
              return (
                <div
                  key={item.id}
                  className="group/row relative flex h-11 border-b border-border/70 hover:bg-muted/50"
                >
                  <ItemButton
                    onClick={() => onOpen(item)}
                    item={item}
                    fields={fields}
                    period={label}
                    className="sticky left-0 z-10 w-(--titles) shrink-0 cursor-pointer border-r border-border bg-background text-left group-hover/row:bg-muted"
                  >
                    <ItemTitle item={item} number={number} attention={hasFinding(item)} />
                  </ItemButton>
                  <div className={cn("relative flex-1", fit && "overflow-clip")}>
                    {from !== null && to !== null && !offscreen ? (
                      <ItemButton
                        onClick={() => onOpen(item)}
                        item={item}
                        fields={fields}
                        period={label}
                        className={cn(
                          "absolute top-1.5 flex h-8 cursor-pointer items-center rounded-md border border-foreground/20 bg-background text-left text-sm shadow-sm hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-ring",
                          from === to && "min-w-7",
                          reversed && "border-warning",
                        )}
                        style={bar(from, to)}
                      >
                        <span className="sticky left-[calc(var(--titles)+0.25rem)] inline-flex w-max max-w-[min(30rem,48cqw)] shrink-0 items-center gap-1.5 px-2 text-muted-foreground">
                          {reversed ? (
                            <CircleAlertIcon className="size-4 shrink-0 text-warning" />
                          ) : (
                            <ItemIcon item={item} />
                          )}
                          <span className="min-w-0 truncate">
                            {item.title}
                            {item.issue && " #" + item.issue.number}
                          </span>
                          {account && (
                            <span
                              aria-label={"@" + account}
                              className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/15 text-2xs font-medium text-primary"
                            >
                              {account.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                        </span>
                      </ItemButton>
                    ) : (
                      <div className="sticky left-[calc(var(--titles)+0.5rem)] flex h-full w-fit items-center">
                        {offscreen && from !== null ? (
                          <Button
                            variant="ghost-muted"
                            size="xs"
                            onClick={() => {
                              setAnchor(from);
                              center(from);
                            }}
                          >
                            {label}
                          </Button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpen(item)}
                            className="flex cursor-pointer items-center gap-1.5 px-1 text-xs text-muted-foreground hover:text-foreground"
                          >
                            <CircleDotIcon className="size-3" />
                            <T>Unscheduled</T>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            });
            if (!view.groupBy) return entries;
            return (
              <details
                key={group.name ?? ""}
                open
                className="group/section border-b-8 border-background"
              >
                <summary className="relative flex h-12 cursor-pointer list-none border-y border-border bg-muted/25 text-left">
                  <span className="sticky left-0 z-10 block w-(--titles) shrink-0 border-r border-border bg-background [&_svg]:-rotate-90 group-open/section:[&_svg]:rotate-0">
                    <GroupLabel group={group} field={view.groupBy} collapsed={false} />
                  </span>
                  <span className={cn("relative flex-1", fit && "overflow-clip")}>
                    {first !== null && last !== null && shown(first, last) && (
                      <SharedTooltipTrigger
                        label={dateLabel(first, last)}
                        render={
                          <span
                            className="absolute top-2 flex h-7 items-center rounded-full border-2 border-foreground/20 bg-background px-3 text-xs text-muted-foreground"
                            style={bar(first, last)}
                          />
                        }
                      >
                        <span className="sticky left-[calc(var(--titles)+0.5rem)] whitespace-nowrap">
                          {dateLabel(first, last)}
                        </span>
                      </SharedTooltipTrigger>
                    )}
                  </span>
                </summary>
                {entries}
              </details>
            );
          })}
        </div>
      </div>
    </div>
  );
}
