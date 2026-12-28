"use client";

import Link from "next/link";
import { ArrowRight, CalendarDays } from "lucide-react";
import { calendarCategories } from "@/components/calendarCategories";
import { useAcademicToday } from "@/hooks/useAcademicToday";
import { dashboardAcademicEvents, formatEventDate } from "@/lib/academicCalendar";

export function UpcomingEvents() {
  const today = useAcademicToday();
  const entries = dashboardAcademicEvents(today);

  return (
    <section aria-labelledby="upcoming-title" className="surface-card rounded-2xl px-4 pb-3 pt-2 shadow-card sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h2 id="upcoming-title" className="flex items-center gap-2 text-base font-bold">
          <CalendarDays aria-hidden="true" className="size-4 text-[var(--ink-muted)]" />
          Upcoming Events
        </h2>
        <Link
          href="/dashboard/calendar"
          aria-label="View academic calendar"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-xs font-bold text-[var(--ink-body)]"
        >
          Calendar
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      </div>

      {entries.length ? (
        <ul className="grid divide-y divide-[var(--line-subtle)] border-t border-[var(--line-subtle)] lg:grid-cols-3 lg:divide-x lg:divide-y-0 lg:pt-3">
          {entries.map(({ event, status }) => (
            <li key={event.id} className="flex min-w-0 gap-2.5 py-2.5 last:pb-0 lg:px-4 lg:py-0 lg:first:pl-0 lg:last:pr-0">
              <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${calendarCategories[event.category].dot}`} />
              <div className="min-w-0">
                <h3 className="text-sm font-semibold leading-5">
                  <span className="sr-only">{calendarCategories[event.category].label} · </span>
                  {event.title}
                </h3>
                <p className="mt-0.5 text-xs leading-5 text-[var(--ink-muted)]">
                  {status && (
                    <span className={status === "Tentative" ? "font-semibold text-amber-300" : "font-semibold text-[var(--ink-body)]"}>
                      {status} ·{" "}
                    </span>
                  )}
                  {formatEventDate(event)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pb-1 text-sm text-[var(--ink-muted)]">No upcoming events for Even Semester 2027.</p>
      )}
    </section>
  );
}
