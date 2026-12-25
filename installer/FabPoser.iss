; FabPoser Windows per-user installer (Inno Setup 6.7+).
; Build with scripts/build-installer.mjs; it stages the self-contained .NET 10
; publish, built web assets (without model weights), and official WebView2
; Evergreen bootstrapper in a version/variant-isolated staging directory.
#ifndef MyAppVersion
  #define MyAppVersion "0.11.0"
#endif
#ifndef MyAppVersionNumeric
  #define MyAppVersionNumeric "0.11.0.0"
#endif
#ifndef MyWebView2InstallerName
  #define MyWebView2InstallerName "MicrosoftEdgeWebview2Setup.exe"
#endif
#ifndef MyWebView2Mode
  #define MyWebView2Mode "online"
#endif
#ifndef MyAppArtifactSuffix
  #define MyAppArtifactSuffix ""
#endif
#define MyAppName "FabPoser"
#define MyAppPublisher "FabPoser"
#define MyAppURL "https://github.com/shambrain/FabPoser"
#define MyAppExeName "FabPoser.Desktop.exe"
#ifndef StageDir
  #define StageDir "..\tests\e2e-output\installer\stage"
#endif
#ifndef MyOutputDir
  #define MyOutputDir "..\dist\installer"
#endif
#ifndef MySetupIconFile
  #define MySetupIconFile "..\desktop\FabPoser.Desktop\Assets\fposer-icon.ico"
#endif
#ifndef MyLicenseFile
  #define MyLicenseFile "..\THIRD-PARTY-NOTICES.md"
#endif
#define WebView2ClientGuid "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

[Setup]
AppId={{B6F5A7B4-9D2E-4A17-8F6D-4C8B5B5E6A71}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases
VersionInfoVersion={#MyAppVersionNumeric}
VersionInfoProductVersion={#MyAppVersionNumeric}
VersionInfoTextVersion={#MyAppVersion}
VersionInfoProductTextVersion={#MyAppVersion}
VersionInfoCompany={#MyAppPublisher}
VersionInfoProductName={#MyAppName}
VersionInfoDescription={#MyAppName} {#MyAppVersion} Windows installer
DefaultDirName={localappdata}\Programs\FabPoser
DefaultGroupName=FabPoser
DisableProgramGroupPage=yes
AllowNoIcons=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#MyOutputDir}
OutputBaseFilename=FabPoser-Setup-{#MyAppVersion}{#MyAppArtifactSuffix}-x64
; FABPOSER_SIGNTOOL_DIRECTIVE
SetupIconFile={#MySetupIconFile}
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName} {#MyAppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
MinVersion=10.0
UsePreviousAppDir=yes
UsePreviousGroup=yes
UsePreviousTasks=yes
CloseApplications=yes
RestartApplications=no
ChangesAssociations=yes
SetupLogging=yes
LicenseFile={#MyLicenseFile}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "startmenuicon"; Description: "Create a &Start Menu shortcut"; GroupDescription: "Additional icons:"
Name: "desktopicon"; Description: "Create a &Desktop shortcut"; GroupDescription: "Additional icons:"; Flags: unchecked

[Files]
; dontcopy + ExtractTemporaryFile in PrepareToInstall so the WebView2 prerequisite
; check can run before the normal [Files] extraction phase. Listed FIRST with
; noencryption so Inno's solid archive does not need to decompress the entire app
; payload before extracting the bootstrapper/standalone installer.
Source: "{#StageDir}\webview2\{#MyWebView2InstallerName}"; DestDir: "{tmp}"; Flags: dontcopy noencryption
Source: "{#StageDir}\app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\licenses\*"; DestDir: "{app}\licenses"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\docs\*"; DestDir: "{app}\docs"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\worker\seethrough\*"; DestDir: "{app}\worker\seethrough"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\FabPoser\FabPoser"; Filename: "{app}\{#MyAppExeName}"; Parameters: "--packaged"; WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"; Tasks: startmenuicon
Name: "{autoprograms}\FabPoser\Uninstall FabPoser"; Filename: "{uninstallexe}"; Tasks: startmenuicon
Name: "{autodesktop}\FabPoser"; Filename: "{app}\{#MyAppExeName}"; Parameters: "--packaged"; WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Registry]
; Per-user file associations (installer runs without administrator privileges).
Root: HKCU; Subkey: "Software\Classes\.fposer"; ValueType: string; ValueName: ""; ValueData: "FabPoser.Project"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\.fabposer"; ValueType: string; ValueName: ""; ValueData: "FabPoser.Project"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\FabPoser.Project"; ValueType: string; ValueName: ""; ValueData: "FabPoser Project"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\FabPoser.Project\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\Assets\project-file.ico"
Root: HKCU; Subkey: "Software\Classes\FabPoser.Project\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExeName}"" --packaged --project-file=""%1"""
Root: HKCU; Subkey: "Software\FabPoser\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "FabPoser"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\FabPoser\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "Move the camera. Keep the artwork."
Root: HKCU; Subkey: "Software\FabPoser\Capabilities\FileAssociations"; ValueType: string; ValueName: ".fposer"; ValueData: "FabPoser.Project"
Root: HKCU; Subkey: "Software\FabPoser\Capabilities\FileAssociations"; ValueType: string; ValueName: ".fabposer"; ValueData: "FabPoser.Project"
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "FabPoser"; ValueData: "Software\FabPoser\Capabilities"; Flags: uninsdeletevalue

[Run]
Filename: "{app}\{#MyAppExeName}"; Parameters: "--packaged"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent

[Code]
function IsWebView2RuntimeInstalled(): Boolean;
var
  Pv: String;
begin
  Result := False;
  if RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{#WebView2ClientGuid}', 'pv', Pv) and (Pv <> '') and (Pv <> '0.0.0.0') then
    Result := True;
  if not Result and RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{#WebView2ClientGuid}', 'pv', Pv) and (Pv <> '') and (Pv <> '0.0.0.0') then
    Result := True;
  if not Result and RegQueryStringValue(HKLM32, 'Software\Microsoft\EdgeUpdate\Clients\{#WebView2ClientGuid}', 'pv', Pv) and (Pv <> '') and (Pv <> '0.0.0.0') then
    Result := True;
  if not Result and RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{#WebView2ClientGuid}', 'pv', Pv) and (Pv <> '') and (Pv <> '0.0.0.0') then
    Result := True;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  Bootstrapper: String;
begin
  Result := '';
  if IsWebView2RuntimeInstalled() then exit;
  ExtractTemporaryFile('{#MyWebView2InstallerName}');
  Bootstrapper := ExpandConstant('{tmp}\{#MyWebView2InstallerName}');
  if not FileExists(Bootstrapper) then
  begin
    Result := 'Microsoft Edge WebView2 Runtime is required. Install it from https://developer.microsoft.com/microsoft-edge/webview2/ and run setup again.';
    exit;
  end;
  Log('WebView2 Runtime not detected; running the bundled Microsoft WebView2 installer (mode {#MyWebView2Mode}).');
  if not Exec(Bootstrapper, '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) or (ResultCode <> 0) then
  begin
    Result := 'Microsoft Edge WebView2 Runtime installation failed (exit code ' + IntToStr(ResultCode) + '). Install it from https://developer.microsoft.com/microsoft-edge/webview2/ and run setup again.';
    exit;
  end;
  if not IsWebView2RuntimeInstalled() then
    Result := 'Microsoft Edge WebView2 Runtime is still not detected after bootstrapper execution. Install it manually and run setup again.';
end;
