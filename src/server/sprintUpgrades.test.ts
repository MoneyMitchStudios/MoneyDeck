import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodePwshCommand,
  extractRegistryKeyPath,
  mergeDirectXGlobalSettings,
  resolveNvidiaQueryParams,
  parseWingetListOutput,
  getCuratedWindowsTweaksCatalog,
} from './windowsSuite';
import {
  parsePingReachability,
  selectBestLocalSubnet,
  parseWindowsNetshWlanOutput,
} from './networkScanner';
import { scrubOutboundTextForDlp } from './securityEngine';
import { getGeminiThinkingConfig, estimateAiCostUsd } from './aiRouter';
import { buildAgentScriptSource } from './fleetManager';
import { DEFAULT_AGENTS, DEFAULT_CONNECTIONS, DEFAULT_PIPELINES } from './defaults';
import { ACTIVE_GEMINI_MODEL_IDS, isConnectionVisibleInPickers } from '../lib/geminiModels';

test('encodePwshCommand produces UTF-16LE base64 with UTF-8 output encoding preamble', () => {
  const b64 = encodePwshCommand('Write-Output "Zażółć gęślą jaźń"');
  const decoded = Buffer.from(b64, 'base64').toString('utf16le');
  assert.match(decoded, /\$OutputEncoding = \[Console\]::OutputEncoding/);
  assert.match(decoded, /Zażółć gęślą jaźń/);
});

test('extractRegistryKeyPath strips value names while keeping registry keys', () => {
  assert.equal(
    extractRegistryKeyPath('HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection\\AllowTelemetry'),
    'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection'
  );
  assert.equal(
    extractRegistryKeyPath('HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32'),
    'HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32'
  );
  assert.equal(extractRegistryKeyPath('invalid-path'), null);
});

test('mergeDirectXGlobalSettings preserves unrelated user flags while updating targeted keys', () => {
  const merged = mergeDirectXGlobalSettings('VRROptimizeEnable=1;AutoHDREnable=1;', {
    SwapEffectUpgradeEnable: '1',
    AutoHDREnable: '0',
  });
  assert.match(merged, /VRROptimizeEnable=1/);
  assert.match(merged, /AutoHDREnable=0/);
  assert.match(merged, /SwapEffectUpgradeEnable=1/);
});

test('resolveNvidiaQueryParams detects desktop vs laptop RTX series and Win11 vs Win10 osID', () => {
  const rtx50 = resolveNvidiaQueryParams('NVIDIA GeForce RTX 5090', '26100');
  assert.equal(rtx50.osID, 135);
  assert.equal(rtx50.isNotebook, false);
  assert.equal(rtx50.psid, 131);

  const rtx40Laptop = resolveNvidiaQueryParams('NVIDIA GeForce RTX 4070 Laptop GPU', '19045');
  assert.equal(rtx40Laptop.osID, 57);
  assert.equal(rtx40Laptop.isNotebook, true);
  assert.equal(rtx40Laptop.psid, 128);
});

test('parseWingetListOutput handles Polish & English winget headers and spinner artifacts', () => {
  const rawPolish = [
    '   \\ ',
    'Nazwa                            Identyfikator                  Wersja       Dostępne     Źródło',
    '-------------------------------------------------------------------------------------------------',
    'Git                              Git.Git                        2.44.0       2.47.1       winget',
    'Visual Studio Code               Microsoft.VisualStudioCode     1.95.0                    winget',
    '1 uaktualnień dostępnych.',
  ].join('\n');

  const pkgs = parseWingetListOutput(rawPolish);
  assert.equal(pkgs.length, 2);
  assert.equal(pkgs[0].id, 'Git.Git');
  assert.equal(pkgs[0].hasUpdate, true);
  assert.equal(pkgs[0].availableVersion, '2.47.1');
  assert.equal(pkgs[1].id, 'Microsoft.VisualStudioCode');
  assert.equal(pkgs[1].hasUpdate, false);
});

test('getCuratedWindowsTweaksCatalog provides 26 unique reversible Windows tweaks', () => {
  const catalog = getCuratedWindowsTweaksCatalog();
  assert.equal(catalog.length, 26);
  const ids = new Set(catalog.map((t) => t.id));
  assert.equal(ids.size, 26);
  for (const tweak of catalog) {
    assert.ok(tweak.applyScript.trim().length > 0, `Missing applyScript for ${tweak.id}`);
    assert.ok(tweak.undoScript.trim().length > 0, `Missing undoScript for ${tweak.id}`);
  }
});

test('parsePingReachability rejects Windows Destination host unreachable even on exit 0', () => {
  const unreachable = parsePingReachability(
    'Reply from 192.168.1.5: Destination host unreachable.\nPackets: Sent = 1, Received = 1, Lost = 0 (0% loss)',
    40
  );
  assert.equal(unreachable.reachable, false);

  const okReply = parsePingReachability(
    'Reply from 192.168.1.1: bytes=32 time=3ms TTL=64',
    40
  );
  assert.equal(okReply.reachable, true);
  assert.equal(okReply.latencyMs, 3);
});

test('selectBestLocalSubnet prefers physical Wi-Fi/Ethernet over vEthernet/WSL/APIPA', () => {
  const selected = selectBestLocalSubnet({
    'vEthernet (WSL)': [{ family: 'IPv4', internal: false, address: '172.28.144.1' }],
    'Ethernet 2': [{ family: 'IPv4', internal: false, address: '169.254.12.9' }],
    'Wi-Fi': [{ family: 'IPv4', internal: false, address: '192.168.1.44' }],
  });
  assert.equal(selected.localIp, '192.168.1.44');
  assert.equal(selected.subnetPrefix, '192.168.1.0/24');
  assert.equal(selected.wifiInterface, 'Wi-Fi');
});

