# Geckotouch CMS: собственное окно управления, значок в трее, запуск и контроль сервера.
param([switch]$Open)   # -Open: только открыть окно (запустив сервер, если он не работает)
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$dir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe  = Join-Path $dir 'GeckotouchCMS.exe'
$data = Join-Path $env:ProgramData 'Geckotouch'

function Get-Port {
    try {
        $c = Get-Content (Join-Path $data 'config.json') -Raw | ConvertFrom-Json
        if ($c.port) { return [int]$c.port }
    } catch {}
    return 3000
}
function Test-Server {
    $t = New-Object System.Net.Sockets.TcpClient
    $ok = $false
    try {
        $a = $t.BeginConnect('127.0.0.1', (Get-Port), $null, $null)
        $ok = $a.AsyncWaitHandle.WaitOne(400) -and $t.Connected
    } catch {}
    $t.Close()
    return $ok
}
function Start-Server { if (-not (Test-Server)) { Start-Process -FilePath $exe -WindowStyle Hidden } }
function Stop-Server  { Get-Process -Name 'GeckotouchCMS' | Stop-Process -Force }
function Wait-Server([int]$sec) {
    for ($i = 0; $i -lt ($sec * 4); $i++) { if (Test-Server) { return $true }; Start-Sleep -Milliseconds 250 }
    return $false
}
function Find-Browser {
    $list = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
    )
    foreach ($p in $list) { if ($p -and (Test-Path $p)) { return $p } }
    foreach ($k in 'msedge.exe', 'chrome.exe') {
        $p = (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$k").'(default)'
        if ($p -and (Test-Path $p)) { return $p }
    }
    return $null
}
# Своё окно: без вкладок и адресной строки, отдельный профиль (вход в CMS запоминается)
function Open-Cms {
    $url = ('http://localhost:{0}/' -f (Get-Port))
    $b = Find-Browser
    if ($b) {
        $prof = Join-Path $data 'window'
        Start-Process -FilePath $b -ArgumentList @("--app=$url", "--user-data-dir=$prof", '--window-size=1440,920', '--no-first-run', '--no-default-browser-check')
    } else { Start-Process $url }
}

if ($Open) {
    Start-Server
    [void](Wait-Server 12)
    Open-Cms
    exit
}

# Только одна копия значка на пользователя
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\GeckotouchCMSTray', [ref]$created)
if (-not $created) { exit }
$script:quit = $false

$ni = New-Object System.Windows.Forms.NotifyIcon
$ni.Icon = New-Object System.Drawing.Icon((Join-Path $dir 'icon.ico'), [System.Windows.Forms.SystemInformation]::SmallIconSize)
$ni.Text = 'Geckotouch CMS'
function Balloon([string]$text, [string]$kind = 'Info') {
    $ni.ShowBalloonTip(4000, 'Geckotouch CMS', $text, [System.Windows.Forms.ToolTipIcon]::$kind)
}
function Copy-PlayerUrl {
    $u = $null
    try {
        $o = (Invoke-RestMethod -Uri ('http://localhost:{0}/api/local/info' -f (Get-Port)) -TimeoutSec 3).urls | Select-Object -First 1
        if ($o) { $u = $o.url }
    } catch {}
    if ($u) { [System.Windows.Forms.Clipboard]::SetText($u); Balloon ('Адрес для панелей скопирован: ' + $u) }
    else { Balloon 'Адрес пока недоступен. Сервер запущен?' 'Warning' }
}
function Restart-Server {
    Stop-Server; Start-Sleep -Seconds 1; Start-Server
    if (Wait-Server 10) { Balloon 'Сервер перезапущен' } else { Balloon 'Сервер не запустился. Смотрите журнал.' 'Error' }
}
function Reset-AdminPassword {
    $a = [System.Windows.Forms.MessageBox]::Show('Сбросить пароль администратора? Будет создан новый временный пароль, все текущие входы в CMS будут закрыты.', 'Geckotouch CMS', 'YesNo', 'Question')
    if ($a -ne 'Yes') { return }
    try {
        $r = Invoke-RestMethod -Method Post -Uri ('http://localhost:{0}/api/local/reset-admin' -f (Get-Port)) -TimeoutSec 5
        [void][System.Windows.Forms.MessageBox]::Show("Логин: $($r.name)`nНовый пароль: $($r.password)`n`nЗапишите пароль и сразу смените его в окне Geckotouch CMS (кнопка «Пароль»).", 'Geckotouch CMS')
    } catch { Balloon 'Не удалось сбросить пароль. Сервер запущен?' 'Warning' }
}
function Quit-All {
    $script:quit = $true
    $timer.Stop(); Stop-Server
    $ni.Visible = $false; $ni.Dispose()
    [System.Windows.Forms.Application]::Exit()
}

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add('Открыть Geckotouch CMS')
$open.Font = New-Object System.Drawing.Font($open.Font, [System.Drawing.FontStyle]::Bold)
$open.add_Click({ Open-Cms })
$menu.Items.Add('Скопировать адрес плеера для панелей').add_Click({ Copy-PlayerUrl })
$menu.Items.Add('Журнал').add_Click({ Start-Process notepad.exe (Join-Path $data 'server.log') })
[void]$menu.Items.Add('-')
$menu.Items.Add('Перезапустить сервер').add_Click({ Restart-Server })
$menu.Items.Add('Сбросить пароль администратора…').add_Click({ Reset-AdminPassword })
[void]$menu.Items.Add('-')
$menu.Items.Add('Выход (остановить сервер)').add_Click({ Quit-All })
$ni.ContextMenuStrip = $menu
$ni.add_DoubleClick({ Open-Cms })
$ni.Visible = $true

# Сторож: если сервер упал, поднимаем снова
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 30000
$timer.add_Tick({ if (-not $script:quit -and -not (Test-Server)) { Start-Server } })
$timer.Start()

Start-Server
if (Wait-Server 12) { Balloon ('Сервер запущен. Двойной щелчок по значку открывает окно управления.') }
else { Balloon 'Сервер не запустился. Нажмите «Журнал» в меню значка.' 'Error' }

[System.Windows.Forms.Application]::Run()
