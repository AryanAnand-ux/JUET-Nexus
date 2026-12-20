"use client";

import React, { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

const DISMISS_KEY = "juet.pwa.install.dismissed.v1";
const TWA_SESSION_KEY = "juet.twa.mode";
const ANDROID_APK_URL =
  "https://github.com/AryanAnand-ux/JUET-Nexus/releases/latest/download/juet-nexus-release.apk";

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
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    window.matchMedia?.("(display-mode: fullscreen)").matches === true
  );
}

function isTwaMode(): boolean {
  if (typeof document === "undefined") return false;
  if (document.referrer.startsWith("android-app://")) {
    try {
      sessionStorage.setItem(TWA_SESSION_KEY, "1");
    } catch {
      /* ignore */
    }
    return true;
  }
  try {
    return sessionStorage.getItem(TWA_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

function isAndroid(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android/i.test(navigator.userAgent);
}

function isIosSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isWebKit = /WebKit/i.test(ua) && !/CriOS|FxiOS|OPiOS|EdgiOS/i.test(ua);
  return isIos && isWebKit;
}

export const PwaInstallBanner: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosTip, setShowIosTip] = useState(false);
  const [showAndroidApk, setShowAndroidApk] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined" || isStandaloneMode() || isTwaMode()) {
      return;
    }
    try {
      if (localStorage.getItem(DISMISS_KEY) === "1") return;
    } catch {
      return;
    }

    setDismissed(false);

    if (isAndroid()) {
      setShowAndroidApk(true);
      return;
    }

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
    setShowAndroidApk(false);
    setDownloadError(null);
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

  const handleAndroidDownload = () => {
    setDownloadError(null);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setDownloadError("You appear to be offline. Connect to the internet to download the APK.");
      return;
    }

    try {
      const opened = window.open(ANDROID_APK_URL, "_blank", "noopener,noreferrer");
      if (!opened) {
        window.location.assign(ANDROID_APK_URL);
      }
    } catch {
      setDownloadError("Could not start the APK download. Please try again.");
    }
  };

  if (dismissed || (!deferredPrompt && !showIosTip && !showAndroidApk)) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="Install JUET Nexus app"
      className={`mb-4 flex items-center justify-between gap-3 rounded-xl surface-card px-3.5 py-2.5 text-xs text-[var(--ink-strong)] shadow-sm ${
        showAndroidApk ? "flex-wrap sm:flex-nowrap gap-2.5 sm:gap-3" : ""
      }`}
    >
      <div
        className={`flex gap-2.5 min-w-0 ${
          showAndroidApk ? "items-start sm:items-center flex-1 min-w-[200px]" : "items-center"
        }`}
      >
        {showIosTip ? (
          <Share className="w-4 h-4 shrink-0 text-accent-primary" aria-hidden="true" />
        ) : (
          <Download
            className={`w-4 h-4 shrink-0 text-accent-primary ${showAndroidApk ? "mt-0.5 sm:mt-0" : ""}`}
            aria-hidden="true"
          />
        )}
        {showAndroidApk ? (
          <div className="min-w-0">
            <p className="font-semibold text-[var(--ink-strong)] leading-snug">
              Get JUET Nexus for Android
            </p>
            <p className="text-[var(--ink-muted)] leading-snug mt-0.5">
              Install the official Android app for a better, full-screen experience.
            </p>
            {downloadError && (
              <p role="alert" className="text-red-500 dark:text-red-400 mt-1 leading-snug">
                {downloadError}
              </p>
            )}
          </div>
        ) : (
          <span className="truncate">
            {showIosTip
              ? "Install JUET Nexus: tap Share, then Add to Home Screen."
              : "Install JUET Nexus for faster launch and offline access."}
          </span>
        )}
      </div>

      <div className={`flex items-center gap-1.5 shrink-0 ${showAndroidApk ? "ml-auto" : ""}`}>
        {showAndroidApk ? (
          <button
            type="button"
            onClick={handleAndroidDownload}
            className="px-2.5 py-1 rounded-lg bg-accent-primary text-white font-semibold hover:opacity-90 transition-opacity cursor-pointer"
          >
            Download APK
          </button>
        ) : (
          deferredPrompt && (
            <button
              type="button"
              onClick={handleInstall}
              className="px-2.5 py-1 rounded-lg bg-accent-primary text-white font-semibold hover:opacity-90 transition-opacity cursor-pointer"
            >
              Install
            </button>
          )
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
