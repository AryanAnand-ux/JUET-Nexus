/**
 * useAuthFlow Hook (One-Hop Architecture)
 *
 * Drives CampusLynx authentication directly from the browser via /api/proxy/*:
 *   1. GET  /api/proxy/token/getcaptcha
 *   2. POST /api/proxy/token/pretoken-check   (plain JSON + Authorization: Bearer )
 *   3. POST /api/proxy/token/generatewebtoken (plain JSON + Authorization: Bearer )
 *   4. Persist session + encrypted password in localStorage for silent recovery
 */

"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { markSessionFresh } from "@/hooks/useSessionKeepAlive";
import {
  getCaptcha,
  preTokenCheck,
  generateWebToken,
  type PortalCaptcha,
} from "@/lib/portalClient";
import { saveCredentials } from "@/lib/session";
import { ensureSessionCachesCleaned } from "@/lib/cacheCleanup";
import { PortalError } from "@/lib/errors";

interface CaptchaState {
  image: string;
  sessionToken: string;
  captchaValue: string | null;
  raw: PortalCaptcha;
}

export interface AuthError {
  field?: string;
  message: string;
}

export interface UseAuthFlowReturn {
  isLoading: boolean;
  isFetchingCaptcha: boolean;
  captcha: CaptchaState | null;
  error: AuthError | null;
  isAuthenticated: boolean;
  fetchCaptcha: (options?: { keepError?: boolean }) => Promise<void>;
  submitLogin: (credentials: {
    enrollment: string;
    password: string;
    captchaInput: string;
  }) => Promise<boolean>;
  clearError: () => void;
  cancelAuth: () => void;
}

function toDataUri(image: string): string {
  if (!image) return "";
  return image.startsWith("data:") ? image : `data:image/png;base64,${image}`;
}

export function useAuthFlow(): UseAuthFlowReturn {
  const router = useRouter();

  const [isLoading, setIsLoading] = useState(false);
  const [isFetchingCaptcha, setIsFetchingCaptcha] = useState(true);
  const [captcha, setCaptcha] = useState<CaptchaState | null>(null);
  const [error, setError] = useState<AuthError | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const authAbortRef = useRef<AbortController | null>(null);
  const captchaAbortRef = useRef<AbortController | null>(null);

  const completeLogin = useCallback(
    async (enrollment: string, password: string) => {
      // Never block navigation on IndexedDB; race against 1.5s timeout
      await Promise.race([
        saveCredentials(enrollment.toUpperCase(), password),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
      markSessionFresh();
      setIsAuthenticated(true);
      router.push("/dashboard");
    },
    [router]
  );

  const fetchCaptcha = useCallback(async (options?: { keepError?: boolean }) => {
    captchaAbortRef.current?.abort();
    const controller = new AbortController();
    captchaAbortRef.current = controller;

    setIsFetchingCaptcha(true);
    if (!options?.keepError) {
      setError(null);
    }

    let lastError: unknown = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (controller.signal.aborted) return;
      try {
        const raw = await getCaptcha(controller.signal);
        if (controller.signal.aborted) return;
        setCaptcha({
          image: toDataUri(raw.image),
          sessionToken: raw.hidden,
          captchaValue: null,
          raw,
        });
        setIsFetchingCaptcha(false);
        return;
      } catch (err) {
        if (controller.signal.aborted) return;
        lastError = err;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 800));
        }
      }
    }

    if (controller.signal.aborted) return;
    const message =
      lastError instanceof PortalError
        ? lastError.message
        : "Portal connection timed out or is unavailable. Please click refresh to retry.";

    setError({ message });
    setIsFetchingCaptcha(false);
  }, []);

  const submitLogin = useCallback(
    async (credentials: {
      enrollment: string;
      password: string;
      captchaInput: string;
    }): Promise<boolean> => {
      if (!captcha) {
        setError({ message: "Captcha not loaded. Please refresh." });
        return false;
      }

      authAbortRef.current?.abort();
      const controller = new AbortController();
      authAbortRef.current = controller;

      setIsLoading(true);
      setError(null);
      const enrollment = credentials.enrollment.trim().toUpperCase();

      try {
        const cachesClean = await ensureSessionCachesCleaned();
        if (controller.signal.aborted) return false;
        if (!cachesClean) {
          setError({
            message: "Unable to clear previous session cache. Please retry.",
          });
          return false;
        }

        const pre = await preTokenCheck(
          {
            username: enrollment,
            usertype: "S",
            captcha: { ...captcha.raw, captcha: credentials.captchaInput.trim() },
          },
          controller.signal
        );

        if (pre.otppwd !== "PWD") {
          setError({
            message:
              "This account requires an emailed one-time password, which is not supported yet.",
          });
          await fetchCaptcha({ keepError: true });
          return false;
        }

        await generateWebToken(
          {
            otppwd: pre.otppwd,
            username: enrollment,
            passwordotpvalue: credentials.password,
            random: pre.random,
          },
          controller.signal
        );

        await completeLogin(enrollment, credentials.password);
        return true;
      } catch (err) {
        if (controller.signal.aborted) {
          return false;
        }
        if (err instanceof PortalError) {
          if (err.code === "INVALID_PASSWORD") {
            setError({ field: "password", message: err.message });
          } else if (err.code === "INVALID_CAPTCHA") {
            setError({ field: "captcha", message: err.message });
          } else {
            setError({ message: err.message });
          }
        } else {
          setError({ message: "An unexpected error occurred. Please try again." });
        }
        await fetchCaptcha({ keepError: true });
        return false;
      } finally {
        if (authAbortRef.current === controller) {
          setIsLoading(false);
        }
      }
    },
    [captcha, fetchCaptcha, completeLogin]
  );

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const cancelAuth = useCallback(() => {
    authAbortRef.current?.abort();
    authAbortRef.current = null;
    setIsLoading(false);
    setError(null);
  }, []);

  useEffect(() => {
    fetchCaptcha();
    return () => {
      captchaAbortRef.current?.abort();
      authAbortRef.current?.abort();
    };
  }, [fetchCaptcha]);

  return {
    isLoading,
    isFetchingCaptcha,
    captcha,
    error,
    isAuthenticated,
    fetchCaptcha,
    submitLogin,
    clearError,
    cancelAuth,
  };
}
