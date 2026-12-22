import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Red_Hat_Display, Instrument_Sans, Spline_Sans_Mono } from "next/font/google";

const redHatDisplay = Red_Hat_Display({
  subsets: ["latin"],
  weight: ["600"],
  display: "swap",
  variable: "--font-stitch-display",
});

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-stitch-body",
});

const splineSansMono = Spline_Sans_Mono({
  subsets: ["latin"],
  weight: ["500"],
  display: "swap",
  variable: "--font-stitch-mono",
});

export const metadata: Metadata = {
  title: {
    absolute: "JUET Student Portal Login — WebKiosk, CampusLynx ERP & Attendance",
  },
  description:
    "Sign in to JUET Nexus, the fast JUET Student Portal & WebKiosk (Web Kiosk) client for JUET CampusLynx ERP. Check JUET attendance, marks, results, exam timetable, and SGPA.",
  keywords: [
    "JUET Student Portal",
    "JUET WebKiosk",
    "JUET Web Kiosk",
    "JUET ERP",
    "JUET CampusLynx",
    "JUET attendance",
    "JUET marks",
    "JUET results",
    "JUET timetable",
    "JUET SGPA",
    "JUET Nexus",
    "JUET Guna",
    "JUET bunk calculator",
    "Jaypee University of Engineering and Technology",
  ],
  alternates: {
    canonical: "/login",
  },
  robots: {
    index: true,
    follow: true,
  },
  openGraph: {
    title: "JUET Student Portal Login — WebKiosk, CampusLynx ERP & Attendance",
    description:
      "Fast JUET WebKiosk & CampusLynx ERP student portal for JUET attendance, marks, results, exam timetable, and SGPA.",
    url: "/login",
    siteName: "JUET Nexus",
    locale: "en_IN",
    type: "website",
    images: [
      {
        url: "/icon-512x512.png",
        width: 512,
        height: 512,
        alt: "JUET Nexus — JUET Student Portal & WebKiosk",
      },
    ],
  },
  twitter: {
    card: "summary",
    title: "JUET Student Portal Login — WebKiosk, CampusLynx ERP & Attendance",
    description:
      "Fast JUET WebKiosk & CampusLynx ERP student portal for JUET attendance, marks, results, exam timetable, and SGPA.",
    images: ["/icon-512x512.png"],
  },
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return (
    <div
      className={`${redHatDisplay.variable} ${instrumentSans.variable} ${splineSansMono.variable} login-stitch-scope bg-[#0F1511] text-[#DEE4DE]`}
      style={{ fontFamily: "var(--font-stitch-body), var(--font-jakarta), sans-serif" }}
    >
      {children}
    </div>
  );
}
