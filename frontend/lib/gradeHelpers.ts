const FAILING_GRADES = ["F", "E", "FAIL", "AB"];

export function isSubjectFailed(status?: string, grade?: string): boolean {
  const normalizedGrade = grade?.toUpperCase().trim() || "";
  const normalizedStatus = status?.toLowerCase().trim() || "";
  return FAILING_GRADES.includes(normalizedGrade) || normalizedStatus === "fail";
}

export function isSubjectPassed(status?: string, grade?: string): boolean {
  if (isSubjectFailed(status, grade)) return false;
  const normalizedStatus = status?.toLowerCase().trim() || "";
  const normalizedGrade = grade?.toUpperCase().trim() || "";
  return normalizedStatus === "pass" || normalizedGrade !== "";
}

export function getGradeBadgeStyle(grade: string): string {
  const normalizedGrade = grade.trim().toUpperCase();
  if (isSubjectFailed(undefined, normalizedGrade)) {
    return "bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800";
  }
  if (["O", "A+", "A"].includes(normalizedGrade)) {
    return "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800";
  }
  if (["B+", "B"].includes(normalizedGrade)) {
    return "bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border-brand-200 dark:border-brand-800";
  }
  if (["C+", "C", "D", "P"].includes(normalizedGrade)) {
    return "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800";
  }
  return "bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700";
}

export function parseOptionalGpa(value: unknown): number | null {
  if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) {
    return null;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatGpa(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(2) : "N/A";
}
