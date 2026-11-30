# JUET Nexus 

If you've ever opened CampusLynx just to check your attendance and somehow ended up clicking through five different pages, you know the struggle.

That's pretty much why I built **JUET Nexus** — a simple dashboard that brings your attendance, marks, grades, and exam schedule together in one place. No unnecessary clicks, no portal headache. Just the stuff you actually want to check.

### What can it do?

- **Attendance:** Check subject-wise attendance and find out how many classes you can safely bunk.
- **Marks & Grades:** Keep track of exam marks, semester results, and SGPA.
- **Exam Schedule:** Know what's coming up.
- **Stay Logged In:** No need to enter your credentials every single time.
- **Mobile Friendly:** Check your attendance from your phone.

### Built With

Next.js 15 · TypeScript · Tailwind CSS · CampusLynx API

### Proxy configuration

Production deployments must configure `PROXY_RATE_LIMIT_REST_API_URL` and
`PROXY_RATE_LIMIT_REST_API_TOKEN` with an HTTPS Redis-compatible REST service.
Authentication proxy requests fail closed with a service error when the shared
rate limiter is missing or unreachable. Local development uses an in-memory
limiter and a single shared local IP bucket.

Production IP-based rate limiting requires deployment on Vercel. The proxy uses
Vercel's `x-vercel-forwarded-for` request header and ignores `x-real-ip` and
`x-forwarded-for`. Authentication requests fail closed when Vercel or a single
valid Vercel client IP cannot be established. Enable Vercel's system environment
variables so its `VERCEL=1` runtime marker is available. Do not put the deployment
behind another proxy unless Vercel Trusted Proxy is configured. See [Vercel request
headers](https://vercel.com/docs/headers/request-headers) and [system environment
variables](https://vercel.com/docs/environment-variables/system-environment-variables).

### Give It a Try

**[Open JUET Nexus](https://juetnexus.vercel.app)**

Built by a JUET student, for JUET students.

Found a bug or have an idea? Contributions and feedback are always welcome!
