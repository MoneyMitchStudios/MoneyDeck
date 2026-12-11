export interface LocalPcRequirement {
  component: string;
  requirement: string;
  purpose: string;
}

export interface SetupDocSection {
  id: 'pc' | 'iis' | 'site' | 'service' | 'verify';
  code: string;
  title: string;
  subtitle: string;
  bullets: Array<{ label: string; detail: string }>;
  snippetTitle: string;
  snippet: string;
}

export const LOCAL_PC_REQUIREMENTS: LocalPcRequirement[] = [
  {
    component: 'Operating System',
    requirement: 'Windows 10 or Windows 11 (64-bit, Home or Pro)',
    purpose: 'Includes built-in Microsoft IIS optional feature and Windows Defender Firewall',
  },
  {
    component: 'App Runtime',
    requirement: 'Node.js 22 LTS + PowerShell 7 (pwsh.exe)',
    purpose: 'Runs MoneyDeck Express server on 127.0.0.1:3000 and executes local cmdlets',
  },
  {
    component: 'Web Server & Proxy',
    requirement: 'Microsoft IIS + URL Rewrite 2.1 + ARR 3.0',
    purpose: 'Terminates trusted local HTTPS on 127.0.0.1:443 and proxies to Node.js',
  },
  {
    component: 'Service Manager',
    requirement: 'NSSM (Non-Sucking Service Manager)',
    purpose: 'Runs MoneyDeck Node.js headless at boot with auto-restart and log rotation',
  },
  {
    component: 'Local Footprint',
    requirement: 'Any dual-core CPU · ~85 MB RAM · ~500 MB SSD',
    purpose: 'Runs all live telemetry, Wi-Fi Radar, and multi-provider AI routing with zero extra software beyond yesterday’s install',
  },
  {
    component: 'Optional Integrations',
    requirement: 'Android Platform-Tools (ADB), Ollama/LM Studio, Docker, WSL2/Hyper-V',
    purpose: 'Strictly optional — ADB installs directly without winget; only install what you actively use',
  },
];

export function buildIisWebConfig(upstreamPort = 3000): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <!-- Pass upstream API errors through cleanly without IIS overriding JSON payloads -->
    <httpErrors existingResponse="PassThrough" />

    <!-- Disable dynamic gzip buffering so SSE live terminal streams (/api/shell/stream) flush immediately -->
    <urlCompression doStaticCompression="true" doDynamicCompression="false" />

    <!-- Local HTTPS security headers -->
    <httpProtocol>
      <customHeaders>
        <remove name="X-Powered-By" />
        <add name="X-Content-Type-Options" value="nosniff" />
        <add name="X-Frame-Options" value="SAMEORIGIN" />
        <add name="Referrer-Policy" value="strict-origin-when-cross-origin" />
        <add name="Strict-Transport-Security" value="max-age=31536000" />
      </customHeaders>
    </httpProtocol>

    <security>
      <requestFiltering removeServerHeader="true">
        <requestLimits maxAllowedContentLength="10485760" />
      </requestFiltering>
    </security>

    <rewrite>
      <rules>
        <!-- 1. Redirect plain local HTTP to local HTTPS -->
        <rule name="MoneyDeck-Force-HTTPS" stopProcessing="true">
          <match url="(.*)" />
          <conditions>
            <add input="{HTTPS}" pattern="^OFF$" />
          </conditions>
          <action type="Redirect" url="https://{HTTP_HOST}/{R:1}" redirectType="Permanent" />
        </rule>

        <!-- 2. Reverse proxy strictly to local MoneyDeck Node.js backend -->
        <rule name="MoneyDeck-Local-Proxy" stopProcessing="true">
          <match url="(.*)" />
          <serverVariables>
            <set name="HTTP_X_FORWARDED_PROTO" value="https" />
            <set name="HTTP_X_FORWARDED_HOST" value="{HTTP_HOST}" />
          </serverVariables>
          <action type="Rewrite" url="http://127.0.0.1:${upstreamPort}/{R:1}" />
        </rule>
      </rules>
    </rewrite>
  </system.webServer>
</configuration>
`;
}

export function buildLocalIisSetupScript(
  siteDir = 'C:\\inetpub\\moneydeck',
  siteHost = 'moneydeck.local'
): string {
  return `# MoneyDeck — Automated Local-Only Microsoft IIS + Trusted HTTPS Setup
# Run in an Elevated PowerShell 7 (pwsh) prompt as Administrator on YOUR Windows PC.
# Prerequisite: Install URL Rewrite 2.1 and ARR 3.0 first if not already installed.

$ErrorActionPreference = "Stop"
$SiteName = "MoneyDeck"
$PoolName = "MoneyDeckPool"
$SiteDir  = "${siteDir}"
$SiteHost = "${siteHost}"

# 1. Enable Windows IIS features + WebSocket protocol
Enable-WindowsOptionalFeature -Online -FeatureName @(
  "IIS-WebServerRole","IIS-WebServer","IIS-CommonHttpFeatures",
  "IIS-StaticContent","IIS-DefaultDocument","IIS-HttpErrors",
  "IIS-HealthAndDiagnostics","IIS-HttpLogging","IIS-Security",
  "IIS-RequestFiltering","IIS-WebSockets","IIS-ManagementConsole"
) -All -NoRestart | Out-Null

