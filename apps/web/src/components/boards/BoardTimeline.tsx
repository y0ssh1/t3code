import {
  boardCalendarDate,
  boardDay,
  boardSchedule,
  boardTimeWindow,
  type BoardTimeScale,
} from "@t3tools/client-runtime/state/boards";
import type { BotProjectItem } from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import {
  BotIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleDashedIcon,
  ListChecksIcon,
} from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

type Scheduled = ReturnType<typeof boardSchedule>[number];

export function BoardTimeline({
  items,
  today,
  colorFor,
  hasFinding,
  onOpen,
}: {
  items: readonly BotProjectItem[];
  today: string;
  colorFor: (item: BotProjectItem) => string;
  hasFinding: (item: BotProjectItem) => boolean;
  onOpen: (item: BotProjectItem) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [scale, setScale] = useState<BoardTimeScale>("weeks");
  const [offset, setOffset] = useState(0);
  const rows = boardSchedule(items);
  const now = boardDay(today)!;
  const { start, end, ticks, focus } = boardTimeWindow(rows, now, scale, offset);
  const firstUnscheduled = rows.findIndex((r) => r.from === null);
  const visible = rows.length > 0 && firstUnscheduled !== 0;
  const span = end - start;
  const days = scale === "days";
  const months = scale === "all" && span > 84;
  const range = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const tick = new Intl.DateTimeFormat(locale, {
    ...(months
      ? ({ month: "short" } as const)
      : days
        ? ({ day: "numeric" } as const)
        : ({ month: "numeric", day: "numeric" } as const)),
    timeZone: "UTC",
  });
  const short = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const percent = (day: number) => ((day - start) / span) * 100;
  const grid = `linear-gradient(to right, ${ticks
    .map((day) => {
      const x = percent(day);
      return `transparent ${x}%, var(--border) ${x}% calc(${x}% + 1px), transparent calc(${x}% + 1px)`;
    })
    .join(", ")})`;
  const showToday = now >= start && now < end;
  const move = (direction: number) => setOffset(offset + direction * span);
  const changeScale = (value: string | undefined) => {
    if (value === "days" || value === "weeks" || value === "all") {
      if (value === "all") setOffset(0);
      setScale(value);
    }
  };
  const year = boardCalendarDate(now).getUTCFullYear();
  const dateLabel = ({ item, from, to, reversed }: Scheduled) => {
    if (reversed) return gt`Start is after the review date`;
    if (from === null || to === null) return gt`Unscheduled`;
    const first = boardCalendarDate(from);
    const last = boardCalendarDate(to);
    const format =
      first.getUTCFullYear() === year && last.getUTCFullYear() === year ? short : range;
    if (!item.start) return gt`Review ${{ date: format.format(last) }}`;
    if (!item.target) return gt`Start ${{ date: format.format(first) }}`;
    return format.formatRange(first, last);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {visible && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (scale === "all") setScale("weeks");
                setOffset(now - focus);
              }}
            >
              <T>Today</T>
            </Button>
            {scale !== "all" && (
              <>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt`Previous period`}
                  onClick={() => move(-1)}
                >
                  <ChevronLeftIcon />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt`Next period`}
                  onClick={() => move(1)}
                >
                  <ChevronRightIcon />
                </Button>
              </>
            )}
            <span className="text-sm font-medium tabular-nums" aria-live="polite">
              {range.formatRange(boardCalendarDate(start), boardCalendarDate(end - 1))}
            </span>
          </div>
          <ToggleGroup
            aria-label={gt`Time scale`}
            value={[scale]}
            onValueChange={([v]) => changeScale(v)}
          >
            <Toggle value="days">
              <T>Days</T>
            </Toggle>
            <Toggle value="weeks">
              <T>Weeks</T>
            </Toggle>
            <Toggle value="all">
              <T>All dates</T>
            </Toggle>
          </ToggleGroup>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-xl border border-border/80 [--labels:clamp(17rem,38%,28rem)]">
        {visible && (
          <div className="sticky top-0 z-10 flex items-center border-b bg-background text-xs text-muted-foreground">
            <div className="hidden w-(--labels) shrink-0 items-center justify-between gap-1 px-3 @2xl/boards:flex">
              <span className="font-medium text-foreground">
                <T>Project items</T> · {items.length}
              </span>
              <span className="flex items-center gap-2">
                <span className="size-2 rotate-45 rounded-xs bg-muted-foreground" />
                {gt({ context: "project timeline marker" })`Review date`}
              </span>
            </div>
            <div className="relative h-10 min-w-0 flex-1 tabular-nums">
              {ticks.map((day, i) => {
                const next = ticks[i + 1] ?? end;
                const active = now >= day && now < next;
                return (
                  <span
                    key={day}
                    className={cn(
                      "absolute inset-y-0 flex items-center justify-center overflow-hidden border-l border-border/65 text-xs whitespace-nowrap",
                      active && "bg-primary/5 font-medium text-foreground",
                    )}
                    style={{ left: `${percent(day)}%`, width: `${percent(next) - percent(day)}%` }}
                    aria-label={range.format(boardCalendarDate(day))}
                  >
                    <span className={cn(ticks.length > 8 && i % 2 && "hidden @4xl/boards:inline")}>
                      {tick.format(boardCalendarDate(day))}
                    </span>
                  </span>
                );
              })}
              {showToday && (
                <span
                  className="absolute bottom-0 size-2 -translate-x-1/2 translate-y-1/2 rounded-full bg-primary"
                  style={{ left: `${percent(now + 0.5)}%` }}
                  aria-label={gt`Today`}
                />
              )}
            </div>
          </div>
        )}
        {rows.map((row, index) => {
          const { item, from, to } = row;
          const color = colorFor(item);
          const info = item.preview;
          const dates = dateLabel(row);
          const outside = from !== null && to !== null && (to < start || from >= end);
          const details = [
            item.issue ? `#${item.issue.number}` : gt`Draft`,
            item.status ?? gt`No status`,
            info?.epic,
            info?.assignees.length
              ? info.assignees.map((name) => "@" + name).join(", ")
              : item.candidate && gt`Candidate ${{ name: item.candidate }}`,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <div key={item.id}>
              {index === firstUnscheduled && (
                <h3 className="border-y bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground">
                  <T>Unscheduled</T> · {rows.length - index}
                </h3>
              )}
              <button
                type="button"
                className="group flex w-full cursor-pointer flex-col border-b border-border/55 text-left hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none @2xl/boards:flex-row"
                onClick={() => onOpen(item)}
              >
                <span
                  className={cn(
                    "flex min-w-0 flex-col gap-1 px-3 py-2.5",
                    from !== null && "shrink-0 @2xl/boards:w-(--labels)",
                  )}
                >
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className={cn("size-2 shrink-0 rounded-full", color)} />
                    <span className="min-w-0 truncate">{details}</span>
                    {hasFinding(item) && (
                      <BotIcon
                        aria-label={gt`Needs attention`}
                        className="size-3.5 shrink-0 text-primary"
                      />
                    )}
                    {!!info?.total && (
                      <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-2xs tabular-nums">
                        <ListChecksIcon className="size-3.5" />
                        {info.completed}/{info.total}
                      </span>
                    )}
                  </span>
                  <span
                    className={cn(
                      "line-clamp-2 text-sm leading-snug font-medium wrap-anywhere",
                      item.issue?.closed && "text-muted-foreground",
                    )}
                  >
                    {item.title}
                  </span>
                  {info?.summary && (
                    <span className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">
                      {info.summary}
                    </span>
                  )}
                  {info?.nextTask && (
                    <span className="flex items-center gap-1.5 text-xs text-foreground/80">
                      <CircleDashedIcon className="size-3.5 shrink-0" />
                      <span className="shrink-0 font-medium">
                        <T>Next task</T>
                      </span>
                      <span className="truncate">{info.nextTask}</span>
                    </span>
                  )}
                </span>
                {from !== null && to !== null && (
                  <span className="relative min-h-12 min-w-0 flex-1 overflow-hidden @max-2xl/boards:border-t @max-2xl/boards:border-dashed @max-2xl/boards:border-border/50">
                    <span
                      aria-hidden
                      className="absolute inset-0 opacity-60"
                      style={{ backgroundImage: grid }}
                    />
                    {showToday && (
                      <span
                        aria-hidden
                        className="absolute inset-y-0 w-px bg-primary/55"
                        style={{ left: `${percent(now + 0.5)}%` }}
                      />
                    )}
                    {outside ? (
                      <span
                        className={cn(
                          "absolute inset-y-0 inline-flex items-center gap-1 px-2 text-xs text-muted-foreground",
                          to < start ? "left-0" : "right-0",
                        )}
                      >
                        {to < start && <ChevronLeftIcon className="size-3.5" />}
                        {dates}
                        {from >= end && <ChevronRightIcon className="size-3.5" />}
                      </span>
                    ) : (
                      <TimeMark row={row} start={start} end={end} color={color} dates={dates} />
                    )}
                  </span>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimeMark({
  row,
  start,
  end,
  color,
  dates,
}: {
  row: Scheduled;
  start: number;
  end: number;
  color: string;
  dates: string;
}) {
  const { from, to, item, reversed } = row;
  if (from === null || to === null) return null;
  const left = Math.max(0, ((from - start) / (end - start)) * 100);
  const right = Math.min(100, ((to + 1 - start) / (end - start)) * 100);
  const center = (left + right) / 2;
  const bar = item.start && item.target && !reversed && to > from;
  const labelOnLeft = center > 50;
  return (
    <>
      {bar ? (
        <span
          aria-hidden
          className={cn(
            "absolute top-1/2 h-3 -translate-y-1/2 rounded-full opacity-80 group-hover:opacity-100 @max-2xl/boards:top-8",
            color,
            from < start && "rounded-l-none",
            to >= end && "rounded-r-none",
          )}
          style={{ left: `${left}%`, width: `${right - left}%` }}
        />
      ) : (
        <span
          aria-hidden
          className={cn(
            "absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 ring-2 ring-background",
            color,
            item.target ? "rotate-45 rounded-xs" : "rounded-full",
          )}
          style={{ left: `clamp(9px, ${center}%, 100% - 9px)` }}
        />
      )}
      <span
        className={cn(
          "absolute flex max-w-[calc(100%-1rem)] items-center gap-1 text-xs whitespace-nowrap tabular-nums",
          bar
            ? "top-[calc(50%+10px)] -translate-x-1/2 @max-2xl/boards:top-1"
            : "top-1/2 -translate-y-1/2",
          reversed ? "text-warning" : "text-muted-foreground group-hover:text-foreground",
        )}
        style={
          bar
            ? { left: `clamp(6rem, ${center}%, 100% - 6rem)` }
            : labelOnLeft
              ? { right: `calc(${100 - center}% + 14px)` }
              : { left: `calc(${center}% + 14px)` }
        }
      >
        {reversed && <CircleAlertIcon className="size-3.5 shrink-0" />}
        <span className="truncate">{dates}</span>
      </span>
    </>
  );
}
