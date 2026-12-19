"use client";

import React, { useState, useMemo, useEffect } from "react";
import { formatEnrollment, isValidEnrollment } from "@/utils/formatters";
import type { AuthError } from "@/hooks/useAuthFlow";
import { Eye, EyeOff, RotateCw, AlertCircle, ShieldCheck, User, Lock, ArrowRight } from "lucide-react";
import { Typing } from "@/components/loading-ui/typing";
import { TermsModal } from "./TermsModal";

interface CampusLynxLoginFormProps {
  captchaImage: string | null;
  isFetchingCaptcha?: boolean;
  onSubmitLogin: (credentials: {
    enrollment: string;
    password: string;
    captchaInput: string;
  }) => Promise<boolean | void>;
  onRefreshCaptcha: () => void;
  isLoading: boolean;
  error: AuthError | null;
  onErrorDismiss: () => void;
}

const inputBase = [
  "w-full bg-transparent border-0 p-0 text-sm text-[var(--ink-strong)] placeholder:text-[var(--ink-muted)] focus:ring-0 focus:outline-none focus:shadow-none disabled:opacity-60",
].join(" ");

const fieldShell = [
  "flex items-center border border-[var(--line-subtle)] rounded-xl px-4 py-3 bg-[var(--surface-card)] transition-colors duration-150",
  "focus-within:border-[var(--focus-ring)] focus-within:ring-2 focus-within:ring-[var(--focus-ring)]",
].join(" ");

