# JUET Nexus for Android

The launcher opens the production PWA at `https://juetnexus.vercel.app/dashboard` in a Trusted Web Activity. Authentication, ERP requests, navigation and offline caching still run on the web origin. The Android package uses the deployed PWA icons, splash background and three launcher shortcuts. Its source configuration is `android/twa-manifest.json`. Bubblewrap generates the disposable Gradle project in `android/project/`.

## Build a test APK

Use PowerShell on Windows with Node.js, npm, JDK 17 and the Android SDK command-line tools. Set `JAVA_HOME` to the JDK directory and `ANDROID_HOME` to the SDK directory. From the repository root, install the SDK components and build:

```powershell
$sdkmanager = Join-Path $env:ANDROID_HOME 'cmdline-tools/latest/bin/sdkmanager.bat'
& $sdkmanager --licenses
& $sdkmanager 'platform-tools' 'platforms;android-36' 'build-tools;35.0.0'
.\android\build.ps1
```

On the first run, point Bubblewrap at the same JDK and SDK if prompted. Generation downloads the published icons and Gradle dependencies. The launcher targets API 36 and supports API 24 and later. Connect an Android device with USB debugging enabled and install the APK:

```powershell
$adb = Join-Path $env:ANDROID_HOME 'platform-tools/adb.exe'
& $adb install -r android/project/app/build/outputs/apk/debug/app-debug.apk
```

The website association includes the certificate of this workstation's debug APK. A fresh debug keystore will produce a different fingerprint. To check the artifact you are installing, use:

```powershell
& "$env:ANDROID_HOME/build-tools/35.0.0/apksigner.bat" verify --print-certs android/project/app/build/outputs/apk/debug/app-debug.apk
```

## Verify the Trusted Web Activity

Open **JUET Nexus from its launcher icon**. If the dashboard opens without a browser URL bar, USB debugging is unnecessary.

The [production association file](https://juetnexus.vercel.app/.well-known/assetlinks.json) should return HTTP 200 directly with JSON for package `app.vercel.juetnexus.twa`. The existing debug certificate SHA-256 is `69:20:35:30:77:6A:C5:34:B8:7A:03:E3:22:09:37:40:94:A7:BC:F3:E6:A8:61:79:A6:CA:DE:CC:42:01:66:7D`. Before Play Store release, add the Google Play **app signing certificate** SHA-256 and deploy the updated association file as described below.

For optional diagnostics on Android 12 or later, connect the device with ADB and run:

```powershell
$adb = Join-Path $env:ANDROID_HOME 'platform-tools/adb.exe'
& $adb shell pm verify-app-links --re-verify app.vercel.juetnexus.twa
& $adb shell pm get-app-links app.vercel.juetnexus.twa
```

Allow time for verification, then repeat the second command and look for `juetnexus.vercel.app: verified`. This checks Android App Links. Launching the app checks the browser's TWA behavior.

While the debug fingerprint is published, this domain trusts APKs signed by that debug key for this package. To end that trust after testing, run the following from `android/` and redeploy the website. The command preserves any separately registered Play certificate.

```powershell
$debugFingerprint = ((Get-Content twa-manifest.json -Raw | ConvertFrom-Json).fingerprints | Where-Object name -eq 'local-debug').value
npm.cmd exec --yes --package=@bubblewrap/cli@1.28.1 -- bubblewrap fingerprint remove $debugFingerprint --output=../frontend/public/.well-known/assetlinks.json
```

## Sign a release bundle

Confirm the application ID `app.vercel.juetnexus.twa` before the first Play upload. Play uses that ID permanently. For each subsequent release, increase `appVersionCode` and set the user-visible `appVersion` in the TWA manifest. The build script regenerates the project when that manifest changes. If only the hosted icon artwork changes, run the following from `android/project/` before building:

```powershell
npm.cmd exec --yes --package=@bubblewrap/cli@1.28.1 -- bubblewrap update --manifest=../twa-manifest.json --skipVersionUpgrade
```

Use the existing registered upload key for an existing Play listing. For a new listing, create an upload key once outside the repository, enter the passwords at the prompts and keep a secure backup:

```powershell
$keyDir = Join-Path $env:USERPROFILE '.juet-signing'
New-Item -ItemType Directory -Force $keyDir | Out-Null
$uploadKey = Join-Path $keyDir 'juet-upload.jks'
& "$env:JAVA_HOME/bin/keytool.exe" -genkeypair -keystore $uploadKey -storetype JKS -alias upload -keyalg RSA -keysize 3072 -validity 10000
```

From the repository root, supply your keystore path and alias. The script builds the release bundle, signs it interactively and verifies the resulting signature:

```powershell
.\android\build.ps1 -Mode Release -UploadKey $uploadKey -KeyAlias upload
```

Upload `android/project/juet-nexus-release.aab`. Keep private keys and passwords outside source control. Play App Signing uses a separate app signing key to sign APKs distributed to devices. [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756)

## Associate the production domain

1. Create the app in Play Console, enable Play App Signing and upload the signed AAB to an internal testing release.
2. In Play Console's app integrity settings, copy the SHA-256 fingerprint under **App signing key certificate**. The upload certificate identifies uploads to Play and serves a different purpose.
3. From the repository root, run the commands below once for that fingerprint. They update the Android manifest configuration and the website association file together.

```powershell
Push-Location android
$playFingerprint = Read-Host 'Play app signing certificate SHA-256 (colon-separated)'
npm.cmd exec --yes --package=@bubblewrap/cli@1.28.1 -- bubblewrap fingerprint add $playFingerprint --name=play --output=../frontend/public/.well-known/assetlinks.json
Pop-Location
```

4. Deploy the updated web application to the production host. Check the response with `curl.exe -i https://juetnexus.vercel.app/.well-known/assetlinks.json`. It must return HTTP 200 directly, serve JSON and include `delegate_permission/common.handle_all_urls`, the application ID and the Play app signing fingerprint. The Play fingerprint is recorded separately under the name `play`. [Digital Asset Links configuration](https://developer.android.com/training/app-links/configure-assetlinks)
5. Install the Play-distributed build through the internal testing opt-in link. Use a separate device or remove any debug installation with the same application ID first. Repeat the launcher check in [Verify the Trusted Web Activity](#verify-the-trusted-web-activity).

## Test and publish

- On a device with a TWA-capable browser, launch from the icon and each shortcut. Check the splash, toolbar-free dashboard, Android Back, rotation and compact layouts.
- Sign in, open attendance, marks, exams and grades, then close and reopen the app. Check session renewal and sign-out. Browser storage is scoped to the origin and browser profile.
- Visit the dashboard online first. Switch to airplane mode and reopen a previously visited page. Check the existing offline experience, restore connectivity and refresh the academic data.
- Complete the Play listing, screenshots, feature graphic, privacy policy, Data safety, content rating and app access instructions. Give reviewers an authorized test account for sign-in. Describe the project's relationship to the university accurately.
- Complete Play Console's required testing and release checks for your account, then promote the tested bundle to production. Review the target API requirement before each submission. [Google Play target API requirements](https://developer.android.com/google/play/requirements/target-sdk)
