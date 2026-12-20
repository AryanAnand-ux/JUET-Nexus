import test from "node:test";
import assert from "node:assert/strict";
import {
  ANDROID_APK_URL,
  compareVersions,
  normalizeVersion,
  parseLatestApkRelease,
} from "../utils/twaUpdate.ts";

test("normalizeVersion strips leading v and validates semver", () => {
  assert.equal(normalizeVersion("v1.0.1"), "1.0.1");
  assert.equal(normalizeVersion("1.2.3"), "1.2.3");
  assert.equal(normalizeVersion("v1.0.1-beta.1"), null);
  assert.equal(normalizeVersion(""), null);
  assert.equal(normalizeVersion(null), null);
});

test("compareVersions orders semantic versions accurately", () => {
  assert.equal(compareVersions("1.0.1", "1.0.0"), 1);
  assert.equal(compareVersions("1.1.0", "1.0.9"), 1);
  assert.equal(compareVersions("2.0.0", "1.9.9"), 1);
  assert.equal(compareVersions("1.0.1", "1.0.1"), 0);
  assert.equal(compareVersions("1.0.0", "1.0.1"), -1);
});

test("parseLatestApkRelease ignores drafts/prereleases and extracts APK asset", () => {
  assert.equal(parseLatestApkRelease({ tag_name: "v1.0.2", draft: true }), null);
  assert.equal(parseLatestApkRelease({ tag_name: "v1.0.2", prerelease: true }), null);
  assert.equal(parseLatestApkRelease({ tag_name: "v1.0.2-rc1" }), null);

  const parsed = parseLatestApkRelease({
    tag_name: "v1.0.1",
    draft: false,
    prerelease: false,
    assets: [
      {
        name: "juet-nexus-release.apk",
        browser_download_url:
          "https://github.com/AryanAnand-ux/JUET-Nexus/releases/download/v1.0.1/juet-nexus-release.apk",
      },
    ],
  });
  assert.deepEqual(parsed, {
    version: "1.0.1",
    downloadUrl:
      "https://github.com/AryanAnand-ux/JUET-Nexus/releases/download/v1.0.1/juet-nexus-release.apk",
  });

  const fallback = parseLatestApkRelease({
    tag_name: "v1.0.1",
    draft: false,
    prerelease: false,
    assets: [],
  });
  assert.deepEqual(fallback, {
    version: "1.0.1",
    downloadUrl: ANDROID_APK_URL,
  });
});
