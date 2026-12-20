"use client";

import React, { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";
import {
  ANDROID_APK_URL,
  GITHUB_LATEST_RELEASE_API,
  compareVersions,
  normalizeVersion,
  parseLatestApkRelease,
  type LatestApkRelease,
} from "@/utils/twaUpdate";

const DISMISS_KEY = "juet.pwa.install.dismissed.v1";
const TWA_SESSION_KEY = "juet.twa.mode";
const TWA_INSTALLED_VERSION_KEY = "juet.twa.installedVersion";
const TWA_UPDATE_DISMISS_KEY = "juet.twa.updateDismissedVersion.v1";
const TWA_UPDATE_CHECK_CACHE_KEY = "juet.twa.updateCheck.v1";
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const INITIAL_UPDATE_CHECK_DELAY_MS = 1500;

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

function resolveInstalledTwaVersion(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const paramVersion = normalizeVersion(params.get("twaVersion"));
    if (paramVersion) {
      localStorage.setItem(TWA_INSTALLED_VERSION_KEY, paramVersion);
      params.delete("twaVersion");
      const search = params.toString();
      const cleanUrl = `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`;
      window.history.replaceState(null, "", cleanUrl);
      return paramVersion;
    }
    const stored = normalizeVersion(localStorage.getItem(TWA_INSTALLED_VERSION_KEY));
    if (stored) return stored;
  } catch {
    /* ignore */
  }
  // v1.0.0 did not append ?twaVersion=...; any TWA launch without it is v1.0.0.
  return "1.0.0";
}

function readCachedUpdateCheck(): { checkedAt: number; release: LatestApkRelease | null } | null {
  try {
    const raw = localStorage.getItem(TWA_UPDATE_CHECK_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      checkedAt?: unknown;
      release?: { version?: unknown; downloadUrl?: unknown } | null;
    };
    if (typeof parsed.checkedAt !== "number") return null;
    const release =
      parsed.release &&
      typeof parsed.release.version === "string" &&
      typeof parsed.release.downloadUrl === "string"
        ? { version: parsed.release.version, downloadUrl: parsed.release.downloadUrl }
        : null;
    return { checkedAt: parsed.checkedAt, release };
  } catch {
    return null;
  }
}

