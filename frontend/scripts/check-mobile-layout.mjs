// Run against an existing local build. PLAYWRIGHT_MODULE can point to an installed
// playwright-core package. BROWSER_EXECUTABLE can select an installed Chromium browser.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const origin = new URL(process.env.MOBILE_TEST_ORIGIN || "http://127.0.0.1:3000").origin;
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname));

const semesters = ["A", "B"].map(registrationid => ({
  registrationid,
  registrationdesc: `Interdisciplinary Undergraduate Engineering Examination Session ${registrationid}`,
}));
const captcha = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="64"><text y="40">DEMO</text></svg>';

function fixture(path) {
  if (path.endsWith("/getcaptcha")) {
    return { captcha: { hidden: "fixture", image: "data:image/svg+xml;base64," + Buffer.from(captcha).toString("base64") } };
  }
  if (path.includes("getsemestercode")) return { semesterCodeinfo: { semestercode: semesters } };
  if (path.endsWith("/getstudentexamevents")) {
    return { eventcode: { examevent: [{ exameventid: "t1", exameventdesc: "Test 1" }, { exameventid: "t2", exameventdesc: "Test 2" }] } };
  }
  if (path.endsWith("/getstudent-examschedule")) {
    return { subjectinfo: [
      { subjectname: "Morning Paper", examdate: "10/12/2026", fromtime: "09:00", totime: "12:00" },
      { subjectname: "Afternoon Paper", examdate: "10/12/2026", examtime: "14:00 to 15:00" },
    ] };
  }
  return {};
}

async function checkViewport(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: 800 }, isMobile: width < 768, hasTouch: width < 1024, serviceWorkers: "block",
  });
  try {
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      await route.fulfill({ json: { status: { responseStatus: "Success" }, response: fixture(url.pathname) } });
    });

    const page = await context.newPage();
    await page.goto(origin + "/login");
    const image = page.getByRole("img", { name: "Captcha", exact: true });
    await image.waitFor();
    await page.getByRole("button", { name: "Refresh Captcha" }).click();
    await image.waitFor();
    assert.ok(await image.evaluate(element => {
      const row = element.parentElement;
      const button = row.querySelector("button").getBoundingClientRect();
      return button.right <= row.getBoundingClientRect().right + 1 && button.left >= element.getBoundingClientRect().right;
    }), `Captcha controls overflow at ${width}px`);

    await page.getByRole("button", { name: /terms.*conditions/i }).click();
    await page.getByRole("dialog").waitFor();
    await page.getByRole("button", { name: /close terms/i }).click();
    await page.evaluate(() => {
      const student = "MOBILE-FIXTURE";
      localStorage.setItem("juet.session", JSON.stringify({
        enrollment: student, username: student, token: "fixture", tokenExpiry: 4102444800,
        name: "Fixture Student", instituteid: "I", companyid: "C", clientid: "C",
      }));
      localStorage.setItem("enrollment", student);
    });
    await page.clock.install({ time: new Date("2026-12-10T11:59:00+05:30") });
    await page.clock.pauseAt(new Date("2026-12-10T11:59:59+05:30"));
    await page.goto(origin + "/dashboard/exam");
    await page.getByRole("combobox", { name: "Semester" }).selectOption("A");
    const event = page.getByRole("button", { name: "Test 1", exact: true });
    await event.click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("button[aria-pressed=true]"))
      .some(button => button.textContent.trim() === "Test 1"));
    const fits = await page.locator("main").evaluate(element => element.scrollWidth <= element.clientWidth + 1);
    assert.ok(fits, `Timetable overflows at ${width}px`);
    if (width < 768) assert.ok((await event.boundingBox()).height >= 44, `Small touch target at ${width}px`);
    const morning = page.getByRole("heading", { name: "Morning Paper" });
    const afternoon = page.getByRole("heading", { name: "Afternoon Paper" });
    const summary = page.locator("summary").filter({ hasText: "Completed exams" });
    await morning.waitFor();
    assert.equal(await summary.count(), 0);
    await page.getByText("In progress", { exact: true }).waitFor();
    await page.clock.fastForward(1000);
    await summary.filter({ hasText: "(1)" }).waitFor();
    await morning.waitFor({ state: "hidden" });
    assert.ok(await afternoon.isVisible());
    await page.getByText("Next exam", { exact: true }).waitFor();
    await summary.click();
    await morning.waitFor();
    await summary.press("Enter");
    await morning.waitFor({ state: "hidden" });
    await page.clock.fastForward(3 * 60 * 60 * 1000);
    await summary.filter({ hasText: "(2)" }).waitFor();
    await afternoon.waitFor({ state: "hidden" });
    await summary.click();
    await morning.waitFor();
    await afternoon.waitFor();
    console.log(`Passed at ${width}px`);
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  for (const width of [320, 360, 375, 390, 414, 768, 1024]) await checkViewport(browser, width);
} finally {
  await browser.close();
}