# 2. Configure ARR reverse proxy (2-minute timeout + unbuffered SSE streaming) + allowed server variables
$appcmd = "$env:SystemRoot\\System32\\inetsrv\\appcmd.exe"
$proxyTest = & $appcmd list config -section:system.webServer/proxy 2>&1
if ($LASTEXITCODE -ne 0) {
  throw "IIS ARR 3.0 module not detected. Install URL Rewrite 2.1 and ARR 3.0 from iis.net, then re-run this script."
}
& $appcmd set config -section:system.webServer/proxy /enabled:"True" /timeOut:"00:02:00" /responseBuffer:"0" /commit:apphost | Out-Null
$existingVars = (& $appcmd list config -section:system.webServer/rewrite/allowedServerVariables 2>$null) -join "\`n"
foreach ($varName in @("HTTP_X_FORWARDED_PROTO", "HTTP_X_FORWARDED_HOST")) {
  if ($existingVars -notmatch [regex]::Escape($varName)) {
    & $appcmd set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='$varName']" /commit:apphost | Out-Null
  }
}

# 3. Create or reuse a valid local-only HTTPS certificate (idempotent) and trust it in THIS PC's Root store
$cert = Get-ChildItem "Cert:\\LocalMachine\\My" |
  Where-Object { $_.FriendlyName -eq "MoneyDeck Local HTTPS" -and $_.NotAfter -gt (Get-Date).AddDays(30) } |
  Sort-Object NotAfter -Descending |
  Select-Object -First 1

if (-not $cert) {
  $cert = New-SelfSignedCertificate \`
    -DnsName $SiteHost, "localhost", "127.0.0.1" \`
    -FriendlyName "MoneyDeck Local HTTPS" \`
    -CertStoreLocation "Cert:\\LocalMachine\\My" \`
    -KeyUsage DigitalSignature, KeyEncipherment \`
    -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.1") \`
    -NotAfter (Get-Date).AddYears(5)

  $cerPath = Join-Path $env:TEMP "moneydeck-local.cer"
  Export-Certificate -Cert $cert -FilePath $cerPath -Force | Out-Null
  Import-Certificate -FilePath $cerPath -CertStoreLocation "Cert:\\LocalMachine\\Root" | Out-Null
  Remove-Item $cerPath -Force
} else {
  Write-Host "Reusing existing valid MoneyDeck Local HTTPS certificate ($($cert.Thumbprint))." -ForegroundColor Cyan
}

# 4. Map 127.0.0.1 -> moneydeck.local in Windows hosts file (idempotent)
$hostsFile = "$env:SystemRoot\\System32\\drivers\\etc\\hosts"
try {
  $hostsText = Get-Content $hostsFile -Raw
  if ($hostsText -notmatch [regex]::Escape($SiteHost)) {
    Set-ItemProperty -Path $hostsFile -Name IsReadOnly -Value $false -ErrorAction SilentlyContinue
    Add-Content -Path $hostsFile -Value "\`r\`n127.0.0.1\`t$SiteHost" -ErrorAction Stop
  }
} catch {
  Write-Warning "Could not auto-edit $hostsFile (likely Read-Only or locked by antivirus)."
  Write-Warning "Open Notepad as Administrator and manually add:  127.0.0.1  $SiteHost"
}

# 5. Create site folder, No Managed Code App Pool, and loopback-ONLY (127.0.0.1) IIS bindings
New-Item -ItemType Directory -Force -Path $SiteDir | Out-Null
if ($PSVersionTable.PSEdition -eq "Core") {
  Import-Module WebAdministration -UseWindowsPowerShell
} else {
  Import-Module WebAdministration
}

if (-not (Test-Path "IIS:\\AppPools\\$PoolName")) {
  New-WebAppPool -Name $PoolName | Out-Null
}
Set-ItemProperty "IIS:\\AppPools\\$PoolName" -Name managedRuntimeVersion -Value ""

if (Test-Path "IIS:\\Sites\\$SiteName") {
  Remove-Website -Name $SiteName
}

# Bound strictly to IP 127.0.0.1 so NO other device on your Wi-Fi or network can connect
New-Website -Name $SiteName \`
  -PhysicalPath $SiteDir \`
  -ApplicationPool $PoolName \`
  -IPAddress "127.0.0.1" \`
  -Port 443 \`
  -HostHeader $SiteHost \`
  -Ssl | Out-Null

New-WebBinding -Name $SiteName -Protocol http -IPAddress "127.0.0.1" -Port 80 -HostHeader $SiteHost | Out-Null

$httpsBinding = Get-WebBinding -Name $SiteName -Protocol https -HostHeader $SiteHost
$httpsBinding.AddSslCertificate($cert.Thumbprint, "my")

# Ensure Anonymous Auth is enabled so IIS does not intercept MoneyDeck Bearer tokens
Set-WebConfigurationProperty -Filter "/system.webServer/security/authentication/anonymousAuthentication" \`
  -Name enabled -Value True -PSPath "IIS:\\Sites\\$SiteName"

Write-Host ""
Write-Host "IIS site '$SiteName' ready on https://$SiteHost (127.0.0.1 only)." -ForegroundColor Green
Write-Host "Next: Copy web.config into $SiteDir and start the MoneyDeck Node service."
`;
}

