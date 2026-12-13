/** Pure helpers for marks summaries. Shared by the marks UI and its tests. */

export interface MarkItem {
  subject: string;
  code?: string;
  obtained?: number;
  max?: number;
  assessmentName?: string;
}

interface MarkSummary {
  /** Sum of scores with a usable maximum, or null when nothing is published. */
  scored: number | null;
  /** Sum of the matching maximum marks, or null when nothing is published. */
  maximum: number | null;
  /** weighted percentage from the same usable marks, or null when unavailable. */
  percentage: number | null;
  /** Number of marks included in both totals. */
  counted: number;
}

/**
 * Uses only marks that have both a finite obtained value and a usable maximum.
 * A missing maximum is never coerced to zero, so it cannot skew the percentage.
 */
export function summarizeMarks(items: readonly MarkItem[]): MarkSummary {
  let scored = 0;
  let maximum = 0;
  let counted = 0;

  for (const item of items) {
    const obtained = item.obtained;
    const max = item.max;
    if (
      typeof obtained !== "number" ||
      !Number.isFinite(obtained) ||
      obtained < 0 ||
      typeof max !== "number" ||
      !Number.isFinite(max) ||
      max <= 0
    ) {
      continue;
    }
    scored += obtained;
    maximum += max;
    counted += 1;
  }

  return {
    scored: counted > 0 ? scored : null,
    maximum: counted > 0 ? maximum : null,
    percentage: maximum > 0 ? (scored / maximum) * 100 : null,
    counted,
  };
}

/** Compact display formatter; unavailable values render as an em dash. */
export function formatMarkValue(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export type AssessmentType = "ALL" | "T1" | "P1" | "T2" | "P2" | "T3";

const RE_T1 = [
  /\bT[-_\s]?1(?![0-9])/i,
  /\bTEST[-_\s]?(?:1|I)(?![0-9a-zA-Z])/i,
  /\bEXAM[-_\s]?(?:1|I)(?![0-9a-zA-Z])/i,
  /\bTHEORY[-_\s]?(?:1|I)(?![0-9a-zA-Z])/i,
  /\bSESSIONAL[-_\s]?(?:1|I)(?![0-9a-zA-Z])/i,
  /\bINTERNAL[-_\s]?(?:1|I)(?![0-9a-zA-Z])/i,
  /\b(?:1ST|FIRST)\s*(?:TEST|EXAM|EVALUATION|ASSESSMENT)\b/i,
  /\bMINOR[-_\s]?1\b/i,
  /\bMID[-_\s]?TERM[-_\s]?1\b/i,
  /\bPERIODIC[-_\s]?TEST[-_\s]?1\b/i,
  /\bPT[-_\s]?1(?![0-9])/i,
];

const RE_P1 = [
  /\bP[-_\s]?1(?![0-9])/i,
  /\bPRACTICAL[-_\s]?(?:1|I)(?![0-9a-zA-Z])/i,
  /\bPR[-_\s]?(?:1|I)(?![0-9a-zA-Z])/i,
  /\bLAB[-_\s]?(?:1|I)(?![0-9a-zA-Z])/i,
];

const RE_T2 = [
  /\bT[-_\s]?2(?![0-9])/i,
  /\bTEST[-_\s]?(?:2|II)(?![0-9a-zA-Z])/i,
  /\bEXAM[-_\s]?(?:2|II)(?![0-9a-zA-Z])/i,
  /\bTHEORY[-_\s]?(?:2|II)(?![0-9a-zA-Z])/i,
  /\bSESSIONAL[-_\s]?(?:2|II)(?![0-9a-zA-Z])/i,
  /\bINTERNAL[-_\s]?(?:2|II)(?![0-9a-zA-Z])/i,
  /\b(?:2ND|SECOND)\s*(?:TEST|EXAM|EVALUATION|ASSESSMENT)\b/i,
  /\bMINOR[-_\s]?2\b/i,
  /\bMID[-_\s]?TERM[-_\s]?2\b/i,
  /\bPERIODIC[-_\s]?TEST[-_\s]?2\b/i,
  /\bPT[-_\s]?2(?![0-9])/i,
];

const RE_P2 = [
  /\bP[-_\s]?2(?![0-9])/i,
  /\bPRACTICAL[-_\s]?(?:2|II)(?![0-9a-zA-Z])/i,
  /\bPR[-_\s]?(?:2|II)(?![0-9a-zA-Z])/i,
  /\bLAB[-_\s]?(?:2|II)(?![0-9a-zA-Z])/i,
];

const RE_T3 = [
  /\bT[-_\s]?3(?![0-9])/i,
  /\bTEST[-_\s]?(?:3|III)(?![0-9a-zA-Z])/i,
  /\bEXAM[-_\s]?(?:3|III)(?![0-9a-zA-Z])/i,
  /\bTHEORY[-_\s]?(?:3|III)(?![0-9a-zA-Z])/i,
  /\b(?:3RD|THIRD)\s*(?:TEST|EXAM|EVALUATION|ASSESSMENT)\b/i,
  /\bEND[-_\s]?TERM\b/i,
  /\bEND[-_\s]?SEM(?:ESTER)?\b/i,
  /\bMAJOR\b/i,
];

/**
 * Normalizes and maps ERP assessment event codes (e.g. "TEST-1", "T-1", "PRACTICAL-1", "P1")
 * to standard assessment filter categories.
 */
export function matchesAssessment(componentName: string, assessment: AssessmentType): boolean {
  if (assessment === "ALL") return true;
  if (!componentName) return false;

  const raw = componentName.trim();
  const normalized = raw.toUpperCase().replace(/[\s_-]+/g, "");

  switch (assessment) {
    case "T1":
      return (
        normalized === "TEST1" ||
        normalized === "T1" ||
        normalized === "TESTI" ||
        normalized === "TI" ||
        normalized === "1" ||
        normalized === "01" ||
        normalized === "EXAM1" ||
        normalized === "EXAMI" ||
        normalized === "THEORY1" ||
        normalized === "THEORYI" ||
        RE_T1.some((re) => re.test(raw))
      );
    case "P1":
      return (
        normalized === "PRACTICAL1" ||
        normalized === "P1" ||
        normalized === "PR1" ||
        normalized === "LAB1" ||
        normalized === "PRACTICALI" ||
        RE_P1.some((re) => re.test(raw))
      );
    case "T2":
      return (
        normalized === "TEST2" ||
        normalized === "T2" ||
        normalized === "TESTII" ||
        normalized === "TII" ||
        normalized === "2" ||
        normalized === "02" ||
        normalized === "EXAM2" ||
        normalized === "EXAMII" ||
        normalized === "THEORY2" ||
        normalized === "THEORYII" ||
        RE_T2.some((re) => re.test(raw))
      );
    case "P2":
      return (
        normalized === "PRACTICAL2" ||
        normalized === "P2" ||
        normalized === "PR2" ||
        normalized === "LAB2" ||
        normalized === "PRACTICALII" ||
        RE_P2.some((re) => re.test(raw))
      );
    case "T3":
      return (
        normalized === "TEST3" ||
        normalized === "T3" ||
        normalized === "TESTIII" ||
        normalized === "TIII" ||
        normalized === "3" ||
        normalized === "03" ||
        normalized === "EXAM3" ||
        normalized === "EXAMIII" ||
        normalized === "THEORY3" ||
        normalized === "THEORYIII" ||
        RE_T3.some((re) => re.test(raw))
      );
    default:
      return false;
  }
}
