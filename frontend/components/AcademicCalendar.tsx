"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight, ChevronDown } from "lucide-react";
import clsx from "clsx";
import { calendarCategories, dayHighlightCategory } from "@/components/calendarCategories";
import { FilterPills, type FilterPillOption } from "@/components/FilterPills";
import {
  CALENDAR_MONTHS,
  type AcademicCategory,
  type AcademicEvent,
  type AcademicMonth,
} from "@/data/academicCalendar2027";
import { useAcademicToday } from "@/hooks/useAcademicToday";
import { calendarMonthFor, formatCalendarDate, formatEventDate, getCalendarMonth } from "@/lib/academicCalendar";

type Category = AcademicCategory | "all";
const filters: FilterPillOption<Category>[] = [
  { id: "all", label: "All" },
  { id: "exam", label: "Exams" },
  { id: "deadline", label: "Deadlines" },
  { id: "holiday", label: "Holidays" },
  { id: "break", label: "Breaks" },
  { id: "academic", label: "Academic" },
];

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const markerClass = "aspect-square w-2.5 min-w-0 rounded-full";
const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat("en-IN", {
  weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
});

function isInSemester(date: string) {
  return CALENDAR_MONTHS.some((month) => date.startsWith(month));
}

function initialDate(month: AcademicMonth, today: string) {
  return today.startsWith(month) ? today : `${month}-01`;
}

// Use UTC for date-only arithmetic so the grid is identical in every device time zone.
function keyboardDate(current: string, key: string): string | null {
  const date = new Date(current);
  const weekday = (date.getUTCDay() + 6) % 7;
  const offsets: Record<string, number> = {
    ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday,
  };

  if (key === "PageUp" || key === "PageDown") {
    const month = date.getUTCMonth() + (key === "PageUp" ? -1 : 1);
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), month + 1, 0)).getUTCDate();
    date.setUTCMonth(month, Math.min(date.getUTCDate(), lastDay));
  } else if (typeof offsets[key] === "number") {
    date.setUTCDate(date.getUTCDate() + offsets[key]);
  } else {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

function EventList({ events }: { events: readonly AcademicEvent[] }) {
  return (
    <ul className="divide-y divide-[var(--line-subtle)]">
      {events.map((event) => (
        <li key={event.id} className="py-4">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--ink-muted)]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink-body)]">
              <span aria-hidden="true" className={clsx("size-2 rounded-full", calendarCategories[event.category].dot)} />
              {calendarCategories[event.category].label}
            </span>
            <span>{formatEventDate(event)}</span>
            {event.tentative && (
              <span className="rounded-md bg-amber-400/10 px-2 py-0.5 font-semibold text-amber-300">Tentative</span>
            )}
          </div>
          <h3 className="mt-1.5 text-sm font-bold leading-5 text-[var(--ink-strong)]">{event.title}</h3>
          {event.note && <p className="mt-1 text-xs leading-5 text-[var(--ink-muted)]">{event.note}</p>}
        </li>
      ))}
    </ul>
  );
}