export function buildNssmNodeServiceScript(
  installDir = 'C:\\MoneyDeck',
  workspaceRoot = 'X:\\MD-Workspace'
): string {
  return `# MoneyDeck — Local Node.js Windows Service Installer (NSSM)
# Run in an Elevated PowerShell 7 (pwsh) prompt as Administrator.
# Prerequisite: Run 'npm install' and 'npm run build' inside ${installDir} first.

$ErrorActionPreference = "Stop"
$InstallDir   = "${installDir}"
$WorkspaceDir = "${workspaceRoot}"
$ServiceName  = "MoneyDeck"
$LogDir       = Join-Path $InstallDir "logs"
$NodeCmd      = Get-Command node.exe -ErrorAction SilentlyContinue
$NodeExe      = if ($NodeCmd) { $NodeCmd.Source } elseif (Test-Path "C:\\Program Files\\nodejs\\node.exe") { "C:\\Program Files\\nodejs\\node.exe" } else { throw "node.exe not found. Install Node.js 22 LTS from https://nodejs.org/ first." }
$TsxCli       = Join-Path $InstallDir "node_modules\\tsx\\dist\\cli.mjs"
$ServerEntry  = Join-Path $InstallDir "server.ts"

if (-not (Test-Path $TsxCli)) {
  throw "Missing tsx runtime at $TsxCli. Run 'npm install' and 'npm run build' in $InstallDir first."
}

$DistIndex = Join-Path $InstallDir "dist\\index.html"
if (-not (Test-Path $DistIndex)) {
  Write-Host "dist\\index.html not found — building production bundle now..." -ForegroundColor Yellow
  Push-Location $InstallDir
  try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed with exit code $LASTEXITCODE." }
  } finally {
    Pop-Location
  }
}

# Migrate legacy CommandDeck state file if present and MoneyDeck state does not yet exist
$LegacyState = Join-Path $InstallDir ".commanddeck-state.json"
$CurrentState = Join-Path $InstallDir ".moneydeck-state.json"
if ((Test-Path $LegacyState) -and -not (Test-Path $CurrentState)) {
  Copy-Item $LegacyState $CurrentState -Force
  Write-Host "Migrated legacy .commanddeck-state.json -> .moneydeck-state.json" -ForegroundColor Cyan
}

# Stop legacy CommandDeck service if migrating from an older install
if (Get-Service -Name "CommandDeck" -ErrorAction SilentlyContinue) {
  Write-Warning "Detected legacy 'CommandDeck' Windows service — stopping it so MoneyDeck can bind 127.0.0.1:3000 cleanly."
  Stop-Service -Name "CommandDeck" -Force -ErrorAction SilentlyContinue
}

New-Item -ItemType Directory -Force -Path $LogDir, $WorkspaceDir | Out-Null

# 1. Lock down .env NTFS permissions (universal SIDs: SYSTEM = S-1-5-18, Administrators = S-1-5-32-544)
$EnvFile = Join-Path $InstallDir ".env"
if (Test-Path $EnvFile) {
  icacls $EnvFile /inheritance:r /grant:r "*S-1-5-18:(F)" "*S-1-5-32-544:(F)" | Out-Null
}

# 2. Ensure nssm.exe is available (direct download avoids winget admin/user-scope errors)
$NssmExe = (Get-Command nssm -ErrorAction SilentlyContinue).Source
if (-not $NssmExe) {
  $NssmDir = Join-Path $InstallDir "tools\\nssm"
  $NssmExe = Join-Path $NssmDir "nssm.exe"
  if (-not (Test-Path $NssmExe)) {
    New-Item -ItemType Directory -Force -Path $NssmDir | Out-Null
    $ZipPath = Join-Path $env:TEMP "nssm-2.24.zip"
    Invoke-WebRequest -Uri "https://nssm.cc/release/nssm-2.24.zip" -OutFile $ZipPath -UseBasicParsing
    Expand-Archive -Path $ZipPath -DestinationPath (Join-Path $env:TEMP "nssm-extract") -Force
    Copy-Item (Join-Path $env:TEMP "nssm-extract\\nssm-2.24\\win64\\nssm.exe") $NssmExe -Force
    Remove-Item $ZipPath, (Join-Path $env:TEMP "nssm-extract") -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# 3. Register MoneyDeck Node.js backend strictly on loopback 127.0.0.1:3000
if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
  Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
  & $NssmExe remove $ServiceName confirm | Out-Null
}

& $NssmExe install $ServiceName $NodeExe "\`"$TsxCli\`" \`"$ServerEntry\`""
& $NssmExe set $ServiceName AppDirectory $InstallDir
& $NssmExe set $ServiceName DisplayName "MoneyDeck Local Command Deck (Node.js)"
& $NssmExe set $ServiceName Description "Local-only PowerShell & Multi-Provider AI backend on 127.0.0.1:3000 behind IIS"
& $NssmExe set $ServiceName Start SERVICE_AUTO_START
& $NssmExe set $ServiceName AppEnvironmentExtra \`
  "NODE_ENV=production" \`
  "HOST=127.0.0.1" \`
  "PORT=3000" \`
  "ALLOW_LOCAL_POWERSHELL=true" \`
  "WORKSPACE_ROOT=$WorkspaceDir"
& $NssmExe set $ServiceName AppStdout (Join-Path $LogDir "stdout.log")
& $NssmExe set $ServiceName AppStderr (Join-Path $LogDir "stderr.log")
& $NssmExe set $ServiceName AppRotateFiles 1
& $NssmExe set $ServiceName AppRotateBytes 10485760
& $NssmExe set $ServiceName AppThrottle 1500
& $NssmExe set $ServiceName AppStopMethodSkip 0
& $NssmExe set $ServiceName AppExit Default Restart
& $NssmExe set $ServiceName AppRestartDelay 3000

# Optional: For full WSL2, VirtualBox, and scrcpy visibility (which are per-user in Windows),
# you can configure NSSM to log on as your Windows user account instead of LocalSystem (Session 0):
#   & $NssmExe set $ServiceName ObjectName ".\\$env:USERNAME" "YOUR_WINDOWS_PASSWORD"

Start-Service -Name $ServiceName
Get-Service -Name $ServiceName
`;
}

