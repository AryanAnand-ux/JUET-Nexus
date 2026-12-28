import {
  academicEvents,
  CALENDAR_MONTHS,
  type AcademicCategory,
  type AcademicEvent,
  type AcademicMonth,
  type DatedAcademicEvent,
} from "../data/academicCalendar2027.ts";

const IST_OFFSET_MS = 330 * 60_000;
const dateLabel = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});

// Convert the clock once. All other operations use zero-padded YYYY-MM-DD keys.
export function academicToday(now = Date.now()): string {
  return new Date(now + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function calendarMonthFor(day: string): AcademicMonth {
  const month = day.slice(0, 7);
  return CALENDAR_MONTHS.find((value) => value >= month) ?? CALENDAR_MONTHS[CALENDAR_MONTHS.length - 1];
}

export function formatCalendarDate(date: string): string {
  return dateLabel.format(new Date(date));
}

export function formatEventDate(event: AcademicEvent): string {
  if (event.date === undefined) return event.timing;

  const date = formatCalendarDate(event.date);
  if (event.rule === "before") return `Before ${date}`;
  if (event.rule === "from") return `From ${date}`;
  return event.end ? `${date} – ${formatCalendarDate(event.end)}` : date;
}

const datedEvents = academicEvents
  .filter((event): event is DatedAcademicEvent => event.date !== undefined)
  .sort((a, b) => a.date.localeCompare(b.date));

export function getCalendarMonth(month: AcademicMonth, category: AcademicCategory | "all" = "all") {
  const matches = (event: AcademicEvent) => category === "all" || event.category === category;
  const first = new Date(`${month}-01T00:00:00Z`);
  const firstWeekday = first.getUTCDay();
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const events = datedEvents.filter((event) => matches(event) && event.rule !== "before");
  const showSundays = category === "all" || category === "holiday";

  // An "onwards" entry marks its start only. JUET gives no end date to fill in.
  const days = Array.from({ length }, (_, index) => {
    const date = `${month}-${String(index + 1).padStart(2, "0")}`;
    const dayEvents = events.filter((event) => event.date <= date && date <= (event.end ?? event.date));

    // Weekly holidays decorate the grid. Only published events belong in the agenda and counts.
    const isSunday = (firstWeekday + index) % 7 === 0;
    const weeklyHoliday = showSundays && isSunday && !dayEvents.some((event) => event.category === "holiday");
    return { date, events: dayEvents, weeklyHoliday };
  });

  // Show exclusive deadlines alongside their month, never as events on the cutoff day.
  // Undated guidance remains accessible regardless of the month being viewed.
  const guidance = academicEvents.filter((event) =>
    matches(event) && (event.date === undefined || (event.rule === "before" && event.date.startsWith(month)))
  );

  // The official calendar starts each week on Monday.
  return { leadingDays: (firstWeekday + 6) % 7, days, guidance };
}

// Sorting by start puts active ranges before future events. A range stays active
// through its last day, while a "before" deadline expires at the start of that day.
export function upcomingAcademicEvents(today: string): DatedAcademicEvent[] {
  return datedEvents.filter((event) =>
    event.rule === "before" ? today < event.date : today <= (event.end ?? event.date)
  );
}

export function dashboardAcademicEvents(today: string) {
  return upcomingAcademicEvents(today).slice(0, 3).map((event) => ({
    event,
    status: event.tentative ? "Tentative"
      : event.date < today ? "Ongoing"
      : event.date === today ? "Today"
      : null,
  }));
}
