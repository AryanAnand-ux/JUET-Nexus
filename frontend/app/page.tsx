/**
 * Root Route Page (One-Hop Architecture)
 * Checks localStorage session on mount and routes to /dashboard or /login.
 */

"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { loadSession } from "@/lib/session";
import { Typing } from "@/components/loading-ui/typing";

export default function RootPage() {
  const router = useRouter();

  useEffect(() => {
    const session = loadSession();
    if (session?.token && session?.enrollment) {
      router.replace("/dashboard");
    } else {
      router.replace("/login");
    }
  }, [router]);

  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen min-h-[100dvh] bg-midnight flex items-center justify-center">
      <div className="flex flex-col items-center text-white space-y-3">
        <h1 className="sr-only">JUET Nexus</h1>
        <Typing size="lg" duration={0.85} className="text-white" />
        <p className="text-sm font-semibold tracking-wide">Loading JUET Nexus…</p>
        <noscript>
          <p className="text-xs text-white/80">
            <a href="/login" className="underline text-white">
              Continue to JUET Nexus CampusLynx Login
            </a>
          </p>
        </noscript>
      </div>
    </main>
  );
}
