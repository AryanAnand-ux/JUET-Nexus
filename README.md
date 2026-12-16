 <p align="center">
  <img src="https://raw.githubusercontent.com/AryanAnand-ux/JUET-Nexus/main/frontend/public/icon.svg" width="72" alt="JUET Nexus logo" />
</p>

<h1 align="center">JUET Nexus</h1>

<p align="center">
  <strong>Your academic life. One dashboard.</strong>
</p>

<p align="center">
  A student-built academic dashboard for Jaypee University of Engineering and Technology.
</p>

<p align="center">
  <a href="https://juetnexus.vercel.app">Live Application</a>
  ·
  <a href="https://github.com/AryanAnand-ux/JUET-Nexus/issues">Report an Issue</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-15-black?logo=next.js" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/React-19-149eca?logo=react" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-blue?logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-3-06B6D4?logo=tailwindcss" alt="Tailwind CSS" />
</p>

---

## About

JUET Nexus is a side project built to make academic information easier to access. It brings attendance, marks, grades and exam schedules from the CampusLynx ERP into one dashboard.

## Features

- **Attendance:** Subject-wise attendance, L/T/P breakdown and bunk calculations.
- **Academic Performance:** Assessment-wise marks and subject summaries.
- **Grade Cards:** Semester results, SGPA and CGPA.
- **Exam Schedule:** Semester-wise timetable and upcoming exams.
- **Session Management:** Automatic token recovery.
- **Offline Support:** Access previously synchronized data.
- **Responsive Design:** Works across desktop and mobile devices.

## Architecture

JUET Nexus uses a **One-Hop architecture**. The browser communicates with the official CampusLynx ERP through a Next.js serverless proxy. No separate backend server is required.

```text
Browser / React
       |
       v
portalClient.ts
       |
       v
Next.js API Proxy
/api/proxy/*
       |
       v
CampusLynx ERP
       |
       v
Parsing and Caching
       |
       v
JUET Nexus Dashboard
```

Academic data is processed using dedicated modules. Memory, LocalStorage and IndexedDB are used for caching and offline support, with enrollment-based cache isolation.

## Tech Stack

| Technology | Purpose |
|---|---|
| Next.js 15, React 19 | Application framework and UI |
| TypeScript | Type safety |
| Tailwind CSS 3 | Styling |
| CampusLynx API | Academic data |
| IndexedDB | Offline storage |
| Service Workers | PWA support |
| Vercel | Deployment |

## Getting Started

**Requirements:** Node.js 22.18 or later, npm 10 or later.

**1. Clone the repository**

```bash
git clone https://github.com/AryanAnand-ux/JUET-Nexus.git
cd JUET-Nexus
```

**2. Install dependencies**

```bash
npm ci
```

**3. Configure environment**

Copy `frontend/.env.example` to `frontend/.env.local` and review the settings.

**4. Start development**

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Environment Variables

| Variable | Purpose |
|---|---|
| `PORTAL_BASE_URL` | CampusLynx API URL |
| `PORTAL_REJECT_UNAUTHORIZED` | Upstream TLS verification |
| `NEXT_PUBLIC_SITE_URL` | Public application URL |
| `NODE_ENV` | Next.js environment |

The example configuration disables upstream TLS verification because of the documented certificate-chain issue. Enabling verification is recommended.

Never commit environment files, credentials or student data.

## Project Structure

```text
JUET-Nexus/
├── frontend/
│   ├── app/          # Pages and API proxy
│   ├── components/   # UI components
│   ├── hooks/        # Data fetching and state
│   ├── lib/          # API client, parsers and caches
│   ├── utils/        # Application utilities
│   ├── context/      # React contexts
│   ├── tests/        # Automated tests
│   └── public/       # PWA assets
├── shared/
│   └── types/
├── package.json
└── package-lock.json
```

## Development Commands

Run from the repository root.

| Command | Purpose |
|---|---|
| `npm run dev` | Start development server |
| `npm run type-check` | TypeScript checks |
| `npm run lint` | ESLint |
| `npm test` | Run automated tests |
| `npm run build` | Production build |

## Privacy and Offline Access

Session information is stored in browser storage, and saved passwords are encrypted using AES-GCM with an IndexedDB-backed key. Academic caches are separated by enrollment number.

Offline access depends on previously synchronized data and available browser storage. Login and fresh ERP data require an internet connection.

## Contributions

This is an independent student project, and suggestions and contributions are welcome.

[GitHub Repository](https://github.com/AryanAnand-ux/JUET-Nexus) · [Report an Issue](https://github.com/AryanAnand-ux/JUET-Nexus/issues)

