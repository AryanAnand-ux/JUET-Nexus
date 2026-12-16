# JUET Nexus

**A unified academic dashboard for Jaypee University of Engineering and Technology.**

JUET Nexus brings student attendance, examination marks, semester grades and exam schedules into a single, responsive interface.

The project aims to simplify access to frequently used academic information from the official CampusLynx ERP.

**Live application:** https://juetnexus.vercel.app

**Repository:** https://github.com/AryanAnand-ux/JUET-Nexus

---

## Overview

Students often navigate multiple sections of the university portal to access basic academic information. JUET Nexus provides a consolidated interface for these tasks.

The application focuses on usability, performance, reliable data retrieval and offline access to previously synchronized information.

## Features

| Module | Description |
|---|---|
| Attendance | Subject-wise attendance, L/T/P breakdown and attendance forecasting. |
| Academic Performance | Assessment-wise marks, subject summaries and performance percentages. |
| Grade Cards | Semester grades, SGPA, CGPA and subject results. |
| Exam Schedule | Semester-wise examination timetable and upcoming exam information. |
| Session Management | Persistent sessions, automatic token recovery and secure logout cleanup. |
| Offline Access | Previously synchronized academic information using browser storage. |
| Progressive Web App | Installable application with cached pages and static resources. |
| Responsive Interface | Support for desktop, tablet and mobile devices. |

## Architecture

JUET Nexus follows a **One-Hop architecture**. The browser communicates with the official CampusLynx ERP through a lightweight Next.js serverless proxy.

```text
Browser / React Application
          |
          | portalClient.ts
          | Authentication and session recovery
          |
          v
Next.js API Proxy
/api/proxy/*
          |
          | Request validation
          | HTTPS forwarding
          | Response streaming
          |
          v
Official CampusLynx ERP
studentportal.juet.ac.in
          |
          v
Response Parsing and Normalization
          |
          v
Caching and Application State
          |
          v
JUET Nexus Interface
```

### Architectural components

- **Frontend:** Next.js App Router and React manage routing, interface rendering and user interactions.
- **API communication:** `portalClient.ts` manages authenticated requests, token recovery, timeouts and retries.
- **Serverless proxy:** A Next.js API route forwards supported requests to CampusLynx. No separate backend application server is required.
- **Data processing:** Dedicated modules normalize attendance, marks, grades and examination responses.
- **Caching:** Memory, LocalStorage and IndexedDB support data reuse and offline access.
- **Session isolation:** Enrollment-scoped cache management prevents academic data from being mixed between students.

## Technology Stack

| Category | Technology |
|---|---|
| Framework | Next.js 15 |
| UI Library | React 19 |
| Language | TypeScript |
| Styling | Tailwind CSS 3 |
| Academic Data | CampusLynx ERP API |
| Browser Storage | LocalStorage and IndexedDB |
| Offline Support | Service Workers and PWA |
| Hosting | Vercel |

## Project Structure

```text
JUET-Nexus/
|
+-- frontend/
|   +-- app/
|   |   +-- api/proxy/       # CampusLynx API proxy
|   |   +-- dashboard/      # Academic dashboard routes
|   |   +-- login/          # Authentication
|   |   +-- layout.tsx      # Root application layout
|   |
|   +-- components/         # Reusable interface components
|   +-- hooks/              # Data fetching and state management
|   +-- lib/                # API client, parsers and caching
|   +-- utils/              # Application utilities
|   +-- context/            # Shared React contexts
|   +-- tests/              # Automated tests
|   +-- public/             # PWA assets and service worker
|
+-- shared/
|   +-- types/              # Shared TypeScript contracts
|
+-- package.json
+-- package-lock.json
```

## Installation

### Requirements

- Node.js 22.18 or later.
- npm 10 or later.
- Internet connectivity for dependency installation and CampusLynx requests.

### 1. Clone the repository

```bash
git clone https://github.com/AryanAnand-ux/JUET-Nexus.git
cd JUET-Nexus
```

### 2. Install dependencies

```bash
npm ci
```

### 3. Configure environment variables

Create `frontend/.env.local` from the example configuration.

**PowerShell:**

```powershell
if (!(Test-Path frontend/.env.local)) {
    Copy-Item frontend/.env.example frontend/.env.local
}
```

**macOS / Linux:**

```bash
[ -f frontend/.env.local ] || cp frontend/.env.example frontend/.env.local
```

Review the configuration before starting development.

### 4. Start the development server

```bash
npm run dev
```

Open http://localhost:3000.

The root package configuration uses npm workspaces. Install dependencies and run commands from the repository root; no separate backend process is required.

## Environment Configuration

Configure the following variables in `frontend/.env.local`:

| Variable | Description |
|---|---|
| `PORTAL_BASE_URL` | Upstream CampusLynx API base URL. |
| `PORTAL_REJECT_UNAUTHORIZED` | Controls upstream TLS certificate verification. |
| `NEXT_PUBLIC_SITE_URL` | Public application URL for metadata and SEO configuration. |
| `NODE_ENV` | Next.js execution environment. |

The example configuration sets `PORTAL_REJECT_UNAUTHORIZED=false` due to the documented upstream certificate-chain issue. Enabling certificate verification is recommended.

Never commit environment files, authentication tokens, student credentials or personal academic data.

## Offline and PWA Support

JUET Nexus provides an installable web application experience through its manifest and Service Worker.

Previously synchronized academic information is stored in enrollment-scoped browser caches.

Offline capabilities depend on:
- Data being synchronized before connectivity is lost.
- Browser storage remaining available.
- Required application resources being cached.

Login and fresh CampusLynx data require an internet connection. The Service Worker does not cache proxy API requests.

## Development Commands

Run commands from the repository root.

| Command | Description |
|---|---|
| `npm ci` | Install dependencies from the lockfile. |
| `npm run dev` | Start the development server. |
| `npm run type-check` | Run TypeScript validation. |
| `npm run lint` | Run ESLint. |
| `npm test` | Execute automated tests. |
| `npm run build` | Generate the production build. |
| `npm run start --workspace frontend` | Run the production build locally. |

Before submitting a pull request, run:

```bash
npm run type-check
npm run lint
npm test
npm run build
```

Tests use synthetic data and mocked portal responses where applicable. Real student credentials are not required.

## Security and Data Handling

- Authentication tokens are maintained in browser storage.
- Saved passwords are encrypted using AES-GCM with an IndexedDB-backed non-exportable key.
- Academic cache entries are scoped by student enrollment.
- Logout invalidates session-related data and initiates browser cache cleanup.
- The API proxy validates request paths and forwards requests to the configured CampusLynx upstream.

Browser-side encryption protects stored credentials at rest, but does not eliminate risks from malicious scripts running in the application.

## Contributing

Suggestions, bug reports and code contributions are welcome.

- Report issues: https://github.com/AryanAnand-ux/JUET-Nexus/issues
- Repository: https://github.com/AryanAnand-ux/JUET-Nexus

Please include a clear description of the issue or proposed change and run the relevant checks before submitting a pull request.

---

**Project:** JUET Nexus  
**Type:** Independent student side project  
**Application:** https://juetnexus.vercel.app
