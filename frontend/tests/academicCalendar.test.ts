import test from "node:test";
import assert from "node:assert/strict";
import { dayHighlightCategory } from "../components/calendarCategories.ts";
import { academicEvents, CALENDAR_MONTHS, type AcademicEvent } from "../data/academicCalendar2027.ts";
import {
  academicToday,
  calendarMonthFor,
  dashboardAcademicEvents,
  formatCalendarDate,
  formatEventDate,
  getCalendarMonth,
  upcomingAcademicEvents,
} from "../lib/academicCalendar.ts";

const ids = (events: readonly AcademicEvent[]) => events.map((event) => event.id);

test("student events have unique IDs, real semester dates and ordered ranges", () => {
  assert.equal(new Set(ids(academicEvents)).size, academicEvents.length);
  for (const event of academicEvents) {
    if (event.date === undefined) {
      assert.ok(event.timing.trim(), event.id);
      continue;
    }
    const end = event.end ?? event.date;
    assert.ok(event.date <= end, event.id);
    for (const day of [event.date, end]) {
      assert.match(day, /^2027-0[1-7]-\d{2}$/);
      assert.equal(new Date(day).toISOString().slice(0, 10), day, event.id);
    }
  }
});

test("today switches at midnight in India even when the UTC date has not changed", () => {
  const midnight = Date.parse("2027-03-31T18:30:00Z");
  assert.equal(academicToday(midnight - 1), "2027-03-31");
  assert.equal(academicToday(midnight), "2027-04-01");
});

test("the calendar stays within January–July and weeks start on Monday", () => {
  assert.equal(calendarMonthFor("2026-12-29"), "2027-01");
  assert.equal(calendarMonthFor("2027-04-03"), "2027-04");
  assert.equal(calendarMonthFor("2028-01-01"), "2027-07");
  const months = CALENDAR_MONTHS.map((month) => getCalendarMonth(month));
  assert.deepEqual(months.map((month) => month.days.length), [31, 28, 31, 30, 31, 30, 31]);
  assert.equal(months[0].leadingDays, 4);
  assert.equal(months[1].leadingDays, 0);
  assert.equal(months[0].days[0].date, "2027-01-01");
  assert.equal(months[6].days[30].date, "2027-07-31");
});

test("all 30 weekly holidays are grid markers without extra agenda entries", () => {
  let markers = 0;
  for (const month of CALENDAR_MONTHS) {
    const { days } = getCalendarMonth(month);
    const holidays = getCalendarMonth(month, "holiday").days;
    for (const [index, day] of days.entries()) {
      const isSunday = new Date(day.date).getUTCDay() === 0;
      assert.equal(day.weeklyHoliday, isSunday, day.date);
      assert.equal(holidays[index].weeklyHoliday, isSunday, day.date);
      assert.ok(day.events.every((event) => academicEvents.includes(event)));
      if (day.weeklyHoliday) markers++;
    }
  }
  assert.equal(markers, 30);
  const jan3 = getCalendarMonth("2027-01").days[2];
  assert.deepEqual(jan3.events, []);
  assert.equal(formatCalendarDate(jan3.date), "3 January 2027");
});

test("weekly markers preserve overlapping events and respect category filters", () => {
  const mar21 = getCalendarMonth("2027-03").days[20];
  assert.equal(mar21.weeklyHoliday, true);
  assert.deepEqual(ids(mar21.events), ["holi-break"]);
  assert.deepEqual(getCalendarMonth("2027-03", "holiday").days[20].events, []);
  const breaks = getCalendarMonth("2027-03", "break").days[20];
  assert.equal(breaks.weeklyHoliday, false);
  assert.deepEqual(ids(breaks.events), ["holi-break"]);
  assert.deepEqual(dashboardAcademicEvents("2027-01-03").map(({ event }) => event.id), [
    "registration", "phd-registration", "classes-start",
  ]);
});

test("T2 spans March and April with both endpoints included", () => {
  const march = getCalendarMonth("2027-03", "exam");
  const april = getCalendarMonth("2027-04", "exam");
  const days = [...march.days, ...april.days].filter((day) => ids(day.events).includes("t2"));
  assert.deepEqual(days.map((day) => day.date), [
    "2027-03-29", "2027-03-30", "2027-03-31", "2027-04-01", "2027-04-02", "2027-04-03",
  ]);
});

