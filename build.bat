@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Geckotouch CMS - build
set "LOG=%~dp0build.log"
>"%LOG%" echo Geckotouch CMS build started: %DATE% %TIME%
echo Geckotouch CMS build

echo [CHECK] Node.js
where node >nul 2>&1
if errorlevel 1 goto no_node
node --version

echo [CHECK] .NET 8 SDK
where dotnet >nul 2>&1
if errorlevel 1 goto no_dotnet
dotnet --list-sdks | findstr /b "8." >nul
if errorlevel 1 goto no_dotnet8

echo [CHECK] Inno Setup 6/7
set "ISCC="
for %%P in ("%ProgramFiles(x86)%\Inno Setup 7" "%ProgramFiles%\Inno Setup 7" "%LocalAppData%\Programs\Inno Setup 7" "%ProgramFiles(x86)%\Inno Setup 6" "%ProgramFiles%\Inno Setup 6" "%LocalAppData%\Programs\Inno Setup 6") do if exist "%%~P\ISCC.exe" if not defined ISCC set "ISCC=%%~P\ISCC.exe"
if not defined ISCC goto no_inno

if not exist dist mkdir dist

echo [1/3] Building server EXE...
node --experimental-sea-config sea-config.json >>"%LOG%" 2>&1
if errorlevel 1 goto failed
node -e "require('fs').copyFileSync(process.execPath,'dist\\GeckotouchCMS.exe')" >>"%LOG%" 2>&1
if errorlevel 1 goto failed
if exist icon.ico (
  call npm install rcedit --no-save --no-audit --no-fund >>"%LOG%" 2>&1
  if errorlevel 1 (
    echo WARNING: rcedit install failed; continuing without custom EXE icon.
  ) else (
    node seticon.mjs >>"%LOG%" 2>&1
    if errorlevel 1 echo WARNING: custom EXE icon could not be applied; continuing.
  )
)
call npx --yes postject dist\GeckotouchCMS.exe NODE_SEA_BLOB sea-prep.blob --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2 >>"%LOG%" 2>&1
if errorlevel 1 goto failed

echo [2/3] Building WebView2 desktop host...
dotnet publish desktop\GeckotouchDesktop.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o desktop\publish >>"%LOG%" 2>&1
if errorlevel 1 goto failed
copy /y icon.ico desktop\publish\icon.ico >>"%LOG%" 2>&1

echo [3/3] Building installer...
"%ISCC%" installer.iss >>"%LOG%" 2>&1
if errorlevel 1 goto failed

echo.
echo BUILD SUCCESS: dist\Geckotouch-CMS-Setup.exe
echo Full log: "%LOG%"
if not defined CI pause
exit /b 0

:no_node
echo ERROR: Node.js not found in PATH. Install Node.js 22 LTS.
goto failed
:no_dotnet
echo ERROR: .NET SDK not found. Install .NET 8 SDK.
goto failed
:no_dotnet8
echo ERROR: .NET 8 SDK not installed. Install .NET 8 SDK.
goto failed
:no_inno
echo ERROR: Inno Setup 6 or 7 not found. Install Inno Setup.
goto failed
:failed
echo.
echo BUILD FAILED. Details are in build.log:
echo "%LOG%"
if exist "%LOG%" type "%LOG%"
if not defined CI pause
exit /b 1
