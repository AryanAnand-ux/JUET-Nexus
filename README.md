 <p align="center">
  <img src="https://raw.githubusercontent.com/AryanAnand-ux/JUET-Nexus/main/frontend/public/icon.svg" width="100" alt="JUET Nexus logo" />
</p>

<h1 align="center">JUET Nexus</h1>

<p align="center">
  <strong>Your academic life. One dashboard.</strong>
</p>

<p align="center">
  A unified student dashboard for attendance, marks, grades and exam schedules at Jaypee University of Engineering and Technology.
</p>

<p align="center">
  <a href="https://juetnexus.vercel.app"><strong>🚀 Open JUET Nexus</strong></a>
  ·
  <a href="https://github.com/AryanAnand-ux/JUET-Nexus/issues">Report an issue</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-15-black?logo=next.js" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/React-19-149eca?logo=react" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-blue?logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-3-06B6D4?logo=tailwindcss" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Deployment-Vercel-black?logo=vercel" alt="Vercel" />
</p>

---

## ✨ About the project

If you've ever opened CampusLynx just to check your attendance and somehow ended up navigating through five different pages, you know the struggle.

**JUET Nexus** brings the academic essentials together in one clean, responsive dashboard.

No unnecessary clicks. No repeated navigation. Just the information students actually need.

It's an independent student side project built around the existing CampusLynx ERP.

## 🚀 Features

| Feature | Description |
|---|---|
| 📊 **Attendance Tracker** | Subject-wise attendance, L/T/P breakdown and safe-bunk calculations. |
| 📝 **Academic Performance** | Assessment-wise marks, subject summaries and performance percentages. |
| 🎓 **Grade Cards** | Semester results, SGPA, CGPA and subject grades. |
| 📅 **Exam Schedule** | Semester-wise timetables, upcoming exams and completed exams. |
| 🔐 **Persistent Sessions** | Automatic token recovery and session management. |
| 📱 **Responsive Interface** | Designed for desktop, tablet and mobile devices. |
| ⚡ **Smart Caching** | Reuses previously fetched data to reduce unnecessary requests. |
| 🌐 **Offline Support** | Access previously synced academic information when offline, subject to available browser storage. |
| 📲 **Installable PWA** | Add JUET Nexus to your device's home screen. |

## 🏗️ How it works

JUET Nexus follows a **One-Hop architecture**. Instead of maintaining a separate backend application server, the browser communicates with CampusLynx through a lightweight Next.js serverless proxy.

```text
       Browser / PWA
       (React + Next.js)
              |
              | portalClient.ts
              | Authentication & token recovery
              |
              ▼
       Next.js API Proxy
       /api/proxy/*
              |
              | Request validation
              | Secure upstream forwarding
              | Response streaming
              |
              ▼
       Official CampusLynx ERP
       studentportal.juet.ac.in
              |
              ▼
       Response Parsing & Caching
              |
              ▼
       JUET Nexus Dashboard
```

### Architecture highlights

- **Client-side authentication:** The browser manages the portal session and authentication token.
- **Serverless proxy:** A Next.js API route forwards supported requests to the official CampusLynx API.
- **Domain-specific parsers:** Separate modules process attendance, marks, grades and examinations.
- **Multi-layer caching:** Memory, LocalStorage and IndexedDB reduce redundant requests.
- **Session isolation:** Enrollment-scoped caches prevent academic data from being mixed between students.

There is no separate backend application server to deploy or maintain.

## 🧰 Tech stack

| Technology | Purpose |
|---|---|
| Next.js 15 | Application framework and API proxy |
| React 19 | User interface |
| TypeScript | Type safety |
| Tailwind CSS 3 | Styling and responsive layouts |
| CampusLynx API | Official academic data source |
| IndexedDB | Persistent offline storage |
| Service Workers | PWA and application caching |
| Vercel | Deployment and serverless hosting |

## 📱 PWA & offline access

JUET Nexus supports an installable application experience through its web manifest and Service Worker.

- Install through a supported browser.
- Cache application pages and static assets.
- Retain previously synced academic information in browser storage.
- Reuse cached information when internet connectivity is unavailable.
- Clean up session-related cached pages during logout.

