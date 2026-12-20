import "../globals.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import Script from "next/script";
import { Plus_Jakarta_Sans, Playfair_Display } from "next/font/google";
import { ThemeEnforcer } from "../components/ThemeEnforcer";
import { AttendanceTargetProvider } from "../context/AttendanceTargetContext";
import { ToastProvider } from "../context/ToastContext";
import { TelemetryProviders } from "../components/TelemetryProviders";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-next-jakarta",
});

const playfair = Playfair_Display({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-next-playfair",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Dark is the only application theme; the login screen opts out via ThemeEnforcer.
  themeColor: "#1C1C1C",
};

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://juetnexus.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "JUET Nexus — Student Portal, Attendance & SGPA Hub",
    template: "%s | JUET Nexus",
  },
  description:
    "Fast, modern student portal client and academic dashboard for Jaypee University of Engineering and Technology (JUET). Instant CampusLynx attendance tracking, customizable safe-bunk calculations, exam schedule, and SGPA forecasting.",
  applicationName: "JUET Nexus",
  keywords: [
    "JUET",
    "JUET Nexus",
    "JUET student portal",
    "JUET CampusLynx",
    "JUET attendance",
    "JUET attendance calculator",
    "JUET bunk calculator",
    "Jaypee University of Engineering and Technology",
    "JUET Guna",
    "JUET SGPA calculator",
    "JUET exam schedule",
  ],
  alternates: {
    canonical: "/",
  },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "JUET Nexus",
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192x192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512x512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  openGraph: {
    title: "JUET Nexus — Student Portal & Real-Time Attendance Tracker",
    description:
      "Instant CampusLynx attendance tracking, customizable safe-bunk calculations, SGPA forecasting, and exam schedules for JUET students.",
    url: "/",
    siteName: "JUET Nexus",
    locale: "en_IN",
    type: "website",
    images: [
      {
        url: "/icon-512x512.png",
        width: 512,
        height: 512,
        alt: "JUET Nexus — CampusLynx Student Portal",
      },
    ],
  },
  twitter: {
    card: "summary",
    title: "JUET Nexus — Student Portal & Real-Time Attendance Tracker",
    description:
      "Instant CampusLynx attendance tracking, customizable safe-bunk calculations, SGPA forecasting, and exam schedules for JUET students.",
    images: ["/icon-512x512.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  verification: {
    google: "0niLebqPCbZ9SH5BLX0uP_S53oiuwx6Zrxmmw5xAWFM",
  },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebApplication",
      "@id": `${siteUrl}/#webapp`,
      name: "JUET Nexus",
      url: siteUrl,
      applicationCategory: "EducationalApplication",
      operatingSystem: "All modern browsers (PWA supported)",
      description:
        "High-speed academic dashboard and CampusLynx portal client for Jaypee University of Engineering and Technology (JUET) students. Tracks real-time attendance, customizable safe-bunking limits, SGPA/CGPA, and exam timetables.",
      browserRequirements: "Requires JavaScript. Requires HTML5.",
      inLanguage: "en-IN",
      featureList:
        "Real-time CampusLynx attendance tracking, custom safe-bunk calculator, SGPA & CGPA grade card, exam schedule",
      softwareVersion: "1.0.0",
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "INR",
      },
    },
    {
      "@type": "EducationalOrganization",
      "@id": "https://juet.ac.in/#organization",
      name: "Jaypee University of Engineering and Technology (JUET)",
      url: "https://www.juet.ac.in",
      address: {
        "@type": "PostalAddress",
        addressLocality: "Raghogarh, Guna",
        addressRegion: "Madhya Pradesh",
        postalCode: "473226",
        addressCountry: "IN",
      },
    },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${jakarta.variable} ${playfair.variable}`} suppressHydrationWarning>
      <head>
        {/* Applies the dark theme before first paint. The login screen is the
            only light-design route and is exempted by path. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var p=location.pathname;var dash=p==='/dashboard'||p.indexOf('/dashboard/')===0;if(dash){var raw=localStorage.getItem('juet.session');var s=raw?JSON.parse(raw):null;if(!s||typeof s.token!=='string'||!s.token||typeof s.enrollment!=='string'||!s.enrollment){location.replace('/login');return;}}var login=p==='/login'||p.indexOf('/login/')===0;var r=document.documentElement;r.classList.toggle('dark',!login);r.style.colorScheme=login?'light':'dark';window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__deferredInstallPrompt=e;window.dispatchEvent(new Event('juet:pwa-install-available'));});}catch(e){}})();`,
          }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </head>
      <body suppressHydrationWarning>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[9999] focus:px-4 focus:py-2 focus:bg-accent-primary focus:text-white focus:font-bold focus:rounded-lg focus:shadow-md font-sans"
        >
          Skip to main content
        </a>
        <ThemeEnforcer />
        <AttendanceTargetProvider>
          <ToastProvider>
            {children}
          </ToastProvider>
        </AttendanceTargetProvider>
        <TelemetryProviders />
        <Script id="register-sw" strategy="afterInteractive">
          {`
            if ('serviceWorker' in navigator) {
              const register = function() {
                if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
                  navigator.serviceWorker.getRegistrations().then(function(registrations) {
                    registrations.forEach(function(registration) {
                      registration.unregister();
                    });
                  });
                  return;
                }
                navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(function(err) {
                  console.error('[SW] Registration failed:', err);
                });
              };
              if (document.readyState === 'complete') {
                register();
              } else {
                window.addEventListener('load', register);
              }
            }
          `}
        </Script>
      </body>
    </html>
  );
}
