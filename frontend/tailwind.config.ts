import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Editorial palette (Stitch design) — purple reserved for brand accents
        brand: {
          50: "#F5F3FF",
          100: "#ECE9FE",
          200: "#DDD6FE",
          300: "#C4B5FD",
          400: "#A78BFA",
          500: "#6355D8",
          600: "#6355D8",
          700: "#4835C4",
          800: "#3A2AA0",
          900: "#231969",
          950: "#1A1247",
        },
        // Neutral charcoal (no blue tint) used for banners / dark surfaces
        midnight: "#121212",
        carbon: "#1C1C1C",
        // Neutralise Tailwind's cool greys so slate/gray read as true neutral
        // greys in both themes (single source of truth instead of per-page styling).
        slate: {
          50: "#FAFAFA",
          100: "#F4F4F5",
          200: "#E5E5E5",
          300: "#D4D4D4",
          400: "#A3A3A3",
          500: "#8E8E8E",
          600: "#525252",
          700: "#404040",
          800: "#262626",
          900: "#171717",
          950: "#0A0A0A",
        },
        gray: {
          50: "#FAFAFA",
          100: "#F4F4F5",
          200: "#E5E5E5",
          300: "#D4D4D4",
          400: "#A3A3A3",
          500: "#8E8E8E",
          600: "#525252",
          700: "#404040",
          800: "#262626",
          900: "#171717",
          950: "#0A0A0A",
        },
        // Legacy color aliases still used by the current interface
        "figma-maroon": "#6355D8",
        "figma-red": "#EF4444",
        accent: {
          primary: "var(--accent-primary)",
          hover: "var(--accent-primary-hover)",
          light: "var(--accent-primary-light)",
        },
      },
      fontFamily: {
        sans: ["var(--font-jakarta)", "ui-sans-serif", "system-ui", "sans-serif"],
        serif: ["var(--font-newsreader)", "Georgia", "serif"],
        nunito: ["var(--font-jakarta)", "ui-sans-serif", "system-ui", "sans-serif"],
        jakarta: ["var(--font-jakarta)", "ui-sans-serif", "system-ui", "sans-serif"],
        editorial: ["var(--font-newsreader)", "Georgia", "serif"],
      },
      boxShadow: {
        card: "0 1px 3px 0 rgba(0, 0, 0, 0.04), 0 1px 2px -1px rgba(0, 0, 0, 0.02)",
        elevated: "0 10px 25px -5px rgba(0, 0, 0, 0.05), 0 8px 10px -6px rgba(0, 0, 0, 0.03)",
        banner: "0 16px 36px -12px rgba(19, 23, 34, 0.28)",
      },
      fontSize: {
        "brutal-base": ["16px", { lineHeight: "24px", fontWeight: "400" }],
        "brutal-xl": ["24px", { lineHeight: "32px", fontWeight: "600" }],
        "brutal-2xl": ["32px", { lineHeight: "40px", fontWeight: "700" }],
        "brutal-3xl": ["48px", { lineHeight: "56px", fontWeight: "800" }],
        "brutal-4xl": ["64px", { lineHeight: "72px", fontWeight: "800" }],
      },
    },
  },
  plugins: [],
};
export default config;
