[CmdletBinding()]
param(
    [ValidateSet('Debug', 'Release')][string]$Mode = 'Debug',
    [string]$UploadKey,
    [string]$KeyAlias = 'upload'
)

$ErrorActionPreference = 'Stop'
$manifest = Join-Path $PSScriptRoot 'twa-manifest.json'
$project = Join-Path $PSScriptRoot 'project'
if ($Mode -eq 'Release') {
    if (-not $UploadKey) { throw 'Supply -UploadKey with the path to your private Play upload keystore.' }
    $UploadKey = (Resolve-Path -LiteralPath $UploadKey).Path
}
if (-not $env:JAVA_HOME -or -not (Test-Path "$env:JAVA_HOME/bin/jarsigner.exe")) {
    throw 'Set JAVA_HOME to your JDK 17 installation (see README.md).'
}
if (-not $env:ANDROID_HOME -or -not (Test-Path "$env:ANDROID_HOME/platforms/android-36/android.jar")) {
    throw 'Set ANDROID_HOME to the Android SDK installation containing platform android-36.'
}

New-Item -ItemType Directory -Path $project -Force | Out-Null
Push-Location -LiteralPath $project
try {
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
        & .\gradlew.bat :app:bundleRelease
        if ($LASTEXITCODE -ne 0) { throw 'Release bundle build failed.' }
        # jarsigner prompts privately. The upload password never enters the script.
        $signed = 'juet-nexus-release.aab'
        & "$env:JAVA_HOME/bin/jarsigner.exe" -keystore $UploadKey -signedjar $signed 'app/build/outputs/bundle/release/app-release.aab' $KeyAlias
        if ($LASTEXITCODE -ne 0) { throw 'AAB signing failed.' }
        & "$env:JAVA_HOME/bin/jarsigner.exe" -verify $signed
        if ($LASTEXITCODE -ne 0) { throw 'AAB signature verification failed.' }
        Get-Item $signed
    }
} finally {
    Pop-Location
}
