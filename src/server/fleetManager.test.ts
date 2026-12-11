import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAgentCheckin,
  applyAgentTaskResult,
  buildServerInstallerBundleInfo,
  buildServerInstallerZip,
  generateAgentToken,
  isServerOnline,
  isValidServerId,
  queueTaskOnServer,
  sanitizeServerInput,
  toManagedServerSummary,
  verifyAgentBearerToken,
} from './fleetManager';
import { extractZipEntryText } from './windowsSuite';
import type { ManagedServerRecord } from '../types/moneydeck';

function makeServer(): ManagedServerRecord {
  return {
    id: 'srv-1234abcd',
    name: 'Proxmox Node 01',
    host: '192.168.1.40',
    os: 'linux',
    role: 'Hypervisor Host',
    tags: ['lab', 'vm'],
    agentToken: generateAgentToken(),
    enrolled: false,
    lastSeenAt: null,
    telemetry: null,
    tasks: [],
    createdAt: '2026-12-10T10:00:00.000Z',
  };
}

test('verifyAgentBearerToken checks timing-safe equality cleanly', () => {
  const tok = generateAgentToken();
  assert.ok(tok.startsWith('mdag_'));
  assert.equal(verifyAgentBearerToken(tok, `Bearer ${tok}`), true);
  assert.equal(verifyAgentBearerToken(tok, `bearer ${tok}`), true);
  assert.equal(verifyAgentBearerToken(tok, `Bearer ${tok}x`), false);
  assert.equal(verifyAgentBearerToken(tok, 'Bearer wrong-token'), false);
  assert.equal(verifyAgentBearerToken(tok, undefined), false);
});

test('sanitizeServerInput and isValidServerId enforce constraints', () => {
  assert.equal(isValidServerId('srv-abcd1234'), true);
  assert.equal(isValidServerId('../etc/passwd'), false);

  const bad = sanitizeServerInput({ name: 'A', host: '10.0.0.5' });
  assert.equal(bad.ok, false);

  const good = sanitizeServerInput({
    name: 'DB Node',
    host: '10.0.0.22',
    os: 'win32',
    role: 'Postgres Primary',
    tags: 'prod, db',
  });
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.equal(good.os, 'windows');
    assert.deepEqual(good.tags, ['prod', 'db']);
  }
});

test('fleet heartbeat checkin, task dispatch, result completion, and online status', () => {
  const srv = makeServer();
  const task = queueTaskOnServer(srv, 'uname -a', 'Kernel check');
  assert.equal(task.status, 'queued');

  const now = Date.parse('2026-12-10T12:00:00.000Z');
  assert.equal(isServerOnline(srv.lastSeenAt, now), false);

  const dispatched = applyAgentCheckin(
    srv,
    {
      hostname: 'pve-01',
      platform: 'linux',
      arch: 'x64',
      cpuPct: 33.4,
      ramPct: 62.1,
      totalMemGb: 64,
      freeMemGb: 24.2,
      uptimeSeconds: 86400,
      disks: [{ mount: '/', freeGb: 120, totalGb: 500, usedPct: 76 }],
      ipAddresses: ['192.168.1.40'],
      agentVersion: '1.0.0',
    },
    '2026-12-10T12:00:00.000Z'
  );

  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].status, 'running');
  assert.equal(srv.enrolled, true);
  assert.equal(isServerOnline(srv.lastSeenAt, now + 10_000), true);
  assert.equal(isServerOnline(srv.lastSeenAt, now + 60_000), false);

  const summary = toManagedServerSummary(srv, now + 5_000);
  assert.equal(summary.online, true);
  assert.equal('agentToken' in summary, false);
  assert.ok(summary.tokenPreview.startsWith('mdag_...'));

  const done = applyAgentTaskResult(srv, {
    taskId: task.id,
    exitCode: 0,
    stdout: 'Linux pve-01 6.8.12',
    stderr: '',
  });
  assert.ok(done);
  assert.equal(done.status, 'completed');
  assert.equal(done.stdout, 'Linux pve-01 6.8.12');
});

test('buildServerInstallerBundleInfo and buildServerInstallerZip produce valid agent bundle', () => {
  const srv = makeServer();
  const info = buildServerInstallerBundleInfo(srv, 'http://192.168.1.10:3000/');
  assert.equal(info.controllerUrl, 'http://192.168.1.10:3000');
  assert.ok(info.windowsScript.includes('MoneyDeckAgent'));
  assert.ok(info.linuxScript.includes('/opt/moneydeck-agent'));
  assert.ok(info.agentSource.includes('/api/fleet/agent/checkin'));

  const zip = buildServerInstallerZip(srv, 'http://192.168.1.10:3000');
  const extractedCfg = extractZipEntryText(zip, 'agent.config.json');
  assert.ok(extractedCfg);
  const parsed = JSON.parse(extractedCfg);
  assert.equal(parsed.serverId, srv.id);
  assert.equal(parsed.agentToken, srv.agentToken);
  assert.equal(parsed.controllerUrl, 'http://192.168.1.10:3000');

  const extractedAgent = extractZipEntryText(zip, 'moneydeck-agent.mjs');
  assert.ok(extractedAgent?.includes('X-MoneyDeck-Agent-Id'));
});
