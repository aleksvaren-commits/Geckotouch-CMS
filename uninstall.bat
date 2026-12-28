@echo off
chcp 65001 >nul
net session >nul 2>&1 || (echo Запустите от имени администратора. & pause & exit /b 1)
schtasks /end /tn ExpertDS >nul 2>&1
schtasks /delete /tn ExpertDS /f >nul 2>&1
taskkill /f /im GeckotouchDesktop.exe >nul 2>&1
taskkill /f /im GeckotouchCMS.exe >nul 2>&1
taskkill /f /im ExpertDS.exe >nul 2>&1
reg delete "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run" /v GeckotouchCMS /f >nul 2>&1
reg delete "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run" /v ExpertDS /f >nul 2>&1
netsh advfirewall firewall delete rule name="Geckotouch CMS" >nul 2>&1
rmdir /s /q "%ProgramFiles%\Geckotouch CMS" 2>nul
rmdir /s /q "%ProgramFiles%\ExpertDS" 2>nul
rmdir /s /q "%ProgramFiles(x86)%\ExpertDS" 2>nul
echo Программа удалена. Данные (файлы и настройки) остались в C:\ProgramData\Geckotouch.
pause
