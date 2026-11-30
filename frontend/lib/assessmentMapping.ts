export type AssessmentType = "ALL" | "T1" | "P1" | "T2" | "P2" | "T3";

const ASSESSMENT_PATTERNS: Record<Exclude<AssessmentType, "ALL">, RegExp[]> = {
  T1: [
    /\bT[-_\s]?1(?![0-9A-Z])/i,
    /\bTEST[-_\s]?(?:1|I)(?![0-9A-Z])/i,
    /\bEXAM[-_\s]?(?:1|I)(?![0-9A-Z])/i,
    /\bTHEORY[-_\s]?(?:1|I)(?![0-9A-Z])/i,
    /\bSESSIONAL[-_\s]?(?:1|I)(?![0-9A-Z])/i,
    /\bINTERNAL[-_\s]?(?:1|I)(?![0-9A-Z])/i,
    /\b(?:1ST|FIRST)\s*(?:TEST|EXAM|EVALUATION|ASSESSMENT)\b/i,
    /\bMINOR[-_\s]?1(?![0-9A-Z])/i,
    /\bMID[-_\s]?TERM[-_\s]?1(?![0-9A-Z])/i,
    /\bPERIODIC[-_\s]?TEST[-_\s]?1(?![0-9A-Z])/i,
    /\bPT[-_\s]?1(?![0-9A-Z])/i,
  ],
  P1: [
    /\bP[-_\s]?1(?![0-9A-Z])/i,
    /\bPRACTICAL[-_\s]?(?:1|I)(?![0-9A-Z])/i,
    /\bPR[-_\s]?(?:1|I)(?![0-9A-Z])/i,
    /\bLAB[-_\s]?(?:1|I)(?![0-9A-Z])/i,
  ],
  T2: [
    /\bT[-_\s]?2(?![0-9A-Z])/i,
    /\bTEST[-_\s]?(?:2|II)(?![0-9A-Z])/i,
    /\bEXAM[-_\s]?(?:2|II)(?![0-9A-Z])/i,
    /\bTHEORY[-_\s]?(?:2|II)(?![0-9A-Z])/i,
    /\bSESSIONAL[-_\s]?(?:2|II)(?![0-9A-Z])/i,
    /\bINTERNAL[-_\s]?(?:2|II)(?![0-9A-Z])/i,
    /\b(?:2ND|SECOND)\s*(?:TEST|EXAM|EVALUATION|ASSESSMENT)\b/i,
    /\bMINOR[-_\s]?2(?![0-9A-Z])/i,
    /\bMID[-_\s]?TERM[-_\s]?2(?![0-9A-Z])/i,
    /\bPERIODIC[-_\s]?TEST[-_\s]?2(?![0-9A-Z])/i,
    /\bPT[-_\s]?2(?![0-9A-Z])/i,
  ],
  P2: [
    /\bP[-_\s]?2(?![0-9A-Z])/i,
    /\bPRACTICAL[-_\s]?(?:2|II)(?![0-9A-Z])/i,
    /\bPR[-_\s]?(?:2|II)(?![0-9A-Z])/i,
    /\bLAB[-_\s]?(?:2|II)(?![0-9A-Z])/i,
  ],
  T3: [
    /\bT[-_\s]?3(?![0-9A-Z])/i,
    /\bTEST[-_\s]?(?:3|III)(?![0-9A-Z])/i,
    /\bEXAM[-_\s]?(?:3|III)(?![0-9A-Z])/i,
    /\bTHEORY[-_\s]?(?:3|III)(?![0-9A-Z])/i,
    /\b(?:3RD|THIRD)\s*(?:TEST|EXAM|EVALUATION|ASSESSMENT)\b/i,
    /\bEND[-_\s]?TERM\b/i,
    /\bEND[-_\s]?SEM(?:ESTER)?\b/i,
    /\bMAJOR\b/i,
  ],
};

const EXACT_ALIASES: Record<Exclude<AssessmentType, "ALL">, ReadonlySet<string>> = {
  T1: new Set(["TEST1", "T1", "TESTI", "TI", "1", "01", "TEST", "MARKS", "EXAM1", "EXAMI", "THEORY1", "THEORYI"]),
  P1: new Set(["PRACTICAL1", "P1", "PR1", "LAB1", "PRACTICALI", "PRACTICAL", "LAB"]),
  T2: new Set(["TEST2", "T2", "TESTII", "TII", "2", "02", "EXAM2", "EXAMII", "THEORY2", "THEORYII"]),
  P2: new Set(["PRACTICAL2", "P2", "PR2", "LAB2", "PRACTICALII"]),
  T3: new Set(["TEST3", "T3", "TESTIII", "TIII", "3", "03", "EXAM3", "EXAMIII", "THEORY3", "THEORYIII"]),
};

export function matchesAssessment(componentName: string, assessment: AssessmentType): boolean {
  if (assessment === "ALL") return true;
  const raw = componentName.trim();
  if (!raw) return false;

  const normalized = raw.toUpperCase().replace(/[\s_-]+/g, "");
  return (
    EXACT_ALIASES[assessment].has(normalized) ||
    ASSESSMENT_PATTERNS[assessment].some((pattern) => pattern.test(raw))
  );
}

const HAS_OTHER_NUMBERED_ASSESSMENT =
  /\b(?:T|P|PR|LAB|TEST|PRACTICAL|EXAM|THEORY|SESSIONAL|INTERNAL|MINOR|MID[-_\s]?TERM|PT)[-_\s]?\d+/i;

/** Select one matching component, with a guarded generic fallback for T1. */
export function selectAssessmentComponent<T extends { name: string }>(
  components: readonly T[],
  assessment: AssessmentType
): T | undefined {
  if (assessment === "ALL") return components[0];

  const matching = components.find((component) =>
    matchesAssessment(component.name, assessment)
  );
  if (matching || assessment !== "T1") return matching;

  return components.find(
    (component) =>
      !HAS_OTHER_NUMBERED_ASSESSMENT.test(component.name) &&
      !(["P1", "P2", "T2", "T3"] as const).some((other) =>
        matchesAssessment(component.name, other)
      )
  );
}
