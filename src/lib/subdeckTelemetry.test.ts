import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSubdeckVisualModel, type SubdeckTelemetryInput } from './subdeckTelemetry';

function makeBaseInput(sectionId: string): SubdeckTelemetryInput {
  return {
    sectionId,
    systemMetrics: {
      hostname: 'WORKSTATION-01',
      platform: 'win32',
      arch: 'x64',
      cpuCount: 8,
      cpuModel: 'Ryzen 7',
      loadAvg1m: 2.0,
      totalMemoryGb: 16,
      freeMemoryGb: 8,
      usedMemoryPct: 50,
      uptimeSeconds: 3600,
      processUptimeSeconds: 120,
      processRssMb: 240,
      workspaceExists: true,
      workspaceRoot: 'X:\\MD-Workspace',
      timestamp: '2026-01-01T00:00:00Z',
    },
    resourceSnap: {
      timestamp: '2026-01-01T00:00:00Z',
      hostname: 'WORKSTATION-01',
      platform: 'win32',
      arch: 'x64',
      uptimeSeconds: 3600,
      cpu: {
        model: 'Ryzen 7',
        totalPct: 42,
        loadAvg1m: 1.5,
        loadAvg5m: 1.2,
        loadAvg15m: 1.0,
        cores: [
          { core: 0, usagePct: 60, speedMhz: 3800 },
          { core: 1, usagePct: 30, speedMhz: 3800 },
          { core: 2, usagePct: 80, speedMhz: 3800 },
          { core: 3, usagePct: 20, speedMhz: 3800 },
        ],
      },
      memory: {
        totalGb: 16,
        usedGb: 8,
        freeGb: 8,
        usedPct: 50,
        processRssMb: 240,
        processHeapUsedMb: 90,
      },
      gpu: {
        available: false,
        source: 'none',
        name: 'None',
        utilizationPct: 0,
        memoryUsedMb: 0,
        memoryTotalMb: 0,
        memoryUsedPct: 0,
        temperatureC: null,
        powerWatts: null,
      },
      disks: [
        {
          mount: 'X:\\',
          label: 'Workspace',
          totalGb: 500,
          usedGb: 200,
          freeGb: 300,
          usedPct: 40,
          isWorkspaceDrive: true,
        },
      ],
      network: {
        rxBytesPerSec: 20480,
        txBytesPerSec: 10240,
        totalRxMb: 120,
        totalTxMb: 45,
        interfaces: [],
      },
      topProcesses: [
        { pid: 1001, name: 'node.exe', cpuPct: 12, memoryMb: 240 },
        { pid: 2002, name: 'pwsh.exe', cpuPct: 5, memoryMb: 120 },
      ],
    },
    executionMode: 'approval-required',
    workspaces: [
      { id: 'ws-1', name: 'Primary', rootPath: 'X:\\MD-Workspace', description: 'Main', createdAt: '2026-01-01' },
    ],
    activeWorkspaceId: 'ws-1',
    agents: [
      {
        id: 'ag-1',
        name: 'Architect',
        role: 'Code',
        connectorType: 'gemini-native',
        systemPrompt: '',
        autonomy: 'ask-before-run',
        assignedAppIds: ['app-1'],
        preferredConnectionId: 'c-1',
        preferredModel: 'gemini-2.5-flash',
        active: true,
        createdAt: '2026-01-01',
      },
    ],
    scripts: [
      {
        id: 'sc-1',
        name: 'Disk Check',
        command: 'Get-Volume',
        description: 'check',
        category: 'Storage',
        pinned: true,
        createdAt: '2026-01-01',
      },
    ],
    jobs: [
      {
        id: 'job-1',
        name: 'Health Check',
        command: 'Get-Process',
        intervalMinutes: 15,
        enabled: true,
        lastRunAt: null,
        nextRunAt: null,
        lastExitCode: null,
        lastSummary: '',
        runCount: 0,
        createdAt: '2026-01-01',
      },
    ],
    apps: [
      {
        id: 'app-1',
        name: 'PowerShell',
        category: 'System',
        executable: 'pwsh.exe',
        aliases: ['powershell'],
        accessLevel: 'scoped',
        allowedPaths: 'X:\\MD-Workspace',
        description: 'shell',
      },
    ],
    auditEntries: [
      {
        id: 'aud-1',
        timestamp: '2026-01-01T00:00:00Z',
        actor: 'Local',
        command: 'Get-Volume',
        riskTier: 'read-only',
        decision: 'executed',
        exitCode: 0,
        durationMs: 42,
        matchedAppName: 'PowerShell',
        summary: 'ok',
      },
    ],
    connections: [
      {
        id: 'c-1',
        name: 'Gemini',
        provider: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com',
        envVarName: 'GEMINI_API_KEY',
        defaultModel: 'gemini-2.5-flash',
        models: ['gemini-2.5-flash'],
        enabled: true,
        isBuiltIn: true,
        description: 'Gemini',
        createdAt: '2026-01-01',
      },
    ],
    aiUsage: {
      totalRequests: 7,
      totalLatencyMs: 3500,
      totalEstTokens: 3500,
    },
    commandHistory: [
      {
        id: 'cmd-1',
        command: 'Get-Volume',
        cwd: '',
        stdout: 'OK',
        stderr: '',
        exitCode: 0,
        durationMs: 120,
        timestamp: '2026-01-01T00:00:00Z',
        executionEngine: 'windows-powershell',
        evaluation: {
          command: 'Get-Volume',
          normalizedHead: 'get-volume',
          riskTier: 'read-only',
          decision: 'allow',
          matchedAppId: 'app-1',
          matchedAppName: 'PowerShell',
          reasons: [],
          hasShellChaining: false,
          isDestructive: false,
        },
        actor: 'Local',
      },
    ],
    radarOverview: {
      platform: 'win32',
      localIp: '192.168.1.25',
      subnetPrefix: '192.168.1.0/24',
      wifiInterface: 'Wi-Fi',
      wifiNetworks: [
        {
          ssid: 'StudioNet',
          bssid: 'aa:bb:cc:dd:ee:ff',
          signalPct: 86,
          rssiDbm: -57,
          channel: 36,
          band: '5 GHz',
          authentication: 'WPA3-Personal',
          encryption: 'CCMP',
          isConnected: true,
        },
      ],
      lanDevices: [],
      activeConnections: [
        {
          id: 'sock-1',
          protocol: 'TCP',
          localAddress: '127.0.0.1',
          localPort: 3000,
          remoteAddress: '127.0.0.1',
          remotePort: 50000,
          state: 'ESTABLISHED',
          pid: 1001,
          processName: 'node.exe',
          isLoopback: true,
        },
      ],
      scannedAt: '2026-01-01T00:00:00Z',
    },
    adbOverview: {
      adbInstalled: true,
      adbVersion: '1.0.41',
      platform: 'win32',
      devices: [
        {
          serial: 'R5CT123',
          state: 'device',
          model: 'Pixel 9',
          product: 'komodo',
          androidVersion: '15',
          sdkLevel: 35,
          batteryPct: 82,
          transport: 'usb',
          ipAddress: '',
        },
      ],
    },
    maskedHost: 'HOST-••••',
  };
}

