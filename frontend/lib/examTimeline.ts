import type { ExamScheduleItem } from "@/types";
import { parseExamDateTime } from "./portalExam.ts";

const DAY = 86_400_000;
const IST = 330 * 60_000;

function clockOffset(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] || 0);
  if (minute > 59 || second > 59 || hour > 23) return null;
  if (match[4]) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (match[4].toLowerCase() === "pm" ? 12 : 0);
  }
  return ((hour * 60 + minute) * 60 + second) * 1000;
}

function timing(item: ExamScheduleItem) {
  const date = parseExamDateTime(item.datetime)?.getTime();
  if (date === undefined) return null;
  const day = Math.floor((date + IST) / DAY) * DAY - IST;
  const embedded = item.datetime.match(/\(([^)]+)\)/)?.[1];
  const slot = (item.datetimeupto || embedded || "").trim();
  const range = slot.split(/\s*(?:to|[-–—])\s*/i);
  const from = range.length === 2 ? clockOffset(range[0]) : null;
  const to = range.length === 2 ? clockOffset(range[1]) : null;
  if (from !== null && to !== null && to > from) {
    return { day, start: day + from, end: day + to };
  }

  // A lone ERP examtime is a start. Only pair it as an end if the date already has a start.
  const clock = slot === item.endTime ? null : clockOffset(slot);
  const endSlot = item.endTime || slot;
  const timedDate = /[T\s]\d{1,2}:\d{2}/.test(item.datetime) && date !== day;
  const start = timedDate ? date : clock !== null ? day + clock : null;
  const datedEnd = /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})[T\s]\d{1,2}:\d{2}/.test(endSlot)
    ? parseExamDateTime(endSlot)?.getTime() : undefined;
  const endClock = item.endTime ? clockOffset(item.endTime) : timedDate ? clock : null;
  const end = datedEnd ?? (endClock !== null ? day + endClock : undefined);
  return { day, start, end: end !== undefined && end > (start ?? day) ? end : null };
}

export function examTimeline(items: ExamScheduleItem[], now: number) {
  const today = Math.floor((now + IST) / DAY) * DAY - IST;
  let nextChange = today + DAY;
  let nextIndex = -1;
  let earliest = Infinity;
  const labels = items.map((item, index) => {
    const times = timing(item);
    if (!times) return "";
    const { day, start, end } = times;
    const completion = end ?? day + DAY;
    if (now >= completion) return "Completed";
    nextChange = Math.min(nextChange, completion);
    const candidate = start ?? day;
    if ((candidate > now || (start === null && day === today)) && candidate < earliest) {
      earliest = candidate;
      nextIndex = index;
    }
    if (start !== null && start > now) nextChange = Math.min(nextChange, start);
    if (start !== null && now >= start && end !== null) return "In progress";
    const days = (day - today) / DAY;
    return days <= 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`;
  });
  return { labels, nextIndex, nextChange };
}