export function buildUpgradeMoneyDeckScript(
  installDir = 'C:\\MoneyDeck',
  serviceName = 'MoneyDeck'
): string {
  return `# MoneyDeck — In-Place Upgrade & Service Restart Script
# Run in an Elevated PowerShell 7 (pwsh) prompt as Administrator after copying updated files into ${installDir}.
# Zero extra Windows software is required compared to a previous MoneyDeck / CommandDeck install.

$ErrorActionPreference = "Stop"
$InstallDir  = "${installDir}"
$ServiceName = "${serviceName}"

if (-not (Test-Path (Join-Path $InstallDir "package.json"))) {
  throw "package.json not found in $InstallDir. Extract the updated MoneyDeck files into $InstallDir first."
}

# 1. Stop running MoneyDeck (and legacy CommandDeck if upgrading from an older name)
foreach ($svc in @($ServiceName, "CommandDeck")) {
  if (Get-Service -Name $svc -ErrorAction SilentlyContinue) {
    Write-Host "Stopping Windows Service '$svc'..." -ForegroundColor Cyan
    Stop-Service -Name $svc -Force -ErrorAction SilentlyContinue
  }
}

# 2. Preserve vault & state (auto-migrate legacy .commanddeck-state.json if needed)
$LegacyState = Join-Path $InstallDir ".commanddeck-state.json"
$CurrentState = Join-Path $InstallDir ".moneydeck-state.json"
if ((Test-Path $LegacyState) -and -not (Test-Path $CurrentState)) {
  Copy-Item $LegacyState $CurrentState -Force
  Write-Host "Migrated .commanddeck-state.json -> .moneydeck-state.json" -ForegroundColor Green
}

# 3. Refresh IIS web.config for unbuffered SSE terminal streaming if site exists
$IisWebConfigSrc = Join-Path $InstallDir "iis-setup\\web.config"
$IisWebConfigDst = "C:\\inetpub\\moneydeck\\web.config"
if ((Test-Path $IisWebConfigSrc) -and (Test-Path (Split-Path $IisWebConfigDst -Parent))) {
  Copy-Item $IisWebConfigSrc $IisWebConfigDst -Force
  Write-Host "Updated $IisWebConfigDst (SSE unbuffered streaming enabled)." -ForegroundColor Cyan
}

# 4. Install any updated npm dependencies and rebuild production dist/
Push-Location $InstallDir
try {
  Write-Host "Running npm install..." -ForegroundColor Cyan
  & npm.cmd install
  if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE." }

  Write-Host "Running npm run build..." -ForegroundColor Cyan
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw "npm run build failed with exit code $LASTEXITCODE." }
} finally {
  Pop-Location
}

# 5. Restart MoneyDeck Windows Service and verify /api/health
if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
  Start-Service -Name $ServiceName
  Start-Sleep -Seconds 2
  Get-Service -Name $ServiceName
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/health" -TimeoutSec 10
    Write-Host "Upgrade verified: $($health.app) [$($health.status)] on 127.0.0.1:3000" -ForegroundColor Green
  } catch {
    Write-Warning "Service started, but http://127.0.0.1:3000/api/health did not reply yet. Check $InstallDir\\logs\\stderr.log."
  }
} else {
  Write-Host "Build complete. Run iis-setup\\install-node-service.ps1 to register the '$ServiceName' service, or start-moneydeck.ps1 to run manually." -ForegroundColor Yellow
}
`;
}

