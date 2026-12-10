/**
 * Login Page
 * Entry point for user authentication
 */

"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { LoadingOverlay } from "@/components/LoadingOverlay";
import { CampusLynxLoginForm } from "@/components/CampusLynxLoginForm";
import { LoginIllustration } from "@/components/LoginIllustration";
import { useAuthFlow } from "@/hooks/useAuthFlow";
import { loadSession } from "@/lib/session";

export default function LoginPage() {
  const router = useRouter();

  const {
    isLoading,
    isFetchingCaptcha,
    captcha,
    error,
    fetchCaptcha,
    submitLogin,
    clearError,
    cancelAuth,
  } = useAuthFlow();

  // Redirect to dashboard if already logged in with a valid or recoverable client session.
  useEffect(() => {
    const session = loadSession();
    if (!session?.token || !session?.enrollment) return;

    const isExpired =
      session.tokenExpiry > 0 && Date.now() >= session.tokenExpiry * 1000;
    const hasSavedCreds = Boolean(localStorage.getItem("juet.credentials.v1"));
    if (isExpired && !hasSavedCreds) {
      return;
    }

    router.replace("/dashboard");
  }, [router]);

  return (
    <div
      id="main-content"
      tabIndex={-1}
      className="min-h-screen min-h-[100dvh] w-full bg-[var(--dashboard-background)] flex flex-col items-center justify-center gap-6 p-4 sm:p-6 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] focus:outline-none"
    >
      <LoadingOverlay
        isVisible={isLoading}
        message="Authenticating with student portal..."
        timeoutMs={45000}
        onCancel={cancelAuth}
      />

      <main className="w-full max-w-[960px] bg-white rounded-[2rem] md:rounded-[2.5rem] shadow-[0_25px_60px_-15px_rgba(15,23,42,0.35)] overflow-hidden flex flex-col md:flex-row border border-[#e4e6e3]">
        {/* Left illustration pane (hidden on mobile) */}
        <LoginIllustration />

        {/* Right form pane */}
        <section className="md:w-1/2 p-6 sm:p-8 md:p-10 lg:p-12 flex flex-col justify-center">
          <CampusLynxLoginForm
            captchaImage={captcha?.image || null}
            isFetchingCaptcha={isFetchingCaptcha}
            onSubmitLogin={submitLogin}
            onRefreshCaptcha={fetchCaptcha}
            isLoading={isLoading}
            error={error}
            onErrorDismiss={clearError}
          />
        </section>
      </main>

      <section
        aria-labelledby="login-faq-heading"
        className="w-full max-w-[960px] bg-white/95 rounded-[1.5rem] md:rounded-[2rem] shadow-[0_18px_45px_-15px_rgba(15,23,42,0.25)] border border-[#e4e6e3] px-6 py-4 sm:px-8 sm:py-5"
      >
        <details className="group/faq">
          <summary className="flex items-center justify-between gap-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
            <h2
              id="login-faq-heading"
              className="text-sm sm:text-base font-bold text-[var(--ink-body)] tracking-tight group-hover/faq:text-[var(--ink-strong)] transition-colors"
            >
              About JUET Nexus &amp; FAQs
            </h2>
            <ChevronDown className="w-4 h-4 shrink-0 text-[#5e6878] transition-transform duration-200 group-open/faq:rotate-180" aria-hidden="true" />
          </summary>

          <div className="mt-3 divide-y divide-[#e4e6e3]">
            <details className="group/item py-2.5">
              <summary className="flex items-center justify-between gap-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden text-xs sm:text-sm font-semibold text-[var(--ink-body)] hover:text-[var(--ink-strong)] transition-colors">
                <span>What is JUET Nexus?</span>
                <ChevronDown className="w-4 h-4 shrink-0 text-[#5e6878] transition-transform duration-200 group-open/item:rotate-180" aria-hidden="true" />
              </summary>
              <p className="mt-2 text-xs sm:text-sm text-[#5e6878] leading-relaxed">
                JUET Nexus is a fast, mobile-friendly student portal client for Jaypee University of Engineering and Technology (JUET), Guna. It connects directly to CampusLynx ERP to show your JUET attendance, marks, results, exam timetable, and SGPA.
              </p>
            </details>

            <details className="group/item py-2.5">
              <summary className="flex items-center justify-between gap-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden text-xs sm:text-sm font-semibold text-[var(--ink-body)] hover:text-[var(--ink-strong)] transition-colors">
                <span>Is this the official JUET WebKiosk / Student Portal?</span>
                <ChevronDown className="w-4 h-4 shrink-0 text-[#5e6878] transition-transform duration-200 group-open/item:rotate-180" aria-hidden="true" />
              </summary>
              <p className="mt-2 text-xs sm:text-sm text-[#5e6878] leading-relaxed">
                No, JUET Nexus is an independent, student-built interface for the official JUET WebKiosk (CampusLynx ERP). All academic data is fetched directly from the university portal using your own credentials.
              </p>
            </details>

            <details className="group/item py-2.5">
              <summary className="flex items-center justify-between gap-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden text-xs sm:text-sm font-semibold text-[var(--ink-body)] hover:text-[var(--ink-strong)] transition-colors">
                <span>How does the JUET attendance &amp; safe-bunk calculator work?</span>
                <ChevronDown className="w-4 h-4 shrink-0 text-[#5e6878] transition-transform duration-200 group-open/item:rotate-180" aria-hidden="true" />
              </summary>
              <p className="mt-2 text-xs sm:text-sm text-[#5e6878] leading-relaxed">
                JUET Nexus calculates your live attendance percentage across lectures, tutorials, and labs, and shows how many classes you can safely skip or must attend to meet your custom target (default 75%).
              </p>
            </details>

            <details className="group/item py-2.5">
              <summary className="flex items-center justify-between gap-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden text-xs sm:text-sm font-semibold text-[var(--ink-body)] hover:text-[var(--ink-strong)] transition-colors">
                <span>Are my JUET ERP login credentials safe?</span>
                <ChevronDown className="w-4 h-4 shrink-0 text-[#5e6878] transition-transform duration-200 group-open/item:rotate-180" aria-hidden="true" />
              </summary>
              <p className="mt-2 text-xs sm:text-sm text-[#5e6878] leading-relaxed">
                Yes. Your password is encrypted on your device using WebCrypto AES-GCM and never stored on any third-party server. Requests go directly to CampusLynx ERP over HTTPS.
              </p>
            </details>
          </div>
        </details>
      </section>
    </div>
  );
}
