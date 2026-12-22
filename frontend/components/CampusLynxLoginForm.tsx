"use client";

import React, { useState, useMemo, useEffect } from "react";
import { formatEnrollment, isValidEnrollment } from "@/utils/formatters";
import type { AuthError } from "@/hooks/useAuthFlow";
import { Eye, EyeOff, RotateCw, AlertCircle } from "lucide-react";
import { Typing } from "@/components/loading-ui/typing";
import { BrandMark } from "./LoginIllustration";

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

const inputBase =
  "w-full rounded-[12px] border border-[#3D4A42] bg-[#1B211D] px-4 py-2 min-h-[46px] text-sm text-[#DEE4DE] placeholder:text-[#BCCAC0] hover:border-[#87948B] focus:border-[#68DBA9] focus:ring-1 focus:ring-[#68DBA9] focus:outline-none focus:shadow-none transition-all duration-200 ease-out disabled:opacity-60";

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

  const enrollmentInvalid = error?.field === "enrollment";

  return (
    <div className="w-full flex flex-col gap-3.5">
      {/* Compact Brand Header (Visible on < lg viewports) */}
      <div className="flex lg:hidden items-center" aria-label="JUET Nexus">
        <BrandMark />
      </div>

      <div>
        <h1
          className="text-[26px] leading-[34px] lg:text-[24px] lg:leading-[32px] font-semibold tracking-[-0.4px] lg:tracking-[-0.25px] text-[#DEE4DE]"
          style={{ fontFamily: "var(--font-stitch-display), var(--font-jakarta), sans-serif" }}
        >
          Sign into JUET Nexus
        </h1>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
        {/* Enrollment Number */}
        <div className="flex flex-col gap-1 w-full">
          <input
            id="enrollment"
            type="text"
            value={enrollment}
            onChange={handleEnrollmentChange}
            onBlur={() => setTouched((prev) => ({ ...prev, enrollment: true }))}
            placeholder="Enrollment num"
            disabled={isLoading}
            aria-label="Enrollment num"
            aria-invalid={enrollmentInvalid}
            aria-describedby={enrollmentInvalid ? "enrollment-hint" : undefined}
            autoFocus
            autoComplete="username"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            className={`${inputBase} tracking-wider uppercase ${enrollmentInvalid ? "border-[#FFB4AB] focus:border-[#FFB4AB] focus:ring-[#FFB4AB]" : ""
              }`}
            style={{ fontFamily: "var(--font-stitch-mono), ui-monospace, monospace" }}
          />
          {error?.field === "enrollment" && (
            <p id="enrollment-hint" role="alert" className="text-xs text-[#FFB4AB]">
              {error.message}
            </p>
          )}
        </div>

        {/* Password */}
        <div className="flex flex-col gap-1 w-full">
          <div className="relative flex items-center w-full">
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={handlePasswordChange}
              onBlur={() => setTouched((prev) => ({ ...prev, password: true }))}
              placeholder="Password"
              disabled={isLoading}
              aria-label="Password"
              aria-invalid={error?.field === "password"}
              aria-describedby={error?.field === "password" ? "password-error" : undefined}
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              className={`${inputBase} pr-12 ${error?.field === "password"
                ? "border-[#FFB4AB] focus:border-[#FFB4AB] focus:ring-[#FFB4AB]"
                : ""
                }`}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-1 inline-flex items-center justify-center rounded-full min-w-[40px] min-h-[40px] text-[#BCCAC0] hover:bg-[#252B28] hover:text-[#DEE4DE] active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] transition-all duration-200 cursor-pointer touch-manipulation"
            >
              {showPassword ? (
                <EyeOff className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Eye className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
          {error?.field === "password" && (
            <p id="password-error" role="alert" className="text-xs text-[#FFB4AB]">
              {error.message}
            </p>
          )}
        </div>

        {/* Security Captcha */}
        <div className="flex flex-col gap-2 w-full">
          <div className="flex items-center justify-between gap-2 rounded-[12px] border border-[#3D4A42] bg-white px-2 py-1 min-h-[48px] transition-colors duration-200">
            <div className="flex-1 flex items-center overflow-hidden rounded-[6px] select-none min-h-[40px]">
              {captchaImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={captchaImage}
                  alt="Security captcha"
                  className="h-10 max-w-[220px] w-auto object-contain rounded-[4px] contrast-125 select-none"
                />
              ) : isFetchingCaptcha ? (
                <div className="flex items-center gap-2 w-full px-2 text-xs text-[#3D4A42] font-medium animate-pulse">
                  <div className="w-4 h-4 border-2 border-[#171D19] border-t-transparent rounded-full animate-spin shrink-0" />
                  <span>Loading security captcha...</span>
                </div>
              ) : (
                <div className="flex items-center gap-2 w-full px-2 text-xs text-[#BA1A1A] font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Failed to load captcha.</span>
                  <button
                    type="button"
                    onClick={onRefreshCaptcha}
                    className="font-bold underline text-[#171D19] ml-1 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onRefreshCaptcha}
              disabled={isLoading || isFetchingCaptcha}
              title="Refresh security captcha"
              aria-label="Refresh security captcha"
              className="shrink-0 inline-flex items-center justify-center rounded-full min-w-[40px] min-h-[40px] text-[#171D19] hover:bg-[#E9EFE9] active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] transition-all duration-200 cursor-pointer touch-manipulation disabled:opacity-50"
            >
              <RotateCw className={`w-4 h-4 ${isFetchingCaptcha ? "animate-spin" : ""}`} aria-hidden="true" />
            </button>
          </div>

          <input
            id="captchaInput"
            type="text"
            value={captchaInput}
            onChange={handleCaptchaChange}
            onBlur={() => setTouched((prev) => ({ ...prev, captcha: true }))}
            placeholder="captcha "
            disabled={isLoading}
            aria-label="captcha"
            aria-invalid={error?.field === "captcha"}
            aria-describedby={error?.field === "captcha" ? "captcha-error" : undefined}
            maxLength={8}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            className={`${inputBase} tracking-wider ${error?.field === "captcha"
              ? "border-[#FFB4AB] focus:border-[#FFB4AB] focus:ring-[#FFB4AB]"
              : ""
              }`}
            style={{ fontFamily: "var(--font-stitch-mono), ui-monospace, monospace" }}
          />
          {error?.field === "captcha" && (
            <p id="captcha-error" role="alert" className="text-xs text-[#FFB4AB]">
              {error.message}
            </p>
          )}
        </div>

        {/* General Error Feedback */}
        {error && !error.field && (
          <div
            role="alert"
            aria-live="assertive"
            className="rounded-[12px] bg-[#93000A] px-4 py-2.5 text-xs text-[#FFDAD6] flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error.message}</span>
          </div>
        )}

        {/* Primary Sign In CTA */}
        <button
          type="submit"
          disabled={!isFormValid || isLoading}
          className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#68DBA9] text-[#003825] hover:bg-[#25A475] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] focus-visible:ring-offset-2 focus-visible:ring-offset-[#171D19] active:scale-[0.97] transition-all duration-200 px-6 py-2.5 min-h-[46px] text-sm font-semibold cursor-pointer touch-manipulation"
        >
          {isLoading ? (
            <>
              <span>Authenticating</span>
              <Typing size="xs" duration={0.7} className="text-[#003825]" />
            </>
          ) : (
            <span>Sign in</span>
          )}
        </button>

        {/* GitHub Link */}
        <div className="flex justify-center">
          <a
            href="https://github.com/AryanAnand-ux/JUET-Nexus"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="JUET Nexus on GitHub"
            className="inline-flex items-center justify-center rounded-full p-2 text-[#BCCAC0] hover:text-[#DEE4DE] hover:bg-[#252B28] active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] transition-all duration-200"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
              />
            </svg>
          </a>
        </div>
      </form>
    </div>
  );
}