test('parseWindowsNetshWlanOutput parses multiple BSSIDs per SSID without dropping APs', () => {
  const sample = `
SSID 1 : OfficeMesh
    Authentication          : WPA2-Personal
    Encryption              : CCMP
    BSSID 1                 : aa:bb:cc:dd:ee:01
         Signal             : 92%
         Radio type         : 802.11ax
         Channel            : 36
    BSSID 2                 : aa:bb:cc:dd:ee:02
         Signal             : 64%
         Radio type         : 802.11ac
         Channel            : 6
`;
  const aps = parseWindowsNetshWlanOutput(sample);
  assert.equal(aps.length, 2);
  assert.equal(aps[0].bssid, 'AA:BB:CC:DD:EE:01');
  assert.equal(aps[1].bssid, 'AA:BB:CC:DD:EE:02');
});

test('scrubOutboundTextForDlp redacts AWS keys, JWTs, MoneyDeck agent tokens, and Polish IBANs', () => {
  const input =
    'AWS AKIA1234567890ABCDEF token mdag_abcdef0123456789abcdef0123456789 IBAN PL61109010140000071219812874';
  const result = scrubOutboundTextForDlp(input);
  assert.ok(result.redactionCount >= 3);
  assert.ok(!result.scrubbedText.includes('AKIA1234567890ABCDEF'));
  assert.ok(!result.scrubbedText.includes('mdag_abcdef0123456789abcdef0123456789'));
  assert.ok(!result.scrubbedText.includes('PL61109010140000071219812874'));
});

test('getGeminiThinkingConfig separates Gemini 2.5 thinkingBudget from Gemini 3/4 ThinkingLevel', () => {
  const g25 = getGeminiThinkingConfig('gemini-2.5-flash', 'balanced');
  assert.ok(g25 && 'thinkingBudget' in g25);
  assert.equal(g25.thinkingBudget, 1024);

  const g4 = getGeminiThinkingConfig('gemini-4-hydrogen', 'max');
  assert.ok(g4 && 'thinkingLevel' in g4);
  assert.equal(g4.thinkingLevel, 'XHIGH');
});

test('estimateAiCostUsd returns $0 for local Ollama/LM Studio and >$0 for cloud models', () => {
  assert.equal(estimateAiCostUsd('llama3.2', 50000, 'ollama'), 0);
  assert.equal(estimateAiCostUsd('qwen2.5-coder', 50000, 'openai-compatible'), 0);
  assert.ok(estimateAiCostUsd('gemini-4-hydrogen', 100000, 'gemini') > 0);
  assert.ok(
    estimateAiCostUsd('gemini-4-carbon', 100000, 'gemini') >
      estimateAiCostUsd('gemini-4-hydrogen', 100000, 'gemini')
  );
});

test('Fleet Agent v2.0.0 uses execFile, heartbeat lock, and local destructive denylist', () => {
  const source = buildAgentScriptSource();
  assert.match(source, /AGENT_VERSION\s*=\s*["']2\.0\.0["']/);
  assert.match(source, /execFile/);
  assert.match(source, /heartbeatInFlight/);
  assert.match(source, /DESTRUCTIVE_DENYLIST/);
});

test('DEFAULT_AGENTS has 16 specialist agents and all 5 DEFAULT_PIPELINES reference valid agent IDs', () => {
  assert.equal(DEFAULT_AGENTS.length, 16);
  assert.equal(DEFAULT_PIPELINES.length, 5);
  const agentIds = new Set(DEFAULT_AGENTS.map((a) => a.id));
  assert.equal(agentIds.size, 16);
  for (const pipe of DEFAULT_PIPELINES) {
    assert.ok(pipe.steps.length >= 2, `Pipeline ${pipe.id} should have >=2 steps`);
    for (const step of pipe.steps) {
      assert.ok(
        agentIds.has(step.agentId),
        `Pipeline ${pipe.id} references unknown agentId "${step.agentId}"`
      );
    }
  }
});

test('Active Gemini catalog replaces legacy 2.5 models and hides Gemini when API key is missing in setup', () => {
  const geminiConn = DEFAULT_CONNECTIONS.find((c) => c.id === 'conn-gemini');
  assert.ok(geminiConn);
  assert.deepEqual(geminiConn.models, ACTIVE_GEMINI_MODEL_IDS);
  assert.ok(geminiConn.models.includes('gemini-4-carbon'));
  assert.ok(geminiConn.models.includes('gemini-4-neon'));
  assert.ok(geminiConn.models.includes('gemini-4-hydrogen'));
  assert.ok(geminiConn.models.includes('gemini-3.5-flash-lite'));
  assert.ok(geminiConn.models.includes('gemini-omni-1.2-flash'));
  assert.ok(geminiConn.models.includes('gemini-nano-banana-3'));
  assert.ok(geminiConn.models.includes('lyria-3-pro-preview'));
  assert.ok(geminiConn.models.includes('lyria-3-clip-preview'));
  assert.ok(geminiConn.models.includes('genie-4'));
  assert.ok(!geminiConn.models.some((m) => m.startsWith('gemini-2.5-')));

  assert.equal(
    isConnectionVisibleInPickers({ ...geminiConn, secretConfigured: false }),
    false
  );
  assert.equal(
    isConnectionVisibleInPickers({ ...geminiConn, secretConfigured: true }),
    true
  );
});