export const LOCAL_IIS_SETUP_SECTIONS: SetupDocSection[] = [
  {
    id: 'pc',
    code: '01',
    title: 'Your Windows PC, Node.js & Project Build',
    subtitle: 'Install Node.js 22 LTS + PowerShell 7, build MoneyDeck in C:\\MoneyDeck, and lock .env',
    bullets: [
      {
        label: 'Required Software Only',
        detail: 'Install Node.js 22 LTS (nodejs.org MSI or winget) and PowerShell 7 (GitHub MSI or winget). Works even on Windows PCs without WinGet.',
      },
      {
        label: 'Production Build for IIS',
        detail: 'Run npm install and npm run build in C:\\MoneyDeck so Express serves the optimized static dist/ bundle behind IIS.',
      },
      {
        label: 'Loopback-Only .env & X:\\MD-Workspace',
        detail: 'Set HOST=127.0.0.1, PORT=3000, ALLOW_LOCAL_POWERSHELL=true, WORKSPACE_ROOT=X:\\MD-Workspace, GEMINI_API_KEY, and LOCAL_ACCESS_PASSCODE.',
      },
      {
        label: 'NTFS Secret Protection (Locale-Safe)',
        detail: 'Strip inherited permissions on C:\\MoneyDeck\\.env using universal Windows SIDs (*S-1-5-18, *S-1-5-32-544) so it works on Polish and English Windows.',
      },
    ],
    snippetTitle: 'Step 1: Install Prerequisites, Create X:\\MD-Workspace, Build App & Lock .env (Admin PowerShell)',
    snippet: `# 1. Install Node.js 22 LTS and PowerShell 7 (auto-detects winget or prints direct MSI links)
if (Get-Command winget -ErrorAction SilentlyContinue) {
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  winget install --id Microsoft.PowerShell -e --accept-source-agreements --accept-package-agreements
} else {
  Write-Host "WinGet not available — install directly from:" -ForegroundColor Yellow
  Write-Host "  Node.js 22 LTS: https://nodejs.org/" -ForegroundColor Cyan
  Write-Host "  PowerShell 7:   https://github.com/PowerShell/PowerShell/releases/latest" -ForegroundColor Cyan
}

# 2. Create your dedicated MoneyDeck workspace folder on X:
New-Item -ItemType Directory -Force -Path "X:\\MD-Workspace" | Out-Null

# 3. Build MoneyDeck inside C:\\MoneyDeck
cd C:\\MoneyDeck
npm install
npm run build

# 4. Create C:\\MoneyDeck\\.env (edit GEMINI_API_KEY and LOCAL_ACCESS_PASSCODE)
@"
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
ALLOW_LOCAL_POWERSHELL=true
WORKSPACE_ROOT=X:\\MD-Workspace
GEMINI_API_KEY=your_gemini_api_key_here
LOCAL_ACCESS_PASSCODE=choose_a_strong_local_passphrase
"@ | Set-Content -Path "C:\\MoneyDeck\\.env" -Encoding UTF8

# 5. Lock .env permissions to SYSTEM (S-1-5-18) and Administrators (S-1-5-32-544) — works on all Windows locales
icacls "C:\\MoneyDeck\\.env" /inheritance:r /grant:r "*S-1-5-18:(F)" "*S-1-5-32-544:(F)"`,
  },
  {
    id: 'iis',
    code: '02',
    title: 'Enable Microsoft IIS, URL Rewrite 2.1 & ARR 3.0',
    subtitle: 'Turn on Windows IIS and install the two official reverse-proxy extensions',
    bullets: [
      {
        label: 'Enable Built-In Windows IIS',
        detail: 'Run Enable-WindowsOptionalFeature to install IIS Web Server, Management Console, Request Filtering, and WebSocket Protocol.',
      },
      {
        label: 'Install URL Rewrite 2.1',
        detail: 'Download and install Microsoft URL Rewrite 2.1 from iis.net so IIS can redirect HTTP to HTTPS and rewrite requests to 127.0.0.1:3000.',
      },
      {
        label: 'Install ARR 3.0',
        detail: 'Download and install Application Request Routing (ARR) 3.0 from iis.net so IIS can act as a reverse proxy.',
      },
      {
        label: 'Enable Proxy & Forwarded Headers',
        detail: 'Turn on ARR server proxy with a 120s timeout and whitelist HTTP_X_FORWARDED_PROTO & HTTP_X_FORWARDED_HOST via appcmd.exe.',
      },
    ],
    snippetTitle: 'Step 2: Enable IIS Features & Configure ARR Proxy (Admin PowerShell)',
    snippet: `# 1. Enable Windows IIS + WebSockets + IIS Manager
Enable-WindowsOptionalFeature -Online -FeatureName @(
  "IIS-WebServerRole","IIS-WebServer","IIS-CommonHttpFeatures",
  "IIS-StaticContent","IIS-DefaultDocument","IIS-HttpErrors",
  "IIS-HealthAndDiagnostics","IIS-HttpLogging","IIS-Security",
  "IIS-RequestFiltering","IIS-WebSockets","IIS-ManagementConsole"
) -All

# 2. Download & install both official Microsoft IIS modules before continuing:
#    - URL Rewrite 2.1: https://www.iis.net/downloads/microsoft/url-rewrite
#    - ARR 3.0:         https://www.iis.net/downloads/microsoft/application-request-routing

# 3. Enable ARR reverse proxy (2-min timeout + unbuffered SSE streaming) and allow forwarded headers
$appcmd = "$env:SystemRoot\\System32\\inetsrv\\appcmd.exe"
& $appcmd set config -section:system.webServer/proxy /enabled:"True" /timeOut:"00:02:00" /responseBuffer:"0" /commit:apphost
& $appcmd set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='HTTP_X_FORWARDED_PROTO']" /commit:apphost
& $appcmd set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='HTTP_X_FORWARDED_HOST']" /commit:apphost`,
  },
  {
    id: 'site',
    code: '03',
    title: 'Local-Only IIS Site, Trusted HTTPS & web.config',
    subtitle: 'Bind IIS strictly to 127.0.0.1:443 for https://moneydeck.local with zero browser warnings',
    bullets: [
      {
        label: 'Strict 127.0.0.1 IIS Binding',
        detail: 'Bind the MoneyDeck IIS site to IPAddress 127.0.0.1 only—never All Unassigned (*)—so nobody on your Wi-Fi or LAN can reach it.',
      },
      {
        label: 'Trusted Local TLS Certificate',
        detail: 'Generate a 5-year certificate for moneydeck.local + localhost and import it into your PC’s LocalMachine\\Root store for clean HTTPS.',
      },
      {
        label: 'Local hosts File Mapping',
        detail: 'Map 127.0.0.1 moneydeck.local in C:\\Windows\\System32\\drivers\\etc\\hosts so you open https://moneydeck.local cleanly in any browser.',
      },
      {
        label: 'No Managed Code App Pool',
        detail: 'Create MoneyDeckPool with managedRuntimeVersion="" and place the exported web.config inside C:\\inetpub\\moneydeck.',
      },
    ],
    snippetTitle: 'Step 3: Create Trusted Local Cert, hosts Entry & Loopback IIS Site (Admin PowerShell)',
    snippet: buildLocalIisSetupScript('C:\\inetpub\\moneydeck', 'moneydeck.local'),
  },
  {
    id: 'service',
    code: '04',
    title: 'Auto-Start Node.js Backend as a Windows Service',
    subtitle: 'Use NSSM so MoneyDeck runs silently in the background whenever Windows boots',
    bullets: [
      {
        label: 'Headless Background Execution',
        detail: 'NSSM launches node.exe with MoneyDeck’s tsx server automatically at Windows startup—no open terminal window required.',
      },
      {
        label: 'Strict Loopback Environment',
        detail: 'Forces NODE_ENV=production, HOST=127.0.0.1, PORT=3000, ALLOW_LOCAL_POWERSHELL=true, and WORKSPACE_ROOT=X:\\MD-Workspace.',
      },
      {
        label: 'Automatic Crash Recovery',
        detail: 'Restarts MoneyDeck automatically after 3 seconds if the Node process ever exits unexpectedly.',
      },
      {
        label: '10 MB Rotating Logs',
        detail: 'Captures stdout.log and stderr.log under C:\\MoneyDeck\\logs with automatic 10 MB rotation so disk usage stays tiny.',
      },
    ],
    snippetTitle: 'Step 4: Register & Start Local MoneyDeck Node.js Service (Admin PowerShell)',
    snippet: buildNssmNodeServiceScript('C:\\MoneyDeck'),
  },
  {
    id: 'verify',
    code: '05',
    title: 'Local Lockdown, Verification & IIS Troubleshooting',
    subtitle: 'Confirm zero network exposure, verify https://moneydeck.local, and resolve common IIS codes',
    bullets: [
      {
        label: 'Block Inbound Port 3000',
        detail: 'Add a Windows Defender Firewall block rule on TCP 3000 (Inbound, Any profile) as defense-in-depth alongside 127.0.0.1 binding.',
      },
      {
        label: 'HTTP 502.3 Bad Gateway',
        detail: 'MoneyDeck Windows Service is stopped or still booting. Check Get-Service MoneyDeck and C:\\MoneyDeck\\logs\\stderr.log.',
      },
      {
        label: 'HTTP 500.52 URL Rewrite Error',
        detail: 'HTTP_X_FORWARDED_PROTO or HTTP_X_FORWARDED_HOST was not registered in IIS allowedServerVariables. Re-run Step 2 and iisreset.',
      },
      {
        label: 'HTTP 401 on Unlock',
        detail: 'Ensure IIS Anonymous Authentication is Enabled and Windows Authentication is Disabled so Bearer tokens pass through to Node.js.',
      },
    ],
    snippetTitle: 'Step 5: Idempotent Firewall Lockdown, Loopback Audit & Health Checks (Admin PowerShell)',
    snippet: `# 1. Defense-in-depth: explicitly block inbound port 3000 from any external host (idempotent)
if (-not (Get-NetFirewallRule -DisplayName "MoneyDeck Block External 3000" -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName "MoneyDeck Block External 3000" \`
    -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Block -Profile Any | Out-Null
}

# 2. Confirm MoneyDeck listens ONLY on 127.0.0.1:3000 (never 0.0.0.0)
netstat -ano | findstr ":3000"

# 3. Confirm MoneyDeck Windows Service is Running
Get-Service MoneyDeck

# 4. Verify direct loopback backend + IIS HTTPS reverse proxy
Invoke-RestMethod "http://127.0.0.1:3000/api/health"
Invoke-RestMethod "https://moneydeck.local/api/health"

# 5. Open MoneyDeck in your browser
Start-Process "https://moneydeck.local"`,
  },
];

