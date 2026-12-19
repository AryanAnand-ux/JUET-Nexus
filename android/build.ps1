[CmdletBinding()]
param(
    [ValidateSet('Debug', 'Release')][string]$Mode = 'Debug',
    [string]$ReleaseKey,
    [string]$KeyAlias = 'release'
)

$ErrorActionPreference = 'Stop'
$manifest = Join-Path $PSScriptRoot 'twa-manifest.json'
$project = Join-Path $PSScriptRoot 'project'
if ($Mode -eq 'Release') {
    if (-not $ReleaseKey) { throw 'Supply -ReleaseKey with the path to your existing release keystore.' }
    $ReleaseKey = (Resolve-Path -LiteralPath $ReleaseKey).Path
    $config = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
    $releasePins = @($config.fingerprints | Where-Object name -eq 'github-release')
    $debugPins = @($config.fingerprints | Where-Object name -eq 'local-debug')
    if ($config.packageId -cne 'app.vercel.juetnexus.twa' -or $releasePins.Count -ne 1 -or
        $releasePins[0].value -notmatch '^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$' -or
        $releasePins[0].value -in $debugPins.value) { throw 'Register a distinct github-release certificate for the existing package (see README.md).' }
    $pin = $releasePins[0].value.Replace(':', '')
    $links = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../frontend/public/.well-known/assetlinks.json') -Raw | ConvertFrom-Json
    $association = $links | Where-Object {
        $_.target.namespace -ceq 'android_app' -and $_.target.package_name -ceq $config.packageId -and
        $_.relation -ccontains 'delegate_permission/common.handle_all_urls' -and
        $_.target.sha256_cert_fingerprints -contains $releasePins[0].value
    }
    if (-not $association) { throw 'The website association is missing the registered release certificate.' }
}
if (-not $env:JAVA_HOME -or -not (Test-Path "$env:JAVA_HOME/bin/javac.exe")) {
    throw 'Set JAVA_HOME to your JDK 17 installation (see README.md).'
}
if (-not $env:ANDROID_HOME -or -not (Test-Path "$env:ANDROID_HOME/platforms/android-36/android.jar")) {
    throw 'Set ANDROID_HOME to the Android SDK installation containing platform android-36.'
}

New-Item -ItemType Directory -Path $project -Force | Out-Null
$signingDirectory = $null
Push-Location -LiteralPath $project
try {
    if ($Mode -eq 'Release') {
        $tools = Join-Path $env:ANDROID_HOME 'build-tools/35.0.0'
        foreach ($tool in 'apksigner.bat','zipalign.exe','aapt.exe') {
            if (-not (Test-Path "$tools/$tool")) { throw "Missing Android build tool: $tool" }
        }
        $signingDirectory = New-Item -ItemType Directory -Path ([guid]::NewGuid().ToString())
        $cert = Join-Path $signingDirectory.FullName 'signer.der'
        & "$env:JAVA_HOME/bin/keytool.exe" -exportcert -keystore $ReleaseKey -alias $KeyAlias -file $cert
        if ($LASTEXITCODE -ne 0 -or (Get-FileHash $cert -Algorithm SHA256).Hash -ne $pin) {
            throw 'Release keystore certificate does not match the registered github-release fingerprint.'
        }
    }
    # Bubblewrap records this checksum when it generates the Gradle project.
    $checksum = if (Test-Path 'manifest-checksum.txt') { (Get-Content 'manifest-checksum.txt' -Raw).Trim() }
    if (-not (Test-Path 'gradlew.bat') -or $checksum -ne (Get-FileHash $manifest -Algorithm SHA1).Hash) {
        & npm.cmd exec --yes --package=@bubblewrap/cli@1.28.1 -- bubblewrap update "--manifest=$manifest" --skipVersionUpgrade
        if ($LASTEXITCODE -ne 0) { throw 'Bubblewrap project generation failed.' }
    }

    if ($Mode -eq 'Debug') {
        & .\gradlew.bat :app:assembleDebug
        if ($LASTEXITCODE -ne 0) { throw 'Debug APK build failed.' }
        Get-Item 'app/build/outputs/apk/debug/app-debug.apk'
    } else {
        & .\gradlew.bat :app:assembleRelease
        if ($LASTEXITCODE -ne 0) { throw 'Release APK build failed.' }
        $unsigned = 'app/build/outputs/apk/release/app-release-unsigned.apk'
        $identity = & "$tools/aapt.exe" dump badging $unsigned | Select-String '^package:'
        if ($LASTEXITCODE -ne 0 -or "$identity" -notmatch "^package: name='app\.vercel\.juetnexus\.twa' versionCode='$($config.appVersionCode)' ") {
            throw 'Unexpected APK package or version code.'
        }
        & "$tools/zipalign.exe" -c -P 16 4 $unsigned
        if ($LASTEXITCODE -ne 0) { throw 'Unsigned APK alignment check failed.' }
        $candidate = Join-Path $signingDirectory.FullName 'signed.apk'
        & "$tools/apksigner.bat" sign --ks $ReleaseKey --ks-key-alias $KeyAlias --out $candidate $unsigned
        if ($LASTEXITCODE -ne 0) { throw 'APK signing failed.' }
        $report = & "$tools/apksigner.bat" verify --print-certs $candidate
        if ($LASTEXITCODE -ne 0 -or $report -notcontains "Signer #1 certificate SHA-256 digest: $pin") {
            throw 'APK signature verification failed.'
        }
        $signed = 'juet-nexus-release.apk'
        Move-Item -LiteralPath $candidate -Destination $signed -Force
        Get-Item $signed
    }
} finally {
    if ($signingDirectory) {
        foreach ($file in 'signer.der','signed.apk','signed.apk.idsig') {
            Remove-Item -LiteralPath (Join-Path $signingDirectory.FullName $file) -Force -ErrorAction SilentlyContinue
        }
        [System.IO.Directory]::Delete($signingDirectory.FullName)
    }
    Pop-Location
}
