[Setup]
AppId=GeckotouchCMS
AppName=Geckotouch CMS
AppVersion=1.1.26
AppPublisher=Geckotouch
DefaultDirName={autopf}\Geckotouch CMS
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=dist
OutputBaseFilename=Geckotouch-CMS-Setup
Compression=lzma
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\icon.ico
SolidCompression=yes
CloseApplications=yes
CloseApplicationsFilter=GeckotouchDesktop.exe,GeckotouchCMS.exe,ExpertDS.exe,ExpertDSDesktop.exe

[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"

[Files]
Source: "dist\GeckotouchCMS.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "icon.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "tray.vbs"; DestDir: "{app}"; Flags: ignoreversion
Source: "desktop\publish\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Dirs]
; папка данных: разрешаем запись обычным пользователям, под которыми работает сервер
Name: "{commonappdata}\Geckotouch"; Permissions: users-modify

[Icons]
Name: "{autoprograms}\Geckotouch CMS (управление)"; Filename: "{app}\GeckotouchDesktop.exe"; Parameters: "--open"; IconFilename: "{app}\icon.ico"
Name: "{autodesktop}\Geckotouch CMS (управление)"; Filename: "{app}\GeckotouchDesktop.exe"; Parameters: "--open"; IconFilename: "{app}\icon.ico"; Check: WantDesktop
Name: "{autoprograms}\Geckotouch CMS (запустить сервер и значок)"; Filename: "wscript.exe"; Parameters: "//B ""{app}\tray.vbs"""; IconFilename: "{app}\icon.ico"

[InstallDelete]
; если ярлык на рабочем столе отключили при изменении параметров
Type: files; Name: "{autodesktop}\Geckotouch CMS (управление).lnk"; Check: not WantDesktop
Type: files; Name: "{autodesktop}\ExpertDS (управление).lnk"
Type: files; Name: "{autoprograms}\ExpertDS (управление).lnk"
Type: files; Name: "{autoprograms}\ExpertDS (запустить сервер и значок).lnk"

[Registry]
; Значок и сервер стартуют при входе пользователя в Windows
Root: HKLM; Subkey: "SOFTWARE\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "GeckotouchCMS"; ValueData: """{app}\GeckotouchDesktop.exe"" --tray"; Flags: uninsdeletevalue; Check: WantAutostart
Root: HKLM; Subkey: "SOFTWARE\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "GeckotouchCMS"; Flags: deletevalue; Check: not WantAutostart

[Run]
; убираем задачу и процесс от прошлых версий, чтобы не занимали порт
Filename: "schtasks"; Parameters: "/end /tn ExpertDS"; Flags: runhidden
Filename: "schtasks"; Parameters: "/delete /tn ExpertDS /f"; Flags: runhidden
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""Geckotouch CMS"""; Flags: runhidden
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""Geckotouch CMS"""; Flags: runhidden
Filename: "netsh"; Parameters: "advfirewall firewall add rule name=""Geckotouch CMS"" dir=in action=allow protocol=TCP localport={code:GetPort}"; Flags: runhidden
; после установки сразу открываем главное окно; оболочка сама запускает сервер и создаёт значок в трее
; запуск от имени текущего пользователя, без runhidden, чтобы окно было видимым
Filename: "{app}\GeckotouchDesktop.exe"; Parameters: "--open"; Flags: nowait runasoriginaluser

[UninstallRun]
Filename: "taskkill"; Parameters: "/f /im GeckotouchDesktop.exe"; Flags: runhidden; RunOnceId: "KillDesktop"
Filename: "taskkill"; Parameters: "/f /im GeckotouchCMS.exe"; Flags: runhidden; RunOnceId: "KillApp"
Filename: "schtasks"; Parameters: "/delete /tn ExpertDS /f"; Flags: runhidden; RunOnceId: "DeleteTask"
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""Geckotouch CMS"""; Flags: runhidden; RunOnceId: "DeleteFirewall"

[Code]
var
  ModePage: TInputOptionWizardPage;
  OptPage: TWizardPage;
  PortEdit: TNewEdit;
  PublicEdit: TNewEdit;
  AutoCheck: TNewCheckBox;
  DeskCheck: TNewCheckBox;
  IsInstalled: Boolean;
  UninstallCmd: String;
  HasLegacy: Boolean;
  LegacyCmd: String;
  AbortSetup: Boolean;

// ---------- поиск уже установленной программы ----------

function FindUninstall(var Cmd: String): Boolean;
var
  K: String;
begin
  K := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\GeckotouchCMS_is1';
  Result := RegQueryStringValue(HKLM64, K, 'UninstallString', Cmd);
  if not Result then
    Result := RegQueryStringValue(HKLM32, K, 'UninstallString', Cmd);
end;

// ---------- переезд с прежнего названия ExpertDS ----------

function FindLegacy(var Cmd: String): Boolean;
var
  K: String;
begin
  K := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\ExpertDS_is1';
  Result := RegQueryStringValue(HKLM64, K, 'UninstallString', Cmd);
  if not Result then
    Result := RegQueryStringValue(HKLM32, K, 'UninstallString', Cmd);
end;

// данные переносятся ДО удаления старой версии, чтобы её программа удаления их не тронула
procedure MigrateData();
var
  OldDir, NewDir: String;
begin
  OldDir := ExpandConstant('{commonappdata}\ExpertDS');
  NewDir := ExpandConstant('{commonappdata}\Geckotouch');
  if DirExists(OldDir) and (not DirExists(NewDir)) then
    RenameFile(OldDir, NewDir);
end;

function InitializeSetup(): Boolean;
begin
  Result := True;
  HasLegacy := FindLegacy(LegacyCmd);
  if HasLegacy and (not WizardSilent) then
    MsgBox('Найдена программа ExpertDS: продукт теперь называется Geckotouch CMS.' + #13#10 + #13#10 +
      'Старая версия будет заменена новой. Ваши данные, настройки, пользователи и привязанные панели сохранятся.', mbInformation, MB_OK);
end;

// ---------- чтение прежних настроек из config.json ----------

function CfgFile(): String;
var
  F: String;
begin
  F := ExpandConstant('{commonappdata}\Geckotouch\config.json');
  if (not FileExists(F)) and FileExists(ExpandConstant('{commonappdata}\ExpertDS\config.json')) then
    F := ExpandConstant('{commonappdata}\ExpertDS\config.json');
  Result := F;
end;

function ReadCfgPort(): String;
var
  S: AnsiString;
  T: String;
  I, J: Integer;
begin
  Result := '3000';
  if LoadStringFromFile(CfgFile(), S) then
  begin
    T := String(S);
    I := Pos('"port"', T);
    if I > 0 then
    begin
      Delete(T, 1, I + 5);
      I := Pos(':', T);
      if I > 0 then
      begin
        Delete(T, 1, I);
        T := Trim(T);
        J := 1;
        while (J <= Length(T)) and (T[J] >= '0') and (T[J] <= '9') do
          J := J + 1;
        if J > 1 then
          Result := Copy(T, 1, J - 1);
      end;
    end;
  end;
end;

function ReadCfgPublic(): String;
var
  S: AnsiString;
  T: String;
  I, J: Integer;
begin
  Result := '';
  if LoadStringFromFile(CfgFile(), S) then
  begin
    T := String(S);
    I := Pos('"publicUrl"', T);
    if I > 0 then
    begin
      Delete(T, 1, I + 10);
      I := Pos('"', T);
      if I > 0 then
      begin
        Delete(T, 1, I);
        J := Pos('"', T);
        if J > 0 then
          Result := Copy(T, 1, J - 1);
      end;
    end;
  end;
end;

// ---------- значения выбранных параметров (используются в разделах выше) ----------

function GetPort(Param: String): String;
var
  N: Integer;
begin
  Result := '3000';
  if PortEdit <> nil then
  begin
    N := StrToIntDef(Trim(PortEdit.Text), 0);
    if (N >= 1024) and (N <= 65535) then
      Result := IntToStr(N);
  end;
end;

function WantAutostart(): Boolean;
begin
  Result := True;
  if AutoCheck <> nil then
    Result := AutoCheck.Checked;
end;

function WantDesktop(): Boolean;
begin
  Result := True;
  if DeskCheck <> nil then
    Result := DeskCheck.Checked;
end;

procedure WriteCfg();
var
  Dir, Json, Pub: String;
begin
  Dir := ExpandConstant('{commonappdata}\Geckotouch');
  ForceDirectories(Dir);
  Pub := '';
  if PublicEdit <> nil then
    Pub := Trim(PublicEdit.Text);
  StringChangeEx(Pub, '\', '\\', True);
  StringChangeEx(Pub, '"', '\"', True);
  Json := '{' + #13#10 + '  "port": ' + GetPort('') + ',' + #13#10 + '  "publicUrl": "' + Pub + '"' + #13#10 + '}' + #13#10;
  SaveStringToFile(Dir + '\config.json', AnsiString(Json), False);
end;

// ---------- страницы мастера ----------

procedure InitializeWizard();
var
  T: TNewStaticText;
begin
  IsInstalled := FindUninstall(UninstallCmd);
  AbortSetup := False;

  ModePage := CreateInputOptionPage(wpWelcome, 'Geckotouch CMS уже установлен', 'Выберите действие',
    'Что вы хотите сделать с установленной программой?', True, False);
  ModePage.Add('Обновить: заменить программу, сохранить настройки и данные');
  ModePage.Add('Изменить параметры: порт, автозапуск, ярлык, внешний адрес');
  ModePage.Add('Удалить Geckotouch CMS');
  ModePage.SelectedValueIndex := 0;

  OptPage := CreateCustomPage(wpSelectDir, 'Параметры Geckotouch CMS',
    'Порт сервера, автозапуск и адрес для удалённого доступа');

  T := TNewStaticText.Create(OptPage);
  T.Parent := OptPage.Surface;
  T.Caption := 'Порт сервера (по умолчанию 3000):';
  T.Left := 0;
  T.Top := 0;
  T.AutoSize := True;

  PortEdit := TNewEdit.Create(OptPage);
  PortEdit.Parent := OptPage.Surface;
  PortEdit.Left := 0;
  PortEdit.Top := T.Top + T.Height + ScaleY(4);
  PortEdit.Width := ScaleX(120);
  PortEdit.Text := ReadCfgPort();

  T := TNewStaticText.Create(OptPage);
  T.Parent := OptPage.Surface;
  T.Caption := 'Внешний адрес для доступа через интернет (необязательно), например https://signage.example.com:';
  T.Left := 0;
  T.Top := PortEdit.Top + PortEdit.Height + ScaleY(14);
  T.Width := OptPage.SurfaceWidth;
  T.WordWrap := True;
  T.AutoSize := True;

  PublicEdit := TNewEdit.Create(OptPage);
  PublicEdit.Parent := OptPage.Surface;
  PublicEdit.Left := 0;
  PublicEdit.Top := T.Top + T.Height + ScaleY(4);
  PublicEdit.Width := OptPage.SurfaceWidth;
  PublicEdit.Text := ReadCfgPublic();

  AutoCheck := TNewCheckBox.Create(OptPage);
  AutoCheck.Parent := OptPage.Surface;
  AutoCheck.Caption := 'Запускать Geckotouch CMS при входе в Windows';
  AutoCheck.Left := 0;
  AutoCheck.Top := PublicEdit.Top + PublicEdit.Height + ScaleY(18);
  AutoCheck.Width := OptPage.SurfaceWidth;
  AutoCheck.Checked := True;

  DeskCheck := TNewCheckBox.Create(OptPage);
  DeskCheck.Parent := OptPage.Surface;
  DeskCheck.Caption := 'Создать ярлык на рабочем столе';
  DeskCheck.Left := 0;
  DeskCheck.Top := AutoCheck.Top + AutoCheck.Height + ScaleY(6);
  DeskCheck.Width := OptPage.SurfaceWidth;
  DeskCheck.Checked := True;

  if IsInstalled then
  begin
    AutoCheck.Checked := RegValueExists(HKLM64, 'SOFTWARE\Microsoft\Windows\CurrentVersion\Run', 'GeckotouchCMS');
    DeskCheck.Checked := FileExists(ExpandConstant('{commondesktop}\Geckotouch CMS (управление).lnk'));
  end;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  // страница выбора действия только если программа уже стоит
  if PageID = ModePage.ID then
    Result := not IsInstalled;
  // параметры спрашиваем при установке и при режиме «Изменить»; при «Обновить» оставляем прежние
  if PageID = OptPage.ID then
    Result := IsInstalled and (ModePage.SelectedValueIndex = 0);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  RC, N: Integer;
  Pub: String;
begin
  Result := True;

  if IsInstalled and (CurPageID = ModePage.ID) and (ModePage.SelectedValueIndex = 2) then
  begin
    // удаление: запускаем программу удаления и закрываем мастер
    Result := False;
    Exec(RemoveQuotes(UninstallCmd), '', '', SW_SHOWNORMAL, ewNoWait, RC);
    AbortSetup := True;
    WizardForm.Close;
    Exit;
  end;

  if CurPageID = OptPage.ID then
  begin
    N := StrToIntDef(Trim(PortEdit.Text), 0);
    if (N < 1024) or (N > 65535) then
    begin
      MsgBox('Порт должен быть числом от 1024 до 65535.', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    Pub := Trim(PublicEdit.Text);
    if (Pub <> '') and (Pos('http://', LowerCase(Pub)) <> 1) and (Pos('https://', LowerCase(Pub)) <> 1) then
    begin
      MsgBox('Внешний адрес должен начинаться с http:// или https://', mbError, MB_OK);
      Result := False;
      Exit;
    end;
  end;
end;

procedure CancelButtonClick(CurPageID: Integer; var Cancel, Confirm: Boolean);
begin
  if AbortSetup then
    Confirm := False;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssInstall then
  begin
    MigrateData();
    WriteCfg();
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  R: Integer;
begin
  // останавливаем значок и сервер, чтобы заменить файлы
  Exec('schtasks', '/end /tn ExpertDS', '', SW_HIDE, ewWaitUntilTerminated, R);
  Exec('taskkill', '/f /im GeckotouchDesktop.exe', '', SW_HIDE, ewWaitUntilTerminated, R);
  Exec('taskkill', '/f /im GeckotouchCMS.exe', '', SW_HIDE, ewWaitUntilTerminated, R);
  Exec('taskkill', '/f /im Geckotouch CMS.exe', '', SW_HIDE, ewWaitUntilTerminated, R);
  Exec('taskkill', '/f /im ExpertDS.exe', '', SW_HIDE, ewWaitUntilTerminated, R);
  Exec('taskkill', '/f /im ExpertDSDesktop.exe', '', SW_HIDE, ewWaitUntilTerminated, R);
  // Закрываем только окно старого браузерного клиента Geckotouch, не затрагивая обычные окна Edge/Chrome.
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq ''msedge.exe'' -or $_.Name -eq ''chrome.exe'') -and $_.CommandLine -like ''*Geckotouch*window*'' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.Name -eq ''powershell.exe'' -and $_.CommandLine -like ''*tray.ps1*'' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"',
    '', SW_HIDE, ewWaitUntilTerminated, R);
  // прежняя версия ExpertDS: сначала переносим данные, затем тихо удаляем программу
  if HasLegacy then
  begin
    MigrateData();
    Exec(RemoveQuotes(LegacyCmd), '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART', '', SW_HIDE, ewWaitUntilTerminated, R);
  end;
  Result := '';
end;

// ---------- при удалении: спросить про данные ----------

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
  begin
    if MsgBox('Удалить также данные Geckotouch CMS: загруженные файлы, плейлисты, таблицы, пользователей и привязку панелей?' + #13#10 + #13#10 +
      'Если вы планируете установить программу снова, лучше сохранить данные.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      DelTree(ExpandConstant('{commonappdata}\Geckotouch'), True, True, True);
  end;
end;