export function AcademicCalendar() {
  const today = useAcademicToday();
  const [cursor, setCursor] = useState(() => initialDate(calendarMonthFor(today), today));
  const [dayView, setDayView] = useState(false);
  const [category, setCategory] = useState<Category>("all");
  const month = calendarMonthFor(cursor);
  const monthIndex = CALENDAR_MONTHS.indexOf(month);
  const title = monthLabel.format(new Date(`${month}-01`));
  const { days, leadingDays, guidance } = useMemo(() => getCalendarMonth(month, category), [month, category]);

  // Ranges appear on every matching day but only once in the month agenda.
  const agenda = useMemo(() => {
    const entries = new Map<string, AcademicEvent>();
    for (const day of days) {
      for (const event of day.events) entries.set(event.id, event);
    }
    return Array.from(entries.values());
  }, [days]);
  const events = dayView ? days[Number(cursor.slice(-2)) - 1].events : agenda;
  const deadlines = guidance.filter((event) => event.rule === "before");
  const undated = guidance.filter((event) => !event.date);

  const cursorButton = useRef<HTMLButtonElement>(null);
  const focusAfterMove = useRef(false);
  useEffect(() => {
    if (focusAfterMove.current) {
      focusAfterMove.current = false;
      cursorButton.current?.focus();
    }
  }, [cursor]);

  function changeMonth(index: number) {
    const next = CALENDAR_MONTHS[index];
    if (!next) return;
    setCursor(initialDate(next, today));
    setDayView(false);
  }

  function handleDayKey(event: KeyboardEvent<HTMLButtonElement>, date: string) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape") {
      setDayView(false);
      return;
    }
    const next = keyboardDate(date, event.key);
    if (!next) return;
    event.preventDefault();
    if (!isInSemester(next) || next === date) return;
    focusAfterMove.current = true;
    setCursor(next);
  }

  const navButton = "inline-flex size-11 items-center justify-center rounded-xl text-[var(--ink-body)] enabled:hover:bg-[var(--surface-subtle)] disabled:opacity-30";
  const heading = dayView ? formatCalendarDate(cursor) : title;

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Event categories">
        <FilterPills<Category>
          options={filters}
          selectedId={category}
          onSelect={setCategory}
          className="flex-wrap px-1 pt-1 [&>button]:min-h-9"
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[1.2fr_1fr] lg:gap-6">
        <section aria-labelledby="calendar-month" className="surface-card min-w-0 rounded-2xl p-2 shadow-card sm:p-4 lg:sticky lg:top-0">
          <div className="flex items-center justify-between gap-1 px-1">
            <button type="button" aria-label="Previous month" className={navButton}
              disabled={monthIndex === 0} onClick={() => changeMonth(monthIndex - 1)}>
              <ChevronLeft aria-hidden="true" className="size-5" />
            </button>
            <h2 id="calendar-month" aria-live="polite" className="text-lg font-bold">{title}</h2>
            <button type="button" aria-label="Next month" className={navButton}
              disabled={monthIndex === CALENDAR_MONTHS.length - 1} onClick={() => changeMonth(monthIndex + 1)}>
              <ChevronRight aria-hidden="true" className="size-5" />
            </button>
          </div>

          <p id="calendar-keys" className="sr-only">
            Use arrow keys to move by day or week and Page Up or Page Down to change month.
            Press Enter to select a date or Escape to show the whole month.
          </p>
          <table role="grid" aria-labelledby="calendar-month" aria-describedby="calendar-keys"
            className="w-full table-fixed border-separate border-spacing-1 text-center">
            <thead>
              <tr>
                {weekdays.map((name) => (
                  <th key={name} scope="col" aria-label={name} className="h-9 text-[11px] font-semibold text-[var(--ink-muted)]">
                    {name.slice(0, 3)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: Math.ceil((leadingDays + days.length) / 7) }, (_, week) => (
                <tr key={week}>
                  {weekdays.map((weekday, column) => {
                    const day = days[week * 7 + column - leadingDays];
                    if (!day) return <td key={weekday} />;
                    const focused = cursor === day.date;
                    const selected = focused && dayView;
                    const current = day.date === today;
                    const highlight = day.weeklyHoliday ? "holiday" : dayHighlightCategory(day.events);
                    const names = day.events.map((event) => event.title + (event.tentative ? " (tentative)" : ""));
                    if (day.weeklyHoliday) names.push("weekly holiday");
                    return (
                      <td key={weekday} role="gridcell" aria-selected={selected}>
                        <button
                          type="button"
                          ref={focused ? cursorButton : undefined}
                          tabIndex={focused ? 0 : -1}
                          aria-current={current ? "date" : undefined}
                          aria-label={`${dayLabel.format(new Date(day.date))}, ${names.join(", ") || "no events"}`}
                          aria-controls="calendar-agenda"
                          onClick={() => { setCursor(day.date); setDayView(!selected); }}
                          onKeyDown={(event) => handleDayKey(event, day.date)}
                          className={clsx(
                            "relative flex h-11 w-full flex-col items-center justify-center gap-1 rounded-xl text-base leading-5 tabular-nums transition-colors focus-visible:z-10 sm:h-14",
                            current && "ring-1 ring-inset ring-[var(--ink-strong)]",
                            selected ? "bg-brand-600 font-bold text-white"
                              : highlight ? ["font-bold", calendarCategories[highlight].highlight]
                              : "text-[var(--ink-muted)] hover:bg-neutral-700",
                          )}
                        >
                          {Number(day.date.slice(-2))}
                          {/* Let the circles shrink together on crowded days such as 31 May. */}
                          <span aria-hidden="true" className="flex h-2.5 w-full items-center justify-center gap-0.5">
                            {day.events.map((event) => (
                              <span key={event.id} className={clsx(markerClass, calendarCategories[event.category].dot)} />
                            ))}
                            {day.weeklyHoliday && <span className={clsx(markerClass, calendarCategories.holiday.dot)} />}
                          </span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 border-t border-[var(--line-subtle)] px-2 pt-2 text-xs">
            {dayView ? (
              <a href="#calendar-agenda" className="inline-flex min-h-10 items-center gap-1">
                {heading} · {events.length} {events.length === 1 ? "event" : "events"}
                <ChevronDown aria-hidden="true" className="size-3.5 lg:hidden" />
              </a>
            ) : (
              <span className="py-2 text-[var(--ink-muted)]">Select a day to see its events</span>
            )}
            {isInSemester(today) && (
              <button type="button" className="min-h-10 px-2 font-bold" onClick={() => { setCursor(today); setDayView(true); }}>
                Today
              </button>
            )}
          </div>
        </section>

        <div className="min-w-0 space-y-4">
          <section id="calendar-agenda" aria-labelledby="agenda-title" className="surface-card rounded-2xl px-4 shadow-card sm:px-5">
            <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-2 border-b border-[var(--line-subtle)] py-2">
              <div aria-live="polite" aria-atomic="true">
                <h2 id="agenda-title" className="text-base font-bold">{heading}</h2>
                <p className="text-xs text-[var(--ink-muted)]">{events.length} {events.length === 1 ? "event" : "events"}</p>
              </div>
              {dayView && (
                <button type="button" onClick={() => setDayView(false)} className="min-h-10 rounded-lg px-2 text-xs font-bold hover:bg-[var(--surface-subtle)]">
                  Show month
                </button>
              )}
            </div>
            {events.length ? <EventList events={events} /> : (
              <div className="py-5">
                <p className="text-sm text-[var(--ink-muted)]">
                  No {category === "all" ? "" : "matching "}events for this {dayView ? "day" : "month"}.
                </p>
                {category !== "all" && (
                  <button type="button" className="mt-1 min-h-10 text-xs font-bold" onClick={() => setCategory("all")}>
                    Clear filter
                  </button>
                )}
              </div>
            )}
          </section>

          {deadlines.length > 0 && (
            <section className="surface-card rounded-2xl px-4 pt-4 sm:px-5">
              <h2 className="text-sm font-bold">Other deadlines in {title}</h2>
              <EventList events={deadlines} />
            </section>
          )}
          {undated.length > 0 && (
            <details className="group surface-card rounded-2xl px-4 sm:px-5">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold">
                Semester dates without a fixed day
                <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
              </summary>
              <EventList events={undated} />
            </details>
          )}
        </div>
      </div>
    </div>
  );
}
