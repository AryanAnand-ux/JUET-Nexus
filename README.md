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

### Local Configuration

The proxy verifies the CampusLynx TLS certificate by default. Keep
`PORTAL_REJECT_UNAUTHORIZED` unset or set it to `true` in production. An explicit
`PORTAL_REJECT_UNAUTHORIZED=false` opt-out is accepted only with
`NODE_ENV=development`; invalid values and attempts to disable verification in
other environments fail closed.

### Give It a Try

**[Open JUET Nexus](https://juetnexus.vercel.app)**

Built by a JUET student, for JUET students.

Found a bug or have an idea? Contributions and feedback are always welcome!
