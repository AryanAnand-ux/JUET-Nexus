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

The [production association file](https://juetnexus.vercel.app/.well-known/assetlinks.json) should return HTTP 200 directly with JSON for package `app.vercel.juetnexus.twa`. The existing debug certificate SHA-256 is `69:20:35:30:77:6A:C5:34:B8:7A:03:E3:22:09:37:40:94:A7:BC:F3:E6:A8:61:79:A6:CA:DE:CC:42:01:66:7D`. Direct releases require a second association for the release certificate.

For optional diagnostics on Android 12 or later, connect the device with ADB and run:

```powershell
$adb = Join-Path $env:ANDROID_HOME 'platform-tools/adb.exe'
& $adb shell pm verify-app-links --re-verify app.vercel.juetnexus.twa
& $adb shell pm get-app-links app.vercel.juetnexus.twa
```

Allow time for verification, then repeat the second command and look for `juetnexus.vercel.app: verified`. This checks Android App Links. Launching the app checks the browser's TWA behavior.

## Set up direct release signing once

Use the same private release key and package ID for every GitHub release. A debug installation has a different signer and cannot accept the release APK as an in-place update. For the first switch, use a separate test device or uninstall the debug app first.

If you already distributed a signed release, locate its original keystore and alias. Compare its public SHA-256 with the signer of the previously distributed APK using the verification command above. Losing that key prevents normal in-place updates.

For a **first release only**, the owner can run these commands locally. Choose strong passwords at the interactive prompts and keep an encrypted offline backup of the keystore and a separate password backup.

```powershell
$keyDir = Join-Path $env:USERPROFILE '.juet-signing'
New-Item -ItemType Directory -Force $keyDir | Out-Null
$releaseKey = Join-Path $keyDir 'juet-release.jks'
if (Test-Path -LiteralPath $releaseKey) { throw 'Keystore already exists.' }
& "$env:JAVA_HOME/bin/keytool.exe" -genkeypair -keystore $releaseKey -storetype JKS -alias release -keyalg RSA -keysize 3072 -validity 10000
```

Display the public certificate digest with the following command. Substitute your actual alias if reusing an existing key.

```powershell
& "$env:JAVA_HOME/bin/keytool.exe" -list -v -keystore $releaseKey -alias release
```

From the repository root, register the SHA-256 value once. This appends the named release fingerprint alongside the existing debug association. Review both JSON files and deploy the web change through the existing production integration before distributing the APK.

```powershell
Push-Location android
$releaseFingerprint = Read-Host 'Public release certificate SHA-256 (colon-separated)'
npm.cmd exec --yes --package=@bubblewrap/cli@1.28.1 -- bubblewrap fingerprint add $releaseFingerprint --name=github-release --output=../frontend/public/.well-known/assetlinks.json
Pop-Location
curl.exe -i https://juetnexus.vercel.app/.well-known/assetlinks.json
```

Check for HTTP 200, JSON content type, the package ID and both expected fingerprints. Keep the release fingerprint pinned across updates.

## Build and distribute a release APK

1. In `android/twa-manifest.json`, set `appVersion` to the release version and increase `appVersionCode` above the last distributed build. Keep `app.vercel.juetnexus.twa` and the original signing key.
2. Run the build from the repository root. Signing is interactive. The script checks the key's public certificate before invoking Gradle and checks the APK identity, alignment and signature before writing the release output.

```powershell
.\android\build.ps1 -Mode Release -ReleaseKey $releaseKey -KeyAlias release
$apk = 'android/project/juet-nexus-release.apk'
Get-FileHash -Algorithm SHA256 $apk
```

3. After a successful build, install the APK on a test device. For updates, install over the previous **release** with `adb install -r android/project/juet-nexus-release.apk`. Check toolbar-free launch, login, navigation and the offline dashboard.
4. Create a draft GitHub Release for the reviewed source commit. Use a three-part version tag such as `v1.0.0` matching `appVersion`. Attach only `juet-nexus-release.apk` and include the file's SHA-256 in the release notes. This checksum identifies the download. Publish the tested draft and check the **Verify release APK** workflow result. It downloads the published asset, checks its signature, package and version against the tag, and reports its checksum using read-only access. The signing key stays on your machine.
5. Users can download the APK from GitHub Releases, allow installation from their download app when Android prompts, and open the file to install or update. Future installations over a release require the same package and signing key.
