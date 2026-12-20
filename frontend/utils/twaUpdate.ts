export const ANDROID_APK_URL =
  "https://github.com/AryanAnand-ux/JUET-Nexus/releases/latest/download/juet-nexus-release.apk";

export const GITHUB_LATEST_RELEASE_API =
  "https://api.github.com/repos/AryanAnand-ux/JUET-Nexus/releases/latest";

export interface LatestApkRelease {
  version: string;
  downloadUrl: string;
}

export function normalizeVersion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^v/i, "");
  return /^\d+\.\d+\.\d+$/.test(trimmed) ? trimmed : null;
}

export function compareVersions(a: string, b: string): number {
  const pa = normalizeVersion(a);
  const pb = normalizeVersion(b);
  if (!pa || !pb) return 0;

  const partsA = pa.split(".").map(Number);
  const partsB = pb.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (partsA[i] > partsB[i]) return 1;
    if (partsA[i] < partsB[i]) return -1;
  }
  return 0;
}

export function parseLatestApkRelease(payload: unknown): LatestApkRelease | null {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  if (data.draft === true || data.prerelease === true) return null;

  const version = normalizeVersion(
    typeof data.tag_name === "string" ? data.tag_name : null
  );
  if (!version) return null;

  let downloadUrl = ANDROID_APK_URL;
  if (Array.isArray(data.assets)) {
    const apkAsset = data.assets.find((asset): asset is Record<string, unknown> => {
      if (!asset || typeof asset !== "object") return false;
      const item = asset as Record<string, unknown>;
      return (
        typeof item.name === "string" &&
        item.name.toLowerCase().endsWith(".apk") &&
        typeof item.browser_download_url === "string" &&
        item.browser_download_url.startsWith("https://")
      );
    });
    if (apkAsset && typeof apkAsset.browser_download_url === "string") {
      downloadUrl = apkAsset.browser_download_url;
    }
  }

  return { version, downloadUrl };
}