export function buildLocalPcIisSetupMarkdown(): string {
  const reqTable = LOCAL_PC_REQUIREMENTS.map(
    (r) => `| **${r.component}** | ${r.requirement} | ${r.purpose} |`
  ).join('\n');

  return `# MoneyDeck — Full Local Windows PC & Microsoft IIS Setup Guide

> **Scope:** Complete step-by-step setup to run **MoneyDeck** strictly on **your own Windows PC** using **Node.js + Microsoft IIS (URL Rewrite + ARR + Trusted Local HTTPS)** with zero LAN or internet exposure.

---

## 1. Local-Only Architecture

\`\`\`text
[Your Browser on THIS PC: https://moneydeck.local]
        │  HTTPS 127.0.0.1:443 (Trusted Local TLS Certificate)
        ▼
[Microsoft IIS + URL Rewrite 2.1 + ARR 3.0]   <-- Bound ONLY to 127.0.0.1
        │  HTTP 127.0.0.1:3000 (Loopback ONLY — blocked on Firewall)
        ▼
[MoneyDeck Node.js Windows Service (NSSM)]
        ├──► PowerShell 7 (pwsh.exe -NoProfile -NonInteractive)  [Workspace: X:\\MD-Workspace]
        ├──► Local State (C:\\MoneyDeck\\.moneydeck-state.json + scrypt vault)
        └──► Outbound HTTPS :443 -> Google Gemini API (GEMINI_API_KEY in .env)
\`\`\`

**Why this setup is secure:** Both Microsoft IIS and the MoneyDeck Node.js server bind **exclusively to \`127.0.0.1\`**. No other computer on your Wi-Fi, home router, or the internet can see or reach MoneyDeck.

---

## 2. Your PC Requirements

> **Upgrading from a previous MoneyDeck / CommandDeck install?** You do **NOT** need to install any new Windows software or system runtimes. Node.js 22 LTS, PowerShell 7, IIS + URL Rewrite 2.1 + ARR 3.0, and NSSM are identical—just copy the updated files into \`C:\\MoneyDeck\` (keeping your existing \`.env\` and \`.moneydeck-state.json\`) and run \`iis-setup\\upgrade-moneydeck.ps1\`.

| Component | Requirement | Purpose |
| :--- | :--- | :--- |
${reqTable}

---

## 3. Step 1 — Install Prerequisites, Create \`X:\\MD-Workspace\` & Build MoneyDeck

Open **PowerShell as Administrator** and run:

\`\`\`powershell
# Install Node.js 22 LTS and PowerShell 7 (uses winget if installed, otherwise download direct MSIs)
if (Get-Command winget -ErrorAction SilentlyContinue) {
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  winget install --id Microsoft.PowerShell -e --accept-source-agreements --accept-package-agreements
} else {
  Write-Host "Install Node.js 22 LTS from https://nodejs.org/ and PowerShell 7 from https://github.com/PowerShell/PowerShell/releases/latest" -ForegroundColor Yellow
}

# Create your dedicated MoneyDeck workspace directory
New-Item -ItemType Directory -Force -Path "X:\\MD-Workspace" | Out-Null
\`\`\`

Close and reopen PowerShell as Administrator so \`node\`, \`npm\`, and \`pwsh\` are on your \`PATH\`.

### 3.1 Build the Production Bundle
Place the MoneyDeck project folder at \`C:\\MoneyDeck\`, then install dependencies and build the frontend:

\`\`\`powershell
cd C:\\MoneyDeck
npm install
npm run build
\`\`\`

### 3.2 Create & Lock Down \`C:\\MoneyDeck\\.env\`
Create \`C:\\MoneyDeck\\.env\` with your workspace path (\`X:\\MD-Workspace\`), Gemini API key, and vault passphrase:

\`\`\`env
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
ALLOW_LOCAL_POWERSHELL=true
WORKSPACE_ROOT=X:\\MD-Workspace
GEMINI_API_KEY=your_gemini_api_key_here
LOCAL_ACCESS_PASSCODE=choose_a_strong_local_passphrase
\`\`\`

Lock NTFS permissions using language-independent Windows SIDs (\`SYSTEM\` & \`Administrators\` — works on Polish, English, and all Windows locales):

\`\`\`powershell
icacls "C:\\MoneyDeck\\.env" /inheritance:r /grant:r "*S-1-5-18:(F)" "*S-1-5-32-544:(F)"
\`\`\`

---

## 4. Step 2 — Install & Configure Microsoft IIS + Reverse Proxy Modules

### 4.1 Enable Windows IIS Features (Admin PowerShell)
\`\`\`powershell
Enable-WindowsOptionalFeature -Online -FeatureName @(
  "IIS-WebServerRole",
  "IIS-WebServer",
  "IIS-CommonHttpFeatures",
  "IIS-StaticContent",
  "IIS-DefaultDocument",
  "IIS-HttpErrors",
  "IIS-HealthAndDiagnostics",
  "IIS-HttpLogging",
  "IIS-Security",
  "IIS-RequestFiltering",
  "IIS-WebSockets",
  "IIS-ManagementConsole"
) -All
\`\`\`

### 4.2 Install Official Microsoft Reverse-Proxy Extensions
Download and run both installers from Microsoft's IIS site:
1. **URL Rewrite Module 2.1:** https://www.iis.net/downloads/microsoft/url-rewrite
2. **Application Request Routing (ARR) 3.0:** https://www.iis.net/downloads/microsoft/application-request-routing

*(If IIS Manager is open, close and reopen it after installing these two modules.)*

### 4.3 Run the Automated Local IIS & Trusted HTTPS Script
Save and run the following script in an **Elevated PowerShell** prompt. It enables ARR proxy, whitelists forwarded headers, generates and trusts a local HTTPS certificate for \`moneydeck.local\`, updates your \`hosts\` file, and creates the loopback-only IIS site:

\`\`\`powershell
${buildLocalIisSetupScript('C:\\inetpub\\moneydeck', 'moneydeck.local').trim()}
\`\`\`

### 4.4 Deploy \`C:\\inetpub\\moneydeck\\web.config\`
Save this exact file to \`C:\\inetpub\\moneydeck\\web.config\`:

\`\`\`xml
${buildIisWebConfig(3000).trim()}
\`\`\`

---

## 5. Step 3 — Run MoneyDeck Automatically as a Local Windows Service (NSSM)

Instead of keeping a terminal window open, register MoneyDeck's Node.js server as a local Windows Service that starts automatically with Windows:

\`\`\`powershell
${buildNssmNodeServiceScript('C:\\MoneyDeck').trim()}
\`\`\`

*(If you prefer to test manually before creating a service, run \`start-moneydeck.ps1\` from \`C:\\MoneyDeck\`.)*

---

## 6. Step 4 — Final Firewall Lockdown & Verification

Run these commands in an elevated PowerShell prompt to confirm everything is locked to your PC and responding over HTTPS:

\`\`\`powershell
# 1. Defense-in-depth: block inbound port 3000 from any external host (idempotent)
if (-not (Get-NetFirewallRule -DisplayName "MoneyDeck Block External 3000" -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName "MoneyDeck Block External 3000" \`
    -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Block -Profile Any | Out-Null
}

# 2. Confirm Node.js is listening ONLY on 127.0.0.1:3000
netstat -ano | findstr ":3000"

# 3. Confirm Windows Service status is Running
Get-Service MoneyDeck

# 4. Test loopback backend and IIS HTTPS reverse proxy
Invoke-RestMethod "http://127.0.0.1:3000/api/health"
Invoke-RestMethod "https://moneydeck.local/api/health"

# 5. Launch MoneyDeck
Start-Process "https://moneydeck.local"
\`\`\`

Expected JSON response from both health URLs:
\`\`\`json
{ "status": "ok", "app": "MoneyDeck", "mode": "local-iis-node" }
\`\`\`

---

## 7. Daily Operations, Upgrades, Backups & Troubleshooting

### Upgrading MoneyDeck In-Place (Zero Extra Software Needed)
Keep your existing \`C:\\MoneyDeck\\.env\` and \`.moneydeck-state.json\` (legacy \`.commanddeck-state.json\` and legacy JSON backups are migrated automatically), copy the updated files into \`C:\\MoneyDeck\`, and run:
\`\`\`powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File C:\\MoneyDeck\\iis-setup\\upgrade-moneydeck.ps1
\`\`\`

Or run the manual steps:
\`\`\`powershell
Stop-Service MoneyDeck
cd C:\\MoneyDeck
npm install
npm run build
Copy-Item C:\\MoneyDeck\\iis-setup\\web.config C:\\inetpub\\moneydeck\\web.config -Force
Start-Service MoneyDeck
\`\`\`

### Backing Up Your Vault, Policies & IIS Config
Back up \`C:\\MoneyDeck\\.moneydeck-state.json\` and \`C:\\inetpub\\moneydeck\\web.config\` before making major changes:
\`\`\`powershell
$Stamp = Get-Date -Format "yyyyMMdd-HHmm"
New-Item -ItemType Directory -Force -Path "C:\\MoneyDeck\\backups" | Out-Null
Compress-Archive \`
  -Path "C:\\MoneyDeck\\.moneydeck-state.json", "C:\\inetpub\\moneydeck\\web.config" \`
  -DestinationPath "C:\\MoneyDeck\\backups\\moneydeck-$Stamp.zip"
\`\`\`

### Common IIS & Local PC Troubleshooting Table

| Symptom / Error | Cause | Fix |
| :--- | :--- | :--- |
| **HTTP 502.3 Bad Gateway** | \`MoneyDeck\` service is stopped or ARR proxy timeout was hit during a long command/Gemini call. | Run \`Start-Service MoneyDeck\`, inspect \`C:\\MoneyDeck\\logs\\stderr.log\`, and confirm ARR \`timeOut\` is \`00:02:00\`. |
| **HTTP 500.52 URL Rewrite Error** | \`HTTP_X_FORWARDED_PROTO\` or \`HTTP_X_FORWARDED_HOST\` is missing from IIS \`allowedServerVariables\`. | Re-run the two \`appcmd.exe\` \`allowedServerVariables\` lines from Step 2 and run \`iisreset\`. |
| **HTTP 401 Unauthorized after Login** | IIS Windows Authentication intercepted the \`Authorization: Bearer\` header. | In IIS Manager -> \`MoneyDeck\` -> Authentication: set **Anonymous Authentication = Enabled** and **Windows Authentication = Disabled**. |
| **Browser shows "Not Secure" on \`https://moneydeck.local\`** | Certificate was not imported into \`Cert:\\LocalMachine\\Root\` or browser needs restart. | Re-run Step 3 of \`setup-local-iis.ps1\` and restart Edge/Chrome completely. |
| **Port 80/443 conflict with Default Web Site** | IIS \`Default Web Site\` is bound to \`*:80\` or \`*:443\`. | Because MoneyDeck uses HostHeader \`moneydeck.local\` on \`127.0.0.1\`, both can coexist; if needed, stop \`Default Web Site\` in IIS Manager. |
| **PowerShell script execution blocked** | Windows \`ExecutionPolicy\` blocks running local \`.ps1\` files. | Run scripts with \`pwsh -NoProfile -ExecutionPolicy Bypass -File .\\setup-local-iis.ps1\`. |

---

## 8. Official Microsoft & Tooling Documentation
- **Microsoft IIS Documentation:** https://learn.microsoft.com/iis/
- **IIS URL Rewrite 2.1:** https://www.iis.net/downloads/microsoft/url-rewrite
- **IIS Application Request Routing (ARR) 3.0:** https://www.iis.net/downloads/microsoft/application-request-routing
- **PowerShell 7 on Windows:** https://learn.microsoft.com/powershell/
- **Node.js LTS Downloads:** https://nodejs.org/
- **NSSM Service Manager:** https://nssm.cc/usage
- **Google Gemini API Docs:** https://ai.google.dev/gemini-api/docs
`;
}
