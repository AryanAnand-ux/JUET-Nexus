# JUET Nexus for Android

JUET Nexus for Android is a Trusted Web Activity (TWA) that opens the production PWA at [juetnexus.vercel.app/dashboard](https://juetnexus.vercel.app/dashboard).

Authentication, API requests, navigation, and offline caching run on the web origin. Android configuration is maintained in `android/twa-manifest.json`, while `android/project/` contains generated build files.

## Build a Debug APK

Requirements: Node.js, npm, JDK 17, and Android SDK.

Set `JAVA_HOME` and `ANDROID_HOME`, then run from the repository root:

```powershell
$sdkmanager = "$env:ANDROID_HOME\cmdline-tools\latest\bin\sdkmanager.bat"
& $sdkmanager --licenses
& $sdkmanager 'platform-tools' 'platforms;android-36' 'build-tools;35.0.0'
.\android\build.ps1
```

Install on a connected Android device:

```powershell
$adb = "$env:ANDROID_HOME\platform-tools\adb.exe"
& $adb install -r android/project/app/build/outputs/apk/debug/app-debug.apk
```

## Verify TWA

Launch JUET Nexus using its Android launcher icon. A successful TWA launch opens without a browser address bar.

The [Digital Asset Links file](https://juetnexus.vercel.app/.well-known/assetlinks.json) must return HTTP 200 and contain the correct package ID:

`app.vercel.juetnexus.twa`

Both debug and release certificate fingerprints must be registered. Debug and release APKs use different signing certificates.

## Release Signing

Use the existing release keystore for every update. Never regenerate or replace it.

Existing release keystore:

`%USERPROFILE%\.juet-signing\juet-release.jks`

Alias: `release`

For verification:

```powershell
& "$env:ANDROID_HOME\build-tools\35.0.0\apksigner.bat" verify --print-certs android/project/juet-nexus-release.apk
```

The signing certificate must match the previously distributed APK.

## Build a Release APK

1. Update `appVersion` and increment `appVersionCode` in `android/twa-manifest.json`.
2. Build using the existing release keystore:

```powershell
.\android\build.ps1 -Mode Release -ReleaseKey "$env:USERPROFILE\.juet-signing\juet-release.jks" -KeyAlias release
```

3. Verify the APK signature and calculate its checksum:

```powershell
$apk = "android/project/juet-nexus-release.apk"
Get-FileHash -Algorithm SHA256 $apk
```

4. Install and test the APK on an Android device, including login, navigation, and offline behavior.
5. Create a GitHub Release with a matching version tag (for example, `v1.0.1`) and attach `juet-nexus-release.apk`.
6. Include the APK SHA-256 in the release notes and verify the release workflow.

## Important

- Keep the same package ID and release keystore for all updates.
- Never commit the keystore or passwords to GitHub.
- Debug APKs cannot directly update release-signed installations.
- Frontend-only changes can be deployed through Vercel without rebuilding the APK.
- Native Android or TWA configuration changes generally require a new APK.
