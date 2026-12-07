"use client";

import { useEffect } from "react";
import { FigmaButton, FigmaCard } from "@/components/base";
import { AlertTriangle } from "lucide-react";

export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Log the error to an error reporting service if needed
    console.error(error);
  }, [error]);

  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen bg-[var(--surface-page)] flex items-center justify-center p-6 font-nunito">
      <div className="w-full max-w-md">
        <FigmaCard className="text-center">
          <div className="flex justify-center mb-6">
            <div className="w-16 h-16 bg-red-50 dark:bg-red-950/40 rounded-full flex items-center justify-center">
              <AlertTriangle className="w-8 h-8 text-figma-red" aria-hidden="true" />
            </div>
          </div>
          <h1 className="text-2xl font-editorial-italic font-normal text-[var(--ink-strong)] mb-8">
            Something went wrong!
          </h1>
          <div className="flex flex-col gap-3">
            <FigmaButton onClick={() => reset()} className="w-full justify-center">
              Try Again
            </FigmaButton>
            <FigmaButton variant="secondary" onClick={() => window.location.href = "/"} className="w-full justify-center">
              Go to Home
            </FigmaButton>
          </div>
        </FigmaCard>
      </div>
    </main>
  );
}
