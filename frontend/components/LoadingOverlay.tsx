/**
 * LoadingOverlay Component
 * Full-screen overlay shown while connecting or performing portal actions,
 * equipped with progressive loading feedback, timeout detection, and retry controls.
 */

import React, { useState, useEffect, useRef } from "react";
import clsx from "clsx";
import { Typing } from "@/components/loading-ui/typing";
import { AlertCircle, RotateCcw } from "lucide-react";
import { useDialogFocusTrap } from "@/hooks/useDialogFocusTrap";

export interface LoadingOverlayProps {
  isVisible: boolean;
  message?: string;
  timeoutMs?: number;
  onRetry?: () => void;
  onCancel?: () => void;
}

export const LoadingOverlay: React.FC<LoadingOverlayProps> = ({
  isVisible,
  message = "Connecting to your student portal...",
  timeoutMs = 45000,
  onRetry,
  onCancel,
}) => {
  const [elapsed, setElapsed] = useState(0);
  const [isTimedOut, setIsTimedOut] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);

  useDialogFocusTrap(isVisible, overlayRef, onCancel);

  useEffect(() => {
    if (!isVisible) {
      setElapsed(0);
      setIsTimedOut(false);
      return;
    }

    // Schedule updates only at UI message thresholds instead of ticking every 1s.
    const thresholds = [4000, 12000, 25000].filter((ms) => ms < timeoutMs);
    const timers = thresholds.map((ms) => setTimeout(() => setElapsed(ms + 1), ms));
    const timeoutTimer = setTimeout(() => {
      setElapsed(timeoutMs);
      setIsTimedOut(true);
    }, timeoutMs);

    return () => {
      timers.forEach(clearTimeout);
      clearTimeout(timeoutTimer);
    };
  }, [isVisible, timeoutMs]);

  if (!isVisible) return null;

  const getDynamicMessage = () => {
    if (elapsed > 25000) {
      return "Still establishing connection to university portal... Hang tight.";
    }
    if (elapsed > 12000) {
      return "Waiting for CampusLynx to respond (this may take a moment)...";
    }
    if (elapsed > 4000) {
      return "Establishing secure portal session...";
    }
    return message;
  };

  return (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label="Loading"
      tabIndex={-1}
      className={clsx(
        "fixed inset-0 bg-[var(--surface-page)]/95 backdrop-blur-sm focus:outline-none",
        "flex items-center justify-center z-[9999] transition-all duration-300"
      )}
    >
      <div className="flex flex-col items-center gap-6 text-center px-6 max-w-sm w-full animate-fade-in">
        {!isTimedOut ? (
          <>
            <Typing size="lg" duration={0.85} count={3} className="text-[var(--ink-strong)]" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[var(--ink-strong)] font-nunito tracking-wide">
                {getDynamicMessage()}
              </p>
            </div>
          </>
        ) : (
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900/40 bg-amber-50/80 dark:bg-amber-950/20 p-6 shadow-sm w-full space-y-4">
            <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/50 flex items-center justify-center mx-auto text-amber-600 dark:text-amber-400">
              <AlertCircle aria-hidden="true" className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                Portal connection delayed
              </h3>
              <p className="text-xs text-amber-700/80 dark:text-amber-400/80 mt-1">
                The university portal is responding slowly. You can retry or return to the form.
              </p>
            </div>
            <div className="flex items-center justify-center gap-3 pt-1">
              {onRetry && (
                <button
                  type="button"
                  onClick={() => {
                    setIsTimedOut(false);
                    setElapsed(0);
                    onRetry();
                  }}
                  className="px-4 py-2 rounded-xl bg-accent-primary text-white text-xs font-bold hover:bg-accent-primary/90 flex items-center gap-1.5 transition active:scale-95 shadow-sm"
                >
                  <RotateCcw aria-hidden="true" className="w-3.5 h-3.5" />
                  Try again
                </button>
              )}
                {onCancel && (
                <button
                  type="button"
                  onClick={onCancel}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-[var(--line-subtle)] text-xs font-semibold text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] transition active:scale-95"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

LoadingOverlay.displayName = "LoadingOverlay";