test('buildSubdeckVisualModel assigns distinct real-data canvas modes and 32 cells per page', () => {
  const sections = [
    'workbench',
    'workspace',
    'scripts',
    'ai-studio',
    'agents',
    'ops',
    'virt',
    'win-updates',
    'win-tweaker',
    'win-registry',
    'win-gaming',
    'adb',
    'network-radar',
    'security',
    'audit',
  ];

  const seenModes = new Set<string>();
  const seenTitles = new Set<string>();

  for (const sec of sections) {
    const model = buildSubdeckVisualModel(makeBaseInput(sec));
    seenModes.add(model.canvasMode);
    seenTitles.add(model.matrixTitle);
    assert.equal(model.cells.length, 32, `Expected 32 cells for ${sec}`);
    assert.equal(model.bars.length, 4, `Expected 4 bars for ${sec}`);
    assert.ok(model.gaugePct >= 0 && model.gaugePct <= 100, `Gauge out of range for ${sec}`);
    for (const bar of model.bars) {
      assert.ok(bar.pct >= 0 && bar.pct <= 100, `Bar pct out of range for ${sec}:${bar.label}`);
    }
  }

  assert.equal(seenModes.size, sections.length, 'Every sub-page must have its own distinct canvas visualization');
  assert.equal(seenTitles.size, sections.length, 'Every sub-page must have its own distinct matrix telemetry title');
});

test('buildSubdeckVisualModel reflects real page data without fake defaults when empty', () => {
  const emptyAdb = makeBaseInput('adb');
  emptyAdb.adbOverview = {
    adbInstalled: false,
    adbVersion: '',
    platform: 'linux',
    devices: [],
  };
  const model = buildSubdeckVisualModel(emptyAdb);
  assert.equal(model.gaugePct, 0);
  assert.equal(model.gaugeLabel, 'NO ADB');
  assert.match(model.footerRight, /NO DEVICES/i);
});
