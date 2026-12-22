"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { LoadingOverlay } from "@/components/LoadingOverlay";
import { CampusLynxLoginForm } from "@/components/CampusLynxLoginForm";
import { LoginIllustration } from "@/components/LoginIllustration";
import { TermsModal } from "@/components/TermsModal";
import { useAuthFlow } from "@/hooks/useAuthFlow";
import { loadSession } from "@/lib/session";

const LOGIN_FAQS = [
  {
    q: "What is JUET Nexus?",
    a: "JUET Nexus is a fast, mobile-friendly student portal client for Jaypee University of Engineering and Technology (JUET), Guna. It connects directly to CampusLynx ERP to show your JUET attendance, marks, results, exam timetable, and SGPA.",
  },
  {
    q: "Is this the official JUET WebKiosk / Student Portal?",
    a: "No, JUET Nexus is an independent, student-built interface for the official JUET WebKiosk (CampusLynx ERP). All academic data is fetched directly from the university portal using your own credentials.",
  },
  {
    q: "How does the JUET attendance & safe-bunk calculator work?",
    a: "JUET Nexus calculates your live attendance percentage across lectures, tutorials, and labs, and shows how many classes you can safely skip or must attend to meet your custom target (default 75%).",
  },
  {
    q: "Are my JUET ERP login credentials safe?",
    a: "Yes. Your password is encrypted on your device using WebCrypto AES-GCM and never stored on any third-party server. Requests go directly to CampusLynx ERP over HTTPS.",
  },
] as const;

export default function LoginPage() {
  const router = useRouter();
  const [isTermsOpen, setIsTermsOpen] = useState(false);
  const [isFaqOpen, setIsFaqOpen] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(null);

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
      className="min-h-screen min-h-[100dvh] grid grid-cols-1 lg:grid-cols-2 bg-[#0F1511] overflow-x-hidden focus:outline-none"
    >
      <LoadingOverlay
        isVisible={isLoading}
        message="Authenticating with student portal..."
        timeoutMs={45000}
        onCancel={cancelAuth}
      />

      <LoginIllustration />

      <main className="flex flex-col justify-between lg:justify-center items-center px-6 py-4 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] bg-[#171D19]">
        <div className="w-full max-w-[380px] flex flex-col gap-3.5 my-auto lg:my-0">
          <CampusLynxLoginForm
            captchaImage={captcha?.image || null}
            isFetchingCaptcha={isFetchingCaptcha}
            onSubmitLogin={submitLogin}
            onRefreshCaptcha={fetchCaptcha}
            isLoading={isLoading}
            error={error}
            onErrorDismiss={clearError}
          />

          <div className="flex flex-col gap-2.5 pt-3 border-t border-[#3D4A42]">
            <p className="text-xs text-[#BCCAC0] text-center text-pretty">
              By continuing, you agree to our{" "}
              <button
                type="button"
                onClick={() => setIsTermsOpen(true)}
                className="inline-block text-[#DEE4DE] font-medium hover:text-[#68DBA9] active:scale-95 underline underline-offset-2 transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] rounded-sm"
              >
                Terms &amp; Conditions
              </button>
              .
            </p>

            <button
              type="button"
              aria-expanded={isFaqOpen}
              aria-controls="login-faq-drawer"
              onClick={() => setIsFaqOpen((prev) => !prev)}
              className="w-full inline-flex items-center justify-center gap-2 rounded-full border border-[#3D4A42] bg-[#171D19] text-[#DEE4DE] hover:bg-[#1B211D] hover:border-[#87948B] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] transition-all duration-200 px-6 py-2 min-h-[44px] text-sm font-semibold cursor-pointer"
            >
              <span>About JUET Nexus &amp; FAQs</span>
              <ChevronDown
                className={`w-4 h-4 text-[#BCCAC0] transition-transform duration-300 ${
                  isFaqOpen ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            {isFaqOpen && (
              <div
                id="login-faq-drawer"
                className="rounded-[12px] border border-[#3D4A42] bg-[#1B211D] p-3.5 flex flex-col divide-y divide-[#3D4A42]"
              >
                {LOGIN_FAQS.map((item, idx) => {
                  const open = openFaqIndex === idx;
                  return (
                    <div
                      key={item.q}
                      className={
                        idx === 0
                          ? "pb-2"
                          : idx === LOGIN_FAQS.length - 1
                          ? "pt-2"
                          : "py-2"
                      }
                    >
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpenFaqIndex(open ? null : idx)}
                        className="flex items-center justify-between gap-2 text-left w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] rounded-[6px] py-1 text-[13px] font-medium text-[#DEE4DE] hover:text-[#68DBA9] transition-colors"
                      >
                        <span>{item.q}</span>
                        <ChevronDown
                          className={`w-4 h-4 shrink-0 text-[#BCCAC0] transition-transform duration-200 ${
                            open ? "rotate-180" : ""
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                      {open && (
                        <p className="pt-1.5 text-xs text-[#BCCAC0] leading-relaxed text-pretty">
                          {item.a}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </main>

      <TermsModal isOpen={isTermsOpen} onClose={() => setIsTermsOpen(false)} />
    </div>
  );
}
