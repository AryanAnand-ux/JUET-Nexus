import type { AcademicCategory, AcademicEvent } from "@/data/academicCalendar2027";

type CategoryStyle = { label: string; dot: string; highlight: string };

export const calendarCategories: Record<AcademicCategory, CategoryStyle> = {
  exam: {
    label: "Exam", dot: "bg-sky-300",
    highlight: "bg-sky-400/20 text-sky-200 hover:bg-sky-400/30",
  },
  deadline: {
    label: "Deadline", dot: "bg-rose-300",
    highlight: "bg-rose-400/20 text-rose-200 hover:bg-rose-400/30",
  },
  holiday: {
    label: "Holiday", dot: "bg-emerald-300",
    highlight: "bg-emerald-400/25 text-emerald-200 hover:bg-emerald-400/35",
  },
  break: {
    label: "Break", dot: "bg-amber-300",
    highlight: "bg-amber-400/15 text-amber-200 hover:bg-amber-400/25",
  },
  academic: {
    label: "Academic", dot: "bg-brand-300",
    highlight: "bg-brand-400/20 text-brand-200 hover:bg-brand-400/30",
  },
};

// A long break must not hide a holiday or exam. The dots still show every event.
const highlightOrder: AcademicCategory[] = ["holiday", "deadline", "exam", "break", "academic"];

export function dayHighlightCategory(events: readonly AcademicEvent[]) {
  return highlightOrder.find((category) => events.some((event) => event.category === category));
}
