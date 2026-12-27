; Built by installer/build.ts, which passes Version, Stage (the prepared program folder) and Out.
#define Name "Splyka"

[Setup]
AppId={{6E0B6C1E-6B5A-4B0E-9C53-5A3C0F7D21B7}
AppName={#Name}
AppVersion={#Version}
AppPublisher={#Name}
AppPublisherURL=https://kittqatest-cloud.github.io/splyka/
VersionInfoVersion={#Version}
DefaultDirName={autopf}\{#Name}
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
Compression=lzma2/max
SolidCompression=yes
LZMAUseSeparateProcess=yes
WizardStyle=modern
SetupIconFile=..\brand\splyka.ico
UninstallDisplayIcon={app}\splyka.ico
UninstallDisplayName={#Name}
OutputDir={#Out}
OutputBaseFilename=SplykaSetup-{#Version}

[Languages]
Name: "uk"; MessagesFile: "compiler:Languages\Ukrainian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"

[CustomMessages]
uk.RemoveData=Видалити також проєкти, медіатеку та налаштування Splyka?%n%nГотові ролики в папці «Відео» залишаться в будь-якому разі.
en.RemoveData=Delete your Splyka projects, media library and settings as well?%n%nFinished videos in the Videos folder stay in any case.
ru.RemoveData=Удалить также проекты, медиатеку и настройки Splyka?%n%nГотовые ролики в папке «Видео» останутся в любом случае.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[InstallDelete]
; An update must not leave files of the previous version.
Type: filesandordirs; Name: "{app}\app"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#Name}"; Filename: "{app}\node.exe"; Parameters: "--use-system-ca app\server\launch.ts"; WorkingDir: "{app}"; IconFilename: "{app}\splyka.ico"; Flags: runminimized
Name: "{autodesktop}\{#Name}"; Filename: "{app}\node.exe"; Parameters: "--use-system-ca app\server\launch.ts"; WorkingDir: "{app}"; IconFilename: "{app}\splyka.ico"; Flags: runminimized; Tasks: desktopicon

[Run]
Filename: "{app}\node.exe"; Parameters: "--use-system-ca app\server\launch.ts"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,{#Name}}"; Flags: nowait postinstall skipifsilent runminimized

[UninstallRun]
Filename: "{app}\node.exe"; Parameters: "app\server\launch.ts --quit"; WorkingDir: "{app}"; RunOnceId: "Quit"; Flags: runhidden

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  if FileExists(ExpandConstant('{app}\app\server\launch.ts')) then
    Exec(ExpandConstant('{app}\node.exe'), 'app\server\launch.ts --quit', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code);
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var
  Store: String;
begin
  if Step <> usPostUninstall then Exit;
  Store := ExpandConstant('{localappdata}\Splyka');
  if not DirExists(Store) then Exit;
  { Downloaded models can always be downloaded again. Projects cannot. }
  DelTree(Store + '\window', True, True, True);
  DelTree(Store + '\tools', True, True, True);
  if SuppressibleMsgBox(CustomMessage('RemoveData'), mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
    DelTree(Store, True, True, True);
end;
