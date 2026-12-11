# JUET Nexus 

If you've ever opened CampusLynx just to check your attendance and somehow ended up clicking through five different pages, you know the struggle.

That's pretty much why I built **JUET Nexus** — a simple dashboard that brings your attendance, marks, grades, and exam schedule together in one place. No unnecessary clicks, no portal headache. Just the stuff you actually want to check.

### Give It a Try

**[Open JUET Nexus](https://juetnexus.vercel.app)**


### What can it do?

- **Attendance:** Check subject-wise attendance and find out how many classes you can safely bunk.
- **Marks & Grades:** Keep track of exam marks, semester results, and SGPA.
- **Exam Schedule:** Know what's coming up.
- **Stay Logged In:** No need to enter your credentials every single time.
- **Mobile Friendly:** Check your attendance from your phone.

### Built With

Next.js 15 · React 19 · TypeScript · Tailwind CSS 3 · CampusLynx API


### Local Development

Use Node.js 22.18 or later (a supported LTS release) and npm 10 or later. The test runner executes TypeScript directly, so older Node.js versions may not run the test suite.

From the repository root:

```sh
npm ci
if [ ! -f frontend/.env.local ]; then
  cp frontend/.env.example frontend/.env.local
fi
npm run dev
```

Review the settings below in `frontend/.env.local` before starting development. The copy command preserves any existing local configuration. Open [http://localhost:3000](http://localhost:3000) in your browser.

The root `package-lock.json` is the canonical lockfile for the npm workspace. Install and update dependencies from the repository root; there is no separate backend server to start. An internet connection is needed for CampusLynx requests, dependency installation, and the Google Fonts downloaded by `next/font` during builds.

### Environment Variables

Copy the example from `frontend/.env.example` for local development. Configure the corresponding environment variables in the hosting platform for deployments.

| Variable | Purpose |
| --- | --- |
| `PORTAL_BASE_URL` | Upstream CampusLynx API URL. Defaults to `https://studentportal.juet.ac.in/StudentPortalAPI`. |
| `PORTAL_REJECT_UNAUTHORIZED` | Keep `true` to verify upstream TLS certificates. The implementation only permits an explicit opt-out in local development; production always verifies certificates. |
| `PROXY_RATE_LIMIT_REST_API_URL` | Redis-compatible REST endpoint for shared proxy rate-limit counters. |
| `PROXY_RATE_LIMIT_REST_API_TOKEN` | Server-side authentication token for the rate-limit service. |
| `NEXT_PUBLIC_SITE_URL` | Public application URL for metadata, robots.txt and sitemap.xml. Defaults to `https://juetnexus.vercel.app`. |
| `NODE_ENV` | Next.js execution mode. Let Next.js select the appropriate mode; do not set it to `development` in production. |

The two rate-limit variables are optional for local development. Configure both in production to enable shared counters. The current rate limiter allows requests when its counter service is unavailable. Never commit `.env.local`, server-side tokens, student credentials or real student data.

### How It Works

JUET Nexus uses a **One-Hop architecture**:

```text
Browser / PWA -> Next.js /api/proxy/* -> CampusLynx API
```

- The frontend uses Next.js App Router. `frontend/lib/portalClient.ts` sends same-origin requests and handles portal sessions, token recovery and cancellation.
- `frontend/app/api/proxy/[...path]/route.ts` forwards supported requests to CampusLynx using a Node.js serverless route. The proxy handles request validation, upstream connections and response streaming; there is no additional backend service.
- The application parses attendance, marks, grades and exam data in `frontend/lib/`. Shared TypeScript data contracts live in `shared/types/`.

### PWA and Offline Access

Install JUET Nexus from a supported browser using its install or Add to Home Screen option. The manifest (`frontend/public/manifest.json`) and service worker (`frontend/public/sw.js`) support the installable experience and cache application pages and static assets. The service worker does not cache proxy API requests.

Previously synced academic data is stored in enrollment-scoped caches using memory, localStorage and IndexedDB. Session tokens are stored in browser localStorage; saved passwords use AES-GCM encryption with an IndexedDB-backed key. Logout clears session data and initiates cleanup of the student's cached academic data.

You need an internet connection for login and fresh data. Offline access depends on previously synced data and available browser storage; clearing browser data or logging out can remove it. The service worker is intentionally disabled on `localhost` and `127.0.0.1`, so check installation and offline navigation on a deployed HTTPS origin.

### Development Commands

Run these from the repository root:

| Command | Purpose |
| --- | --- |
| `npm ci` | Install the dependencies recorded in the root lockfile. |
| `npm run dev` | Start the frontend development server. |
| `npm run type-check` | Check TypeScript types without emitting files. |
| `npm run lint` | Run ESLint. |
| `npm test` | Run the frontend Node.js test suite. |
| `npm run build` | Create the production Next.js build. |
| `npm run start --workspace frontend` | Serve the production build locally after building. |

Before opening a pull request, run `npm run type-check`, `npm run lint`, `npm test` and `npm run build`. Tests use synthetic fixtures and mocked portal responses where applicable; no real student credentials are needed.

just a side project

Found a bug or have an idea? Contributions and feedback are always welcome!
