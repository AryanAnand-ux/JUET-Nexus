/**
 * Root Route Page (One-Hop Architecture)
 * Checks localStorage session synchronously and routes to /dashboard or /login.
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
    <div className="min-h-screen bg-midnight flex items-center justify-center">
      <div className="flex flex-col items-center text-white space-y-3">
        <Typing size="lg" duration={0.85} className="text-white" />
        <p className="text-sm font-semibold tracking-wide">Loading JUET Nexus…</p>
      </div>
    </div>
  );
}
