import type { GradeCardResponse } from "@/types";
import { hydrateCacheKeyFromIdb, requestFeature, sessionCacheKey } from "./featureCache.ts";
import { NetworkError, SessionExpiredError } from "./errors.ts";

const GRADES_CACHE_TTL_MS = 10 * 60 * 1000;

export async function loadGradebook(
  enrollment: string,
  force: boolean,
  isCurrent: () => boolean,
  fetchGrades: (signal: AbortSignal) => Promise<GradeCardResponse[]>,
  showCached: (data: GradeCardResponse[], ts: number) => void
) {
  const key = sessionCacheKey("grades", enrollment);
  const entry = await hydrateCacheKeyFromIdb<GradeCardResponse[]>(key, enrollment);
  if (!isCurrent()) throw new SessionExpiredError();
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (entry) {
    showCached(entry.data, entry.ts);
    if (offline || (!force && Date.now() - entry.ts < GRADES_CACHE_TTL_MS)) {
      return { ...entry, offline };
    }
  }
  if (offline) throw new NetworkError("Reconnect to download your grade card for the first time on this device.");
  const data = await requestFeature(key, async signal => {
    const cards = await fetchGrades(signal);
    return cards.map(card => {
      if (!card.unavailable || !card.registrationid) return card;
      const saved = entry?.data.find(previous => previous.registrationid === card.registrationid);
      return saved ? { ...saved, unavailable: true } : card;
    });
  });
  return { data, ts: Date.now(), offline: false };
}
