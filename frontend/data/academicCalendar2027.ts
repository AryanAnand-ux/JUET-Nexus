// JUET, Even Semester 2027 (AY 2026–27). Pages 1–2 contain the schedule
// and student holiday tables. Page 3 repeats selected dates.
export const ACADEMIC_CALENDAR_PDF =
  "https://www.juet.ac.in/uploads/JUET-AcadCalenderEvenSem2027.pdf";

export const CALENDAR_MONTHS = [
  "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07",
] as const;

export type AcademicMonth = (typeof CALENDAR_MONTHS)[number];
type AcademicDate = `${AcademicMonth}-${number}`;
export type AcademicCategory = "academic" | "exam" | "deadline" | "holiday" | "break";

interface EventDetails {
  id: string;
  title: string;
  category: AcademicCategory;
  note?: string;
  tentative?: boolean;
}

// All dates are local calendar days. A range includes both published endpoints.
export type DatedAcademicEvent = EventDetails & (
  | { date: AcademicDate; end?: AcademicDate; rule?: never }
  | { date: AcademicDate; end?: never; rule: "before" | "from" }
);

export type AcademicEvent = DatedAcademicEvent | (EventDetails & {
  rule: "relative" | "pending";
  timing: string;
  date?: never;
  end?: never;
});

export const academicEvents: readonly AcademicEvent[] = [
  {
    id: "registration", category: "academic", date: "2027-01-04",
    title: "Course registration",
    note: "Attendance counts from the start of classes even if you register late.",
  },
  {
    id: "phd-registration", category: "academic", date: "2027-01-04", end: "2027-01-09",
    title: "Registration for new PhD scholars",
  },
  { id: "classes-start", category: "academic", date: "2027-01-05", title: "Classes begin" },
  { id: "orientation", category: "academic", date: "2027-01-06", title: "Orientation" },
  {
    id: "add-drop", category: "deadline", date: "2027-01-16",
    title: "Last day to add or drop courses",
  },
  { id: "republic-day", category: "holiday", date: "2027-01-26", title: "Republic Day" },

  { id: "review-1", category: "academic", date: "2027-02-05", title: "Attendance review" },
  { id: "t1", category: "exam", date: "2027-02-08", end: "2027-02-13", title: "Test 1 (T1)" },
  {
    id: "seminar-1", category: "academic", date: "2027-02-16", rule: "from",
    title: "Midterm evaluation of project work or Seminar 1",
  },
  {
    id: "t1-scripts", category: "deadline", date: "2027-02-23",
    title: "Deadline for sharing evaluated T1 papers with students",
  },

  { id: "shivratri", category: "holiday", date: "2027-03-06", title: "Maha Shivratri" },
  {
    id: "p1", category: "exam", date: "2027-03-08", end: "2027-03-13",
    title: "Practical examination 1 (P1)",
  },
  {
    id: "id-ul-fitr", category: "holiday", date: "2027-03-09", tentative: true,
    title: "Id-Ul-Fitr", note: "Student holiday subject to moon sighting.",
  },
  { id: "holi-break", category: "break", date: "2027-03-20", end: "2027-03-26", title: "Holi break" },
  { id: "holi", category: "holiday", date: "2027-03-22", end: "2027-03-23", title: "Holi" },
  { id: "review-2", category: "academic", date: "2027-03-27", title: "Attendance review" },
  { id: "t2", category: "exam", date: "2027-03-29", end: "2027-04-03", title: "Test 2 (T2)" },

  {
    id: "seminar-2", category: "academic", date: "2027-04-05", rule: "from",
    title: "Viva for project work or Seminar 2",
  },
  {
    id: "t2-scripts", category: "deadline", date: "2027-04-14",
    title: "Deadline for sharing evaluated T2 papers with students",
  },
  { id: "ramnavmi", category: "holiday", date: "2027-04-15", title: "Ramnavmi" },

  {
    id: "project-allocation", category: "academic", date: "2027-05-03",
    title: "Project allocation for next semester",
  },
  { id: "makeup", category: "exam", date: "2027-05-10", end: "2027-05-15", title: "Makeup test" },
  {
    id: "p2", category: "exam", date: "2027-05-10", end: "2027-05-15",
    title: "Practical examination 2 (P2)",
  },
  { id: "review-3", category: "academic", date: "2027-05-14", title: "Attendance review" },
  {
    id: "feedback", category: "deadline", date: "2027-05-15", rule: "before",
    title: "Submit feedback and choose next semester’s electives",
  },
  {
    id: "final-viva", category: "deadline", date: "2027-05-15", rule: "before",
    title: "Final-semester viva, defence, dissertation or project work",
  },
  { id: "classes-end", category: "academic", date: "2027-05-15", title: "Last day of classes" },
  {
    id: "t3", category: "exam", date: "2027-05-17", end: "2027-05-22",
    title: "End-semester examination (T3)",
  },
  {
    id: "phd-presentations", category: "academic", date: "2027-05-24", end: "2027-05-29",
    title: "PhD end-semester presentations",
  },
  {
    id: "training", category: "academic", date: "2027-05-24", end: "2027-07-17",
    title: "Summer training and internships for years 1–3",
    note: "Minimum duration is four weeks for years 1 and 2, and six weeks for year 3.",
  },
  {
    id: "t3-scripts", category: "deadline", date: "2027-05-29",
    title: "Deadline for sharing evaluated T3 papers with students",
  },
  { id: "results", category: "academic", date: "2027-05-31", title: "Semester results declared" },
  { id: "semester-end", category: "academic", date: "2027-05-31", title: "Semester closes" },
  {
    id: "summer-vacation", category: "break", date: "2027-05-31", end: "2027-07-17",
    title: "Student summer vacation",
  },

  {
    id: "supplementary-registration", category: "academic", date: "2027-07-12",
    title: "Registration for supplementary exams",
  },
  {
    id: "supplementary", category: "exam", date: "2027-07-13", end: "2027-07-16",
    title: "Supplementary examinations",
  },
  {
    id: "supplementary-results", category: "academic", date: "2027-07-17",
    title: "Supplementary results declared",
  },
  {
    id: "next-registration", category: "academic", date: "2027-07-19",
    title: "Next semester registration for years 2–4",
  },
  {
    id: "next-classes", category: "academic", date: "2027-07-20",
    title: "Next semester classes begin",
  },

  // No fixed day is published for these entries.
  {
    id: "dpmc", category: "academic", rule: "relative",
    title: "DPMC formation and meeting for newly admitted students",
    timing: "Within 15 days of registration",
  },
  {
    id: "p1-results", category: "deadline", rule: "relative",
    title: "P1 results upload", timing: "Within 10 days of the first practical examination",
  },
  {
    id: "p2-results", category: "deadline", rule: "relative",
    title: "P2 results upload", timing: "Within 10 days of the second practical examination",
  },
  {
    id: "first-year-registration", category: "academic", rule: "pending",
    title: "First-year registration", timing: "Date to be announced by JUET",
  },
];
