import type { AcademicCategory } from "@/data/academicCalendar2027";

export const calendarCategories: Record<AcademicCategory, { label: string; dot: string }> = {
  exam: { label: "Exam", dot: "bg-sky-300" },
  deadline: { label: "Deadline", dot: "bg-rose-300" },
  holiday: { label: "Holiday", dot: "bg-emerald-300" },
  break: { label: "Break", dot: "bg-amber-300" },
  academic: { label: "Academic", dot: "bg-brand-300" },
};