export function CampusLynxLoginForm({
  captchaImage,
  isFetchingCaptcha = false,
  onSubmitLogin,
  onRefreshCaptcha,
  isLoading,
  error,
  onErrorDismiss,
}: CampusLynxLoginFormProps) {
  const [enrollment, setEnrollment] = useState("");
  const [password, setPassword] = useState("");
  const [captchaInput, setCaptchaInput] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isTermsOpen, setIsTermsOpen] = useState(false);
  const [touched, setTouched] = useState({
    enrollment: false,
    password: false,
    captcha: false,
  });

  // Clear stale captcha on refresh/error while preserving credentials.
  useEffect(() => {
    setCaptchaInput("");
  }, [captchaImage]);

  const handleEnrollmentChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setEnrollment(formatEnrollment(e.target.value));
    if (error?.field === "enrollment") onErrorDismiss();
  };

  const handlePasswordChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setPassword(e.target.value);
    if (error?.field === "password") onErrorDismiss();
  };

  const handleCaptchaChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setCaptchaInput(e.target.value);
    if (error?.field === "captcha") onErrorDismiss();
  };

  const isFormValid = useMemo(
    () => isValidEnrollment(enrollment) && password.length > 0 && captchaInput.trim().length > 0,
    [enrollment, password, captchaInput]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ enrollment: true, password: true, captcha: true });

    if (isFormValid && !isLoading) {
      onSubmitLogin({
        enrollment,
        password,
        captchaInput: captchaInput.trim(),
      });
    }
  };

  return (
    <div className="w-full">
      <header className="text-center mb-7">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/apple-touch-icon.png" alt="JUET Nexus" className="mx-auto mb-4 rounded-2xl shadow-sm" width={72} height={72} />
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--ink-strong)] tracking-tight">
          Sign In to JUET Nexus
        </h1>
      </header>

      {error && !error.field && (
        <div
          role="alert"
          aria-live="assertive"
          className="mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-3"
        >
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm font-semibold text-rose-700">{error.message}</p>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label
            htmlFor="enrollment"
            className="block text-xs font-semibold text-[var(--ink-muted)] mb-1.5"
          >
            Enrollment Number
          </label>
          <div
            className={`${fieldShell} ${
              (touched.enrollment && !isValidEnrollment(enrollment)) ||
              error?.field === "enrollment"
                ? "border-rose-300 focus-within:border-rose-400 focus-within:shadow-[0_0_0_3px_rgba(244,63,94,0.12)]"
                : ""
            }`}
          >
            <span className="text-[var(--ink-muted)] mr-3 flex items-center">
              <User className="w-4 h-4" aria-hidden="true" />
            </span>
            <input
              id="enrollment"
              type="text"
              value={enrollment}
              onChange={handleEnrollmentChange}
              onBlur={() => setTouched((prev) => ({ ...prev, enrollment: true }))}
              placeholder="Enter your enrollment number"
              disabled={isLoading}
              aria-invalid={
                (touched.enrollment && !isValidEnrollment(enrollment)) ||
                error?.field === "enrollment"
              }
              aria-describedby={
                (touched.enrollment && !isValidEnrollment(enrollment)) ||
                error?.field === "enrollment"
                  ? "enrollment-hint"
                  : undefined
              }
              autoFocus
              autoComplete="username"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              className={`${inputBase} font-mono tracking-wider uppercase`}
            />
          </div>
          {error?.field === "enrollment" ? (
            <p id="enrollment-hint" role="alert" className="mt-1.5 text-xs font-medium text-rose-600">
              {error.message}
            </p>
          ) : touched.enrollment && !isValidEnrollment(enrollment) ? (
            <p id="enrollment-hint" role="alert" className="mt-1.5 text-xs font-medium text-rose-600">
              Enter a valid enrollment number (at least 6 letters/digits, e.g. 24BCS100).
            </p>
          ) : null}
        </div>

        <div>
          <label
            htmlFor="password"
            className="block text-xs font-semibold text-[var(--ink-muted)] mb-1.5"
          >
            Password
          </label>
          <div className={`${fieldShell} ${error?.field === "password" ? "border-rose-300 focus-within:border-rose-400 focus-within:shadow-[0_0_0_3px_rgba(244,63,94,0.12)]" : ""}`}>
            <span className="text-[var(--ink-muted)] mr-3 flex items-center">
              <Lock className="w-4 h-4" aria-hidden="true" />
            </span>
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={handlePasswordChange}
              onBlur={() => setTouched((prev) => ({ ...prev, password: true }))}
              placeholder="Enter your password"
              disabled={isLoading}
              aria-invalid={error?.field === "password"}
              aria-describedby={error?.field === "password" ? "password-error" : undefined}
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              className={inputBase}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="p-1.5 min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-strong)] transition-colors cursor-pointer touch-manipulation active:scale-95"
            >
              {showPassword ? (
                <EyeOff className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Eye className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
          {error?.field === "password" && (
            <p id="password-error" role="alert" className="mt-1.5 text-xs font-medium text-rose-600">
              {error.message}
            </p>
          )}
        </div>

        <div>
          <div className="flex justify-between items-center mb-1.5">
            <label
              htmlFor="captchaInput"
              className="block text-xs font-semibold text-[var(--ink-muted)]"
            >
              Security Captcha
            </label>
            <span className="text-[11px] text-[var(--ink-muted)] font-medium">Case-sensitive</span>
          </div>

          <div className={`${fieldShell} ${error?.field === "captcha" ? "border-rose-300 focus-within:border-rose-400 focus-within:shadow-[0_0_0_3px_rgba(244,63,94,0.12)]" : ""}`}>
            <span className="text-[var(--ink-muted)] mr-3 flex items-center">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            </span>
            <input
              id="captchaInput"
              type="text"
              value={captchaInput}
              onChange={handleCaptchaChange}
              onBlur={() => setTouched((prev) => ({ ...prev, captcha: true }))}
              placeholder="Enter code"
              disabled={isLoading}
              aria-invalid={error?.field === "captcha"}
              aria-describedby={error?.field === "captcha" ? "captcha-error" : undefined}
              maxLength={8}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              className={`${inputBase} min-w-0 flex-1 font-mono tracking-wider`}
            />
          </div>

          <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-[var(--line-subtle)] bg-[var(--surface-subtle)] px-3 py-2 min-h-[72px]">
            {captchaImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={captchaImage}
                alt="Captcha"
                className="h-16 max-w-[240px] w-auto object-contain rounded filter contrast-125 select-none"
              />
            ) : isFetchingCaptcha ? (
              <div className="flex items-center justify-center gap-2 w-full text-xs text-[var(--ink-muted)] font-medium animate-pulse h-16">
                <div className="w-4 h-4 border-2 border-[#17171A] border-t-transparent rounded-full animate-spin" />
                <span>Loading security captcha...</span>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2 w-full text-xs text-rose-600 font-medium h-16">
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                <span>Failed to load captcha.</span>
                <button
                  type="button"
                  onClick={onRefreshCaptcha}
                  className="font-bold underline text-[var(--ink-strong)] hover:text-[#262626] ml-1 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onRefreshCaptcha}
              disabled={isLoading || isFetchingCaptcha}
              title="Refresh Captcha"
              aria-label="Refresh Captcha"
              className="p-2.5 min-w-[44px] min-h-[44px] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-strong)] hover:bg-white rounded-lg border border-transparent hover:border-[var(--line-subtle)] transition-all cursor-pointer touch-manipulation active:scale-95 disabled:opacity-50"
            >
              <RotateCw className={`w-5 h-5 ${isFetchingCaptcha ? "animate-spin" : ""}`} />
            </button>
          </div>
          {error?.field === "captcha" && (
            <p id="captcha-error" role="alert" className="mt-1.5 text-xs font-medium text-rose-600">
              {error.message}
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={!isFormValid || isLoading}
          className="w-full py-3.5 px-4 rounded-xl bg-midnight hover:bg-neutral-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-sm shadow-md transition duration-150 ease-in-out flex items-center justify-center gap-2 cursor-pointer touch-manipulation active:scale-[0.98]"
        >
          {isLoading ? (
            <>
              <span>Authenticating</span>
              <Typing size="xs" duration={0.7} className="text-white/90" />
            </>
          ) : (
            <>
              <span>Sign In</span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>

        <div className="pt-2 text-center">
          <p className="text-xs text-[var(--ink-muted)]">
            By continuing, you agree to our{" "}
            <button
              type="button"
              onClick={() => setIsTermsOpen(true)}
              className="font-semibold text-[var(--ink-strong)] hover:underline underline-offset-2 cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Terms &amp; Conditions
            </button>
          </p>
        </div>
      </form>

      <TermsModal isOpen={isTermsOpen} onClose={() => setIsTermsOpen(false)} />
    </div>
  );
}
