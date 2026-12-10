import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeContainerRef,
  isSafeGitBranch,
  isSafeGitRelPath,
  isSafeServiceName,
  parseDockerImagesJsonLines,
  parseDockerPsJsonLines,
  parseGitPorcelainV1,
  parseLinuxSsOutput,
  parseProcNetTcp,
} from './opsInspector.ts';

test('validates service names, container refs, and git branch names strictly', () => {
  assert.equal(isSafeServiceName('W3SVC'), true);
  assert.equal(isSafeServiceName('MoneyDeckNode'), true);
  assert.equal(isSafeServiceName('foo; rm -rf /'), false);

  assert.equal(isSafeContainerRef('my_app-1.local'), true);
  assert.equal(isSafeContainerRef('$(whoami)'), false);

  assert.equal(isSafeGitBranch('feature/ops-panel'), true);
  assert.equal(isSafeGitBranch('--upload-pack=evil'), false);
  assert.equal(isSafeGitBranch('main..evil'), false);
});

test('isSafeGitRelPath confines paths to workspace root', () => {
  assert.equal(isSafeGitRelPath('/workspace', 'src/App.tsx'), 'src/App.tsx');
  assert.equal(isSafeGitRelPath('/workspace', '../etc/passwd'), null);
  assert.equal(isSafeGitRelPath('/workspace', '--staged'), null);
});

test('parseGitPorcelainV1 parses staged, modified, renamed, and untracked entries', () => {
  const sample = [
    'M  src/App.tsx',
    ' M src/index.css',
    '?? notes.md',
    'R  old.ts -> new.ts',
  ].join('\n');
  const parsed = parseGitPorcelainV1(sample);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].staged, true);
  assert.equal(parsed[1].staged, false);
  assert.equal(parsed[2].untracked, true);
  assert.equal(parsed[3].path, 'new.ts');
});

test('parseLinuxSsOutput and parseProcNetTcp parse listening TCP ports accurately', () => {
  const ssSample = [
    'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process',
    'LISTEN 0      511    0.0.0.0:3000       0.0.0.0:*         users:(("node",pid=42,fd=18))',
    'LISTEN 0      128    127.0.0.1:11434    0.0.0.0:*         users:(("ollama",pid=88,fd=7))',
  ].join('\n');
  const ports = parseLinuxSsOutput(ssSample);
  assert.equal(ports.length, 2);
  assert.equal(ports[0].port, 3000);
  assert.equal(ports[0].processName, 'node');
  assert.equal(ports[1].port, 11434);
  assert.equal(ports[1].pid, 88);

  const procSample = [
    '  sl  local_address rem_address   st tx_queue rx_queue',
    '   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000',
  ].join('\n');
  const procPorts = parseProcNetTcp(procSample);
  assert.equal(procPorts.length, 1);
  assert.equal(procPorts[0].localAddress, '127.0.0.1');
  assert.equal(procPorts[0].port, 3000);
});

test('parseDockerPsJsonLines and parseDockerImagesJsonLines parse NDJSON cleanly', () => {
  const psOut = JSON.stringify({
    ID: 'abcdef1234567890',
    Names: 'postgres-dev',
    Image: 'postgres:16',
    State: 'running',
    Status: 'Up 3 hours',
    Ports: '127.0.0.1:5432->5432/tcp',
  });
  const containers = parseDockerPsJsonLines(psOut);
  assert.equal(containers.length, 1);
  assert.equal(containers[0].id, 'abcdef123456');
  assert.equal(containers[0].name, 'postgres-dev');

  const imgOut = JSON.stringify({
    Repository: 'postgres',
    Tag: '16',
    ID: '998877665544',
    Size: '412MB',
  });
  const images = parseDockerImagesJsonLines(imgOut);
  assert.equal(images.length, 1);
  assert.equal(images[0].repository, 'postgres');
});
