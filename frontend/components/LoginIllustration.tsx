import React from "react";

export function BrandMark() {
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src="/icon-192x192.png"
      alt="JUET Nexus"
      width={40}
      height={40}
      className="w-10 h-10 rounded-[12px] shrink-0 object-cover transition-transform duration-200 ease-out hover:scale-105 select-none"
    />
  );
}

export function LoginIllustration() {
  return (
    <aside className="hidden lg:flex flex-col justify-between p-6 xl:p-8 border-r border-[#3D4A42] bg-[#0F1511] select-none">
      <header className="flex items-center" aria-label="JUET Nexus">
        <BrandMark />
      </header>

      <div className="flex flex-col items-center gap-6 my-auto py-2">
        <h1
          className="text-[36px] xl:text-[40px] leading-[44px] xl:leading-[48px] font-semibold tracking-[-0.75px] text-[#DEE4DE] text-center text-balance max-w-md"
          style={{ fontFamily: "var(--font-stitch-display), var(--font-jakarta), sans-serif" }}
        >
          Everything for your campus life,{" "}
          <span className="text-[#68DBA9]">all in one place</span>.
        </h1>

        <div className="w-full max-w-[340px] xl:max-w-[380px] rounded-[16px] overflow-hidden bg-[#0F1511]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/campus-portal-illustration.jpg"
            alt="Minimalist illustration of a JUET student working on a laptop with academic schedule and progress cards"
            className="w-full max-h-[34vh] object-contain rounded-[16px] transition-transform duration-500 ease-out hover:scale-[1.02] pointer-events-none select-none"
          />
        </div>
      </div>

      <footer className="flex items-center justify-between text-xs text-[#BCCAC0]">
        <span>Jaypee University of Engineering &amp; Technology</span>

      </footer>
    </aside>
  );
}
