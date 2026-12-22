"use client";

import React, { useEffect, useRef } from "react";
import { X, FileText } from "lucide-react";
import { useDialogFocusTrap } from "@/hooks/useDialogFocusTrap";

export interface TermsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const TERMS_ITEMS = [
  {
    label: "Your data:",
    text: "We access your academic information from the official JUET portal. Your credentials stay on your device.",
  },
  {
    label: "Independent project:",
    text: "JUET Nexus is a student-built project, not an official JUET application.",
  },
  {
    label: "Accuracy:",
    text: "Information may vary if the university portal changes.",
  },
  {
    label: "Safe use:",
    text: "Keep your credentials private and use the app responsibly.",
  },
] as const;

export const TermsModal: React.FC<TermsModalProps> = ({ isOpen, onClose }) => {
  const modalRef = useRef<HTMLDivElement>(null);

  useDialogFocusTrap(isOpen, modalRef, onClose);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6 overflow-y-auto bg-[#0A0F0C]/80 backdrop-blur-sm">
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="terms-modal-title"
        tabIndex={-1}
        className="relative w-full max-w-[540px] rounded-t-[24px] sm:rounded-[24px] border border-[#3D4A42] bg-[#171D19] p-5 sm:p-6 shadow-2xl z-10 max-h-[92dvh] flex flex-col gap-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 focus:outline-none text-[#DEE4DE]"
      >
        <header className="flex items-center justify-between gap-4 pb-3 border-b border-[#3D4A42] shrink-0">
          <div className="flex items-center gap-3">

            <h2
              id="terms-modal-title"
              className="text-xl sm:text-2xl font-semibold tracking-[-0.25px] text-[#DEE4DE]"
              style={{ fontFamily: "var(--font-stitch-display), var(--font-jakarta), sans-serif" }}
            >
              Terms &amp; Conditions
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Terms and Conditions"
            className="min-w-[44px] min-h-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-[#BCCAC0] hover:bg-[#252B28] hover:text-[#DEE4DE] active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] transition-all duration-200 cursor-pointer touch-manipulation"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto space-y-4">
          <ul className="rounded-[16px] border border-[#3D4A42] bg-[#1B211D] p-4 space-y-3 text-sm leading-relaxed text-[#BCCAC0]">
            {TERMS_ITEMS.map((item) => (
              <li key={item.label} className="flex gap-2.5">
                <span className="mt-2 h-1.5 w-1.5 rounded-full bg-[#68DBA9] shrink-0" aria-hidden="true" />
                <span>
                  <strong className="font-semibold text-[#DEE4DE]">{item.label}</strong>{" "}
                  {item.text}
                </span>
              </li>
            ))}
          </ul>

          <p className="text-sm text-[#DEE4DE] leading-relaxed px-1">
            By continuing, you agree to access your own academic data through{" "}
            <span className="text-[#68DBA9] font-medium">JUET Nexus</span>.
          </p>
        </div>

        <footer className="flex items-center justify-end pt-3 border-t border-[#3D4A42] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto inline-flex items-center justify-center rounded-full bg-[#68DBA9] text-[#003825] hover:bg-[#25A475] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#68DBA9] focus-visible:ring-offset-2 focus-visible:ring-offset-[#171D19] transition-all duration-200 px-8 py-2.5 min-h-[44px] text-sm font-semibold cursor-pointer"
          >
            Continue
          </button>
        </footer>
      </div>
    </div>
  );
};
