@echo off
chcp 65001 >nul
rem Простая установка без установщика. Сначала соберите проект через build.bat.
net session >nul 2>&1 || (echo Запустите этот файл от имени администратора: правая кнопка, Запуск от имени администратора. & pause & exit /b 1)
set "APP=%ProgramFiles%\Geckotouch CMS"
schtasks /end /tn ExpertDS >nul 2>&1
schtasks /delete /tn ExpertDS /f >nul 2>&1
taskkill /f /im GeckotouchDesktop.exe >nul 2>&1
taskkill /f /im GeckotouchCMS.exe >nul 2>&1
rem перенос данных после переименования продукта
if exist "%ProgramData%\ExpertDS" if not exist "%ProgramData%\Geckotouch" ren "%ProgramData%\ExpertDS" Geckotouch
mkdir "%APP%" 2>nul
copy /y "%~dp0dist\GeckotouchCMS.exe" "%APP%\GeckotouchCMS.exe" >nul || (echo Не найден dist\GeckotouchCMS.exe. Сначала запустите build.bat & pause & exit /b 1)
if not exist "%~dp0desktop\publish\GeckotouchDesktop.exe" (echo Сначала запустите build.bat для сборки оболочки & pause & exit /b 1)
xcopy /e /i /y "%~dp0desktop\publish\*" "%APP%\" >nul || (echo Не удалось скопировать оболочку & pause & exit /b 1)
copy /y "%~dp0tray.vbs" "%APP%\tray.vbs" >nul || (echo Не найден tray.vbs & pause & exit /b 1)
copy /y "%~dp0icon.ico" "%APP%\icon.ico" >nul
netsh advfirewall firewall delete rule name="Geckotouch CMS" >nul 2>&1
netsh advfirewall firewall add rule name="Geckotouch CMS" dir=in action=allow protocol=TCP localport=3000 >nul
reg add "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run" /v GeckotouchCMS /t REG_SZ /d "\"%APP%\GeckotouchDesktop.exe\"" /f >nul
start "" "%APP%\GeckotouchDesktop.exe" --open
echo Установлено. Значок Geckotouch CMS появится в трее и будет запускаться при входе в Windows.
pause
