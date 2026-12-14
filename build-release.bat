@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ============================================
echo  Math Universe - release build (NSIS + APK)
echo ============================================

for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "VERSION=%%v"
echo Version: %VERSION%

if "%ANDROID_HOME%"=="" (
  if exist "%LOCALAPPDATA%\Android\Sdk" set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
)
if "%ANDROID_HOME%"=="" (
  echo ERROR: ANDROID_HOME is not set and the default SDK was not found.
  goto :fail
)
set "ANDROID_SDK_ROOT=%ANDROID_HOME%"

if "%JAVA_HOME%"=="" (
  for /d %%d in ("C:\Program Files\Microsoft\jdk-*") do set "JAVA_HOME=%%~fd"
)
if not "%JAVA_HOME%"=="" (
  set "PATH=%JAVA_HOME%\bin;%PATH%"
) else (
  echo ERROR: JAVA_HOME is not set and no JDK was found.
  goto :fail
)

echo.
echo == Building NSIS installer ==
call npx tauri build --bundles nsis
if errorlevel 1 goto :fail

echo.
echo == Building Android APK / AAB ==
call npx tauri android build
if errorlevel 1 goto :fail

set "OUTDIR=src-tauri\gen\android\app\build\outputs\apk\universal"
set "UNSIGNED=%OUTDIR%\release\app-universal-release-unsigned.apk"
set "SIGNED=%OUTDIR%\math-universe-%VERSION%.apk"
if not exist "%UNSIGNED%" (
  echo ERROR: unsigned APK not found at %UNSIGNED%
  goto :fail
)

set "APKSIGNER=%ANDROID_HOME%\build-tools\36.0.0\apksigner.bat"
if not exist "%APKSIGNER%" (
  for /d %%d in ("%ANDROID_HOME%\build-tools\*") do set "APKSIGNER=%%~fd\apksigner.bat"
)
if not exist "%APKSIGNER%" (
  echo ERROR: apksigner not found under %ANDROID_HOME%\build-tools
  goto :fail
)

echo.
echo == Signing APK ==
copy /y "%UNSIGNED%" "%SIGNED%" >nul
call "%APKSIGNER%" sign --ks android-release.jks --ks-key-alias mathuniverse --ks-pass pass:mathuniverse --key-pass pass:mathuniverse "%SIGNED%"
if errorlevel 1 goto :fail
call "%APKSIGNER%" verify "%SIGNED%"
if errorlevel 1 goto :fail

echo.
echo ============================================
echo  BUILD FINISHED
echo  NSIS : %CD%\src-tauri\target\release\bundle\nsis\
echo  APK  : %CD%\%SIGNED%
echo  AAB  : %CD%\src-tauri\gen\android\app\build\outputs\bundle\universalRelease\app-universal-release.aab
echo ============================================
goto :end

:fail
echo.
echo BUILD FAILED.
exit /b 1

:end
pause
exit /b 0
