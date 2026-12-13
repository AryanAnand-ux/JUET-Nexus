"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";

export interface ErrorBannerProps {
  error: { message: string; code?: string };
  onRetry?: () => void;
  onLogin?: () => void;
  className?: string;
}

export const ErrorBanner: React.FC<ErrorBannerProps> = ({
  error,
  onRetry,
  onLogin,
  className = "",
}) => {
  const isAuthError =
    error.code === "NO_SESSION" ||
    error.code === "UNAUTHORIZED" ||
    error.code === "INVALID_SESSION" ||
    error.code === "SESSION_EXPIRED" ||
    error.message?.toLowerCase().includes("authenticated");

  const showLogin = Boolean(onLogin && (isAuthError || error.code === "SESSION_RENEWING"));

  const displayMessage = isAuthError
    ? "Your session has expired. You can reconnect below or sign in again."
    : error.message;

  return (
    <div
      role="alert"
      className={`mb-6 border border-red-200 dark:border-red-900/50 rounded-2xl bg-red-50 dark:bg-red-950/30 p-4 flex items-start gap-3 shadow-sm ${className}`.trim()}
    >
      <AlertTriangle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-red-700 dark:text-red-300 font-nunito">
          {displayMessage}
        </p>
        {(onRetry || showLogin) && (
          <div className="mt-2 flex items-center gap-4">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="text-sm font-bold text-red-700 dark:text-red-300 underline underline-offset-2 hover:text-red-900 dark:hover:text-red-200 cursor-pointer"
              >
                Try again
              </button>
            )}
            {showLogin && (
              <button
                type="button"
                onClick={onLogin}
                className="text-sm font-bold text-brand-700 dark:text-brand-300 underline underline-offset-2 hover:text-brand-900 dark:hover:text-brand-200 cursor-pointer"
              >
                Sign in again
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
