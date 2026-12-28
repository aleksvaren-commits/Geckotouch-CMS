@echo off
setlocal
cd /d "%~dp0"
title Geckotouch CMS - build launcher
call "%~dp0build.bat"
echo.
echo Build script finished with exit code %ERRORLEVEL%.
pause
