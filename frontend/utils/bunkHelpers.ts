import { DEFAULT_ATTENDANCE_TARGET } from "../lib/attendanceTarget.ts";

export interface BunkStatus {
  status: 'safe' | 'caution' | 'critical';
  count: number;
}

export function calculateBunkStatus(
  attended: number,
  held: number,
  target: number = DEFAULT_ATTENDANCE_TARGET
): BunkStatus {
  if (target <= 0) {
    return { status: 'safe', count: Infinity };
  }
  
  const percentage = held > 0 ? (attended / held) * 100 : 0;
  
  if (percentage >= target) {
    const maxHeld = Math.floor((100 * attended) / target);
    const safeSkips = Math.max(0, maxHeld - held);
    
    // Classify relative to target so custom targets aren't judged against hardcoded 85/75
    const status: 'safe' | 'caution' =
      percentage >= Math.min(100, target + 10) ? 'safe' : 'caution';
    return { status, count: safeSkips };
  } else {
    if (target >= 100) {
      return { status: 'critical', count: Infinity };
    }
    const mustAttend = Math.max(0, Math.ceil((target * held - 100 * attended) / (100 - target)));
    return { status: 'critical', count: mustAttend };
  }
}
