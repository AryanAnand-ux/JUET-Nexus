/**
 * Strips query strings and hashes from URLs sent to third-party web analytics /
 * speed-insights beacons so route query parameters (such as subject titles,
 * attendance percentages, or internal CampusLynx refs) never leave the browser.
 */
export function sanitizeTelemetryUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, "https://juetnexus.vercel.app");
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.split("?")[0]?.split("#")[0] ?? rawUrl;
  }
}