test("student holidays overlap exams and breaks without importing the staff holiday", () => {
  const march = getCalendarMonth("2027-03");
  assert.deepEqual(ids(march.days[8].events), ["p1", "id-ul-fitr"]);
  const holidays = getCalendarMonth("2027-03", "holiday");
  assert.deepEqual(ids(holidays.days[8].events), ["id-ul-fitr"]);
  assert.equal(holidays.days[8].events[0].tentative, true);
  assert.deepEqual(holidays.days[9].events, []);
  assert.deepEqual(ids(march.days[21].events), ["holi-break", "holi"]);
  assert.deepEqual(ids(holidays.days[21].events), ["holi"]);
  assert.deepEqual(holidays.guidance, []);
});

test("date highlights follow visible events and keep holidays distinct from overlapping ranges", () => {
  const march = getCalendarMonth("2027-03").days;
  assert.equal(dayHighlightCategory(march[0].events), undefined);
  assert.equal(dayHighlightCategory(march[8].events), "holiday");
  assert.equal(dayHighlightCategory(march[21].events), "holiday");
  assert.equal(dayHighlightCategory(getCalendarMonth("2027-03", "exam").days[8].events), "exam");
  assert.equal(dayHighlightCategory(getCalendarMonth("2027-03", "holiday").days[7].events), undefined);
  assert.equal(dayHighlightCategory(getCalendarMonth("2027-05").days[28].events), "deadline");
  assert.equal(dayHighlightCategory(getCalendarMonth("2027-07").days[12].events), "exam");
});

test("May keeps both exams and treats 'before 15 May' as an exclusive deadline", () => {
  const may = getCalendarMonth("2027-05", "exam");
  for (const day of may.days.slice(9, 15)) {
    assert.deepEqual(ids(day.events), ["makeup", "p2"]);
  }
  const deadlines = getCalendarMonth("2027-05", "deadline");
  const before = deadlines.guidance.filter((event) => event.rule === "before");
  assert.deepEqual(ids(before), ["feedback", "final-viva"]);
  assert.equal(formatEventDate(before[0]), "Before 15 May 2027");
  assert.deepEqual(deadlines.days[14].events, []);
  assert.ok(ids(upcomingAcademicEvents("2027-05-14")).includes("feedback"));
  assert.ok(!ids(upcomingAcademicEvents("2027-05-15")).includes("feedback"));
});

test("open starts, relative deadlines and pending dates never acquire invented days", () => {
  const february = getCalendarMonth("2027-02", "academic");
  assert.equal(formatEventDate(february.days[15].events[0]), "From 16 February 2027");
  assert.deepEqual(february.days[16].events, []);
  assert.deepEqual(ids(february.guidance), ["dpmc", "first-year-registration"]);
  const undated = academicEvents.filter((event) => event.date === undefined);
  const upcoming = ids(upcomingAcademicEvents("2027-01-01"));
  for (const event of undated) assert.ok(!upcoming.includes(event.id));
});

test("ongoing ranges precede future dates and expire after their final day", () => {
  const july = getCalendarMonth("2027-07");
  assert.deepEqual(ids(july.days[12].events), ["training", "summer-vacation", "supplementary"]);
  assert.deepEqual(ids(upcomingAcademicEvents("2027-07-17")), [
    "training", "summer-vacation", "supplementary-results", "next-registration", "next-classes",
  ]);
  assert.deepEqual(ids(upcomingAcademicEvents("2027-07-18")), ["next-registration", "next-classes"]);
  assert.deepEqual(upcomingAcademicEvents("2027-07-21"), []);
});

test("the dashboard lists up to three events, keeping active and tentative dates visible", () => {
  const entries = dashboardAcademicEvents("2027-03-09");
  assert.deepEqual(entries.map(({ event, status }) => [event.id, status]), [
    ["p1", "Ongoing"], ["id-ul-fitr", "Tentative"], ["holi-break", null],
  ]);
  assert.deepEqual(dashboardAcademicEvents("2027-07-13").map(({ event }) => event.id), [
    "training", "summer-vacation", "supplementary",
  ]);
});

test("the dashboard advances at midnight IST and clears after the last published event", () => {
  const midnight = Date.parse("2027-07-19T18:30:00Z");
  const before = dashboardAcademicEvents(academicToday(midnight - 1));
  assert.deepEqual(before.map(({ event }) => event.id), ["next-registration", "next-classes"]);
  const after = dashboardAcademicEvents(academicToday(midnight));
  assert.deepEqual(after.map(({ event, status }) => [event.id, status]), [["next-classes", "Today"]]);
  assert.deepEqual(dashboardAcademicEvents("2027-07-21"), []);
});
