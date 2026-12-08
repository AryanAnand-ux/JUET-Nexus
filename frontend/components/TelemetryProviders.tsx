"use client";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { sanitizeTelemetryUrl } from "@/lib/telemetry";

export function TelemetryProviders() {
  return (
    <>
      <Analytics
        beforeSend={(event) => ({
          ...event,
          url: sanitizeTelemetryUrl(event.url),
        })}
      />
      <SpeedInsights
        beforeSend={(event) => ({
          ...event,
          url: sanitizeTelemetryUrl(event.url),
        })}
      />
    </>
  );
}
