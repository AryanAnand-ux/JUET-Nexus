import { Typing } from "@/components/loading-ui/typing";

export default function Loading() {
  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen min-h-[100dvh] bg-[var(--surface-page)] flex items-center justify-center font-sans">
      <div className="flex flex-col items-center gap-3 text-center">
        <h1 className="sr-only">Loading JUET Nexus</h1>
        <Typing size="lg" duration={0.85} className="text-[var(--accent-text)]" />
        <p className="text-sm font-semibold text-[var(--ink-strong)]">Loading...</p>
      </div>
    </main>
  );
}
