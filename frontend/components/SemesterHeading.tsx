import { ChevronDown } from "lucide-react";
import { eligibleRegistrations, semesterLabel } from "@/lib/portalExam";
import type { MarksRegistration } from "@/types";

interface SemesterHeadingProps {
  title: string;
  as?: "h1" | "h2";
  currentSemester?: string;
  currentRegistration?: MarksRegistration;
  registrations?: MarksRegistration[];
  selectedId?: string;
  selectSemester: (id: string) => void;
  disabled?: boolean;
}

export function SemesterHeading({
  title, as: Heading = "h1", currentSemester, currentRegistration,
  registrations = [], selectedId, selectSemester, disabled,
}: SemesterHeadingProps) {
  const options = eligibleRegistrations(registrations, currentSemester, currentRegistration).reverse();
  const single = options.length === 1;
  return (
    <div className="flex items-center justify-between gap-3">
      <Heading className="min-w-0 break-words font-editorial-italic text-[1.375rem] font-normal leading-tight text-[var(--ink-strong)] sm:text-2xl">
        {title}
      </Heading>
      <div className="relative flex h-11 w-28 shrink-0 items-center sm:w-32">
        {options.length > 0 && (
          <select
            aria-label={title + " semester"}
            value={selectedId}
            disabled={disabled || single}
            onChange={event => selectSemester(event.target.value)}
            className={`semester-select h-11 w-full appearance-none truncate rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-subtle)] text-sm font-semibold tabular-nums text-[var(--ink-strong)] transition-colors enabled:hover:border-[var(--ink-muted)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:h-9 ${single ? "px-2 text-center" : "cursor-pointer pl-3 pr-8 disabled:cursor-wait"}`}
          >
            {options.map(reg => (
              <option key={reg.registrationid} value={reg.registrationid}>
                {semesterLabel(reg, currentSemester, currentRegistration)}
              </option>
            ))}
          </select>
        )}
        {options.length > 1 && (
          <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 size-4 text-[var(--ink-muted)] motion-safe:transition-transform" />
        )}
      </div>
    </div>
  );
}