export const PwaInstallBanner: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosTip, setShowIosTip] = useState(false);
  const [showAndroidApk, setShowAndroidApk] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<LatestApkRelease | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const twaActive = isTwaMode();
    if (twaActive) {
      if (!isAndroid()) return;

      const installedVersion = resolveInstalledTwaVersion();
      let cancelled = false;

      const applyRelease = (release: LatestApkRelease | null) => {
        if (cancelled || !release) return;
        if (compareVersions(release.version, installedVersion) <= 0) {
          setUpdateInfo(null);
          setDismissed(true);
          return;
        }
        try {
          if (localStorage.getItem(TWA_UPDATE_DISMISS_KEY) === release.version) {
            return;
          }
        } catch {
          return;
        }
        setUpdateInfo(release);
        setDismissed(false);
      };

      const checkForUpdate = async () => {
        if (cancelled) return;
        if (typeof navigator !== "undefined" && navigator.onLine === false) return;

        const cached = readCachedUpdateCheck();
        if (cached && Date.now() - cached.checkedAt < UPDATE_CHECK_INTERVAL_MS) {
          applyRelease(cached.release);
          return;
        }

        try {
          const res = await fetch(GITHUB_LATEST_RELEASE_API, {
            headers: { Accept: "application/vnd.github+json" },
            cache: "no-store",
          });
          if (!res.ok) return;
          const payload = await res.json();
          const release = parseLatestApkRelease(payload);
          try {
            localStorage.setItem(
              TWA_UPDATE_CHECK_CACHE_KEY,
              JSON.stringify({ checkedAt: Date.now(), release })
            );
          } catch {
            /* ignore */
          }
          applyRelease(release);
        } catch {
          /* ignore network/parse errors gracefully */
        }
      };

      const initialTimer = window.setTimeout(checkForUpdate, INITIAL_UPDATE_CHECK_DELAY_MS);
      const periodicTimer = window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);
      const onVisibility = () => {
        if (document.visibilityState === "visible") void checkForUpdate();
      };
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("online", checkForUpdate);

      return () => {
        cancelled = true;
        window.clearTimeout(initialTimer);
        window.clearInterval(periodicTimer);
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("online", checkForUpdate);
      };
    }

    if (isStandaloneMode()) {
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
    if (updateInfo) {
      const dismissedVersion = updateInfo.version;
      setUpdateInfo(null);
      setDismissed(true);
      setDownloadError(null);
      try {
        localStorage.setItem(TWA_UPDATE_DISMISS_KEY, dismissedVersion);
      } catch {
        /* ignore */
      }
      return;
    }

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

  const openApkDownload = (url: string) => {
    setDownloadError(null);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setDownloadError("You appear to be offline. Connect to the internet to download the APK.");
      return;
    }

    try {
      const opened = window.open(url, "_blank", "noopener,noreferrer");
      if (!opened) {
        window.location.assign(url);
      }
    } catch {
      setDownloadError("Could not start the APK download. Please try again.");
    }
  };

  const isAndroidCard = showAndroidApk || Boolean(updateInfo);

  if (dismissed || (!deferredPrompt && !showIosTip && !isAndroidCard)) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label={updateInfo ? "JUET Nexus Android update available" : "Install JUET Nexus app"}
      className={`mb-4 flex items-center justify-between gap-3 rounded-xl surface-card px-3.5 py-2.5 text-xs text-[var(--ink-strong)] shadow-sm ${
        isAndroidCard ? "flex-wrap sm:flex-nowrap gap-2.5 sm:gap-3" : ""
      }`}
    >
      <div
        className={`flex gap-2.5 min-w-0 ${
          isAndroidCard ? "items-start sm:items-center flex-1 min-w-[200px]" : "items-center"
        }`}
      >
        {showIosTip ? (
          <Share className="w-4 h-4 shrink-0 text-accent-primary" aria-hidden="true" />
        ) : (
          <Download
            className={`w-4 h-4 shrink-0 text-accent-primary ${isAndroidCard ? "mt-0.5 sm:mt-0" : ""}`}
            aria-hidden="true"
          />
        )}
        {updateInfo ? (
          <div className="min-w-0">
            <p className="font-semibold text-[var(--ink-strong)] leading-snug">
              Update Available (v{updateInfo.version})
            </p>
            <p className="text-[var(--ink-muted)] leading-snug mt-0.5">
              A newer version of JUET Nexus for Android is ready to install.
            </p>
            {downloadError && (
              <p role="alert" className="text-red-500 dark:text-red-400 mt-1 leading-snug">
                {downloadError}
              </p>
            )}
          </div>
        ) : showAndroidApk ? (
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

      <div className={`flex items-center gap-1.5 shrink-0 ${isAndroidCard ? "ml-auto" : ""}`}>
        {updateInfo ? (
          <>
            <button
              type="button"
              onClick={handleDismiss}
              className="px-2.5 py-1 rounded-lg border border-[var(--line-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink-strong)] font-medium transition-colors cursor-pointer"
            >
              Later
            </button>
            <button
              type="button"
              onClick={() => openApkDownload(updateInfo.downloadUrl)}
              className="px-2.5 py-1 rounded-lg bg-accent-primary text-white font-semibold hover:opacity-90 transition-opacity cursor-pointer"
            >
              Update Now
            </button>
          </>
        ) : showAndroidApk ? (
          <button
            type="button"
            onClick={() => openApkDownload(ANDROID_APK_URL)}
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
          aria-label={updateInfo ? "Dismiss update notification" : "Dismiss install prompt"}
          className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-strong)] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