**Offline limitations:** Fresh login and newly updated ERP information require an internet connection. Offline availability depends on what was previously synchronized and whether browser storage remains available. The Service Worker does not cache proxy API requests.

## 🔧 Getting started

### Prerequisites

- Node.js **22.18 or later** (supported LTS release).
- npm 10 or later.
- Internet connection for dependencies and CampusLynx API access.

### 1. Clone the repository

```bash
git clone https://github.com/AryanAnand-ux/JUET-Nexus.git
cd JUET-Nexus
```

### 2. Install dependencies

```bash
npm ci
```

The root `package-lock.json` is the canonical workspace lockfile.

### 3. Configure environment variables

Copy the example configuration:

**Windows PowerShell**

```powershell
if (!(Test-Path frontend/.env.local)) {
    Copy-Item frontend/.env.example frontend/.env.local
}
```

**macOS / Linux**

```bash
[ -f frontend/.env.local ] || cp frontend/.env.example frontend/.env.local
```

Review `frontend/.env.local` before starting development.

### 4. Start the application

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

No separate backend process is required.

## ⚙️ Environment variables

Configure these values in `frontend/.env.local` for local development and in the hosting platform for deployment.

| Variable | Description |
|---|---|
| `PORTAL_BASE_URL` | CampusLynx upstream API URL. |
| `PORTAL_REJECT_UNAUTHORIZED` | Controls upstream TLS certificate verification. |
| `NEXT_PUBLIC_SITE_URL` | Public site URL used for metadata, sitemap and robots configuration. |
| `NODE_ENV` | Next.js execution environment. |

**Security note:** The example configuration sets `PORTAL_REJECT_UNAUTHORIZED=false` because of the upstream certificate-chain issue documented in the project. Enabling certificate verification is strongly preferred. Disabling it weakens TLS protection.

Never commit `.env.local`, credentials, tokens or real student data.

## 📁 Project structure

```text
JUET-Nexus/
│
├── frontend/
│   ├── app/
│   │   ├── api/proxy/       # CampusLynx API proxy
│   │   ├── dashboard/       # Dashboard and feature routes
│   │   ├── login/           # Authentication pages
│   │   └── layout.tsx       # Root application layout
│   │
│   ├── components/          # Reusable UI components
│   ├── hooks/               # Data fetching and state logic
│   ├── lib/                 # API client, parsers and caches
│   ├── utils/               # Attendance, caching and helpers
│   ├── context/             # Shared React contexts
│   ├── tests/               # Automated tests
│   └── public/              # PWA assets and service worker
│
├── shared/
│   └── types/               # Shared TypeScript contracts
│
├── package.json
└── package-lock.json
```

## 🧪 Development & testing

Run these commands from the repository root.

| Command | Purpose |
|---|---|
| `npm run dev` | Start development server |
| `npm run type-check` | Run TypeScript checks |
| `npm run lint` | Run ESLint |
| `npm test` | Execute automated tests |
| `npm run build` | Create production build |
| `npm run start --workspace frontend` | Serve the production build locally |

Before submitting changes, run:

```bash
npm run type-check
npm run lint
npm test
npm run build
```

Tests use synthetic fixtures and mocked portal responses where applicable. Real student credentials are not required.

## 🔒 Data & privacy

JUET Nexus uses browser-side storage and a stateless serverless proxy.

- Session information and the JWT are stored in browser LocalStorage.
- Saved passwords are encrypted using AES-GCM, with a non-exportable encryption key stored in IndexedDB.
- Academic caches are scoped by student enrollment.
- Logout clears session credentials and performs session-related cache cleanup.
- The proxy forwards requests to the official CampusLynx ERP.

Always use your own university credentials. Never share credentials or commit personal academic information.

## 🤝 Feedback & contributions

Found a bug, incorrect academic calculation or have an idea for improvement?

[Open an issue](https://github.com/AryanAnand-ux/JUET-Nexus/issues) or contribute through a pull request.

Contributions, suggestions and feedback are welcome!

---

<p align="center">
  <strong>Built as a student side project with ❤️</strong>
</p>

<p align="center">
  <a href="https://juetnexus.vercel.app">JUET Nexus</a>
  ·
  <a href="https://github.com/AryanAnand-ux/JUET-Nexus">GitHub Repository</a>
</p>
