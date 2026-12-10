"use client";

import React, { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

const DISMISS_KEY = "juet.pwa.install.dismissed.v1";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    __deferredInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia?.("(display-mode: standalone)").matches === true
  );
}

function isIosSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isWebKit = /WebKit/i.test(ua) && !/CriOS|FxiOS|OPiOS|EdgiOS/i.test(ua);
  return isIos && isWebKit;
}

/**
 * Dismissible PWA installation banner:
 *  - Uses `beforeinstallprompt` on Chromium browsers (Android / Desktop).
 *  - Shows an "Add to Home Screen" instruction on iOS Safari when not installed.
 */
export const PwaInstallBanner: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosTip, setShowIosTip] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined" || isStandaloneMode()) return;
    try {
      if (localStorage.getItem(DISMISS_KEY) === "1") return;
    } catch {
      return;
    }

    setDismissed(false);

    if (isIosSafari()) {
      setShowIosTip(true);
      return;
    }

    if (window.__deferredInstallPrompt) {
      setDeferredPrompt(window.__deferredInstallPrompt);
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__deferredInstallPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const onCaptured = () => {
      if (window.__deferredInstallPrompt) {
        setDeferredPrompt(window.__deferredInstallPrompt);
      }
    };

    const onInstalled = () => {
      window.__deferredInstallPrompt = null;
      setDeferredPrompt(null);
      setDismissed(true);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("juet:pwa-install-available", onCaptured);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("juet:pwa-install-available", onCaptured);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    setDeferredPrompt(null);
    setShowIosTip(false);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        setDismissed(true);
      }
    } catch {
      /* ignore */
    } finally {
      window.__deferredInstallPrompt = null;
      setDeferredPrompt(null);
    }
  };

  if (dismissed || (!deferredPrompt && !showIosTip)) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="Install JUET Nexus app"
      className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-card)] px-3.5 py-2.5 text-xs text-[var(--ink-strong)] shadow-sm"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {showIosTip ? (
          <Share className="w-4 h-4 shrink-0 text-[var(--ink-strong)]" aria-hidden="true" />
        ) : (
          <Download className="w-4 h-4 shrink-0 text-[var(--ink-strong)]" aria-hidden="true" />
        )}
        <span className="truncate">
          {showIosTip
            ? "Install JUET Nexus: tap Share, then Add to Home Screen."
            : "Install JUET Nexus for faster launch and offline access."}
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {deferredPrompt && (
          <button
            type="button"
            onClick={handleInstall}
            className="px-2.5 py-1 rounded-lg bg-accent-primary text-white font-semibold hover:opacity-90 transition-opacity cursor-pointer"
          >
            Install
          </button>
        )}
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss install prompt"
          className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-strong)] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
