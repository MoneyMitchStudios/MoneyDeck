import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildCleanInstallZip, collectCleanInstallEntries, createZipBuffer } from './zipBuilder';

test('createZipBuffer writes valid PKZIP local header and EOCD signatures', () => {
  const buf = createZipBuffer([
    { name: 'MoneyDeck/hello.txt', data: Buffer.from('Hello MoneyDeck!', 'utf8') },
  ]);
  assert.equal(buf.readUInt32LE(0), 0x04034b50); // Local header signature
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50); // EOCD signature
  assert.equal(buf.readUInt16LE(buf.length - 12), 1); // Total entries = 1
});

test('collectCleanInstallEntries includes clean source + IIS setup scripts and excludes secrets/build dirs', () => {
  const entries = collectCleanInstallEntries(process.cwd());
  const names = entries.map((e) => e.name);

  assert.ok(names.includes('MoneyDeck/package.json'));
  assert.ok(names.includes('MoneyDeck/server.ts'));
  assert.ok(names.includes('MoneyDeck/MONEYDECK-IIS-LOCAL-SETUP.md'));
  assert.ok(names.includes('MoneyDeck/README-INSTALL.txt'));
  assert.ok(names.includes('MoneyDeck/iis-setup/web.config'));
  assert.ok(names.includes('MoneyDeck/iis-setup/setup-local-iis.ps1'));
  assert.ok(names.includes('MoneyDeck/iis-setup/install-node-service.ps1'));
  assert.ok(names.includes('MoneyDeck/iis-setup/upgrade-moneydeck.ps1'));
  assert.ok(names.includes('MoneyDeck/iis-setup/start-moneydeck.ps1'));

  // Must NEVER leak secrets, saved vault state, dependencies, or archives
  for (const name of names) {
    assert.ok(!name.includes('node_modules/'), `Unexpected node_modules entry: ${name}`);
    assert.ok(!name.includes('/dist/'), `Unexpected dist entry: ${name}`);
    assert.ok(!name.includes('.playwright-cli'), `Unexpected playwright entry: ${name}`);
    assert.ok(!name.endsWith('/.env'), `Unexpected .env secret file: ${name}`);
    assert.ok(!name.includes('.moneydeck-state.json'), `Unexpected vault state file: ${name}`);
    assert.ok(!name.includes('.commanddeck-state.json'), `Unexpected legacy vault state file: ${name}`);
    assert.ok(!name.endsWith('.zip'), `Unexpected nested zip file: ${name}`);
  }

  const nssmEntry = entries.find((e) => e.name === 'MoneyDeck/iis-setup/install-node-service.ps1');
  assert.ok(nssmEntry);
  assert.match(nssmEntry.data.toString('utf8'), /X:\\MD-Workspace/);

  const webConfigEntry = entries.find((e) => e.name === 'MoneyDeck/iis-setup/web.config');
  assert.ok(webConfigEntry);
  assert.match(webConfigEntry.data.toString('utf8'), /doDynamicCompression="false"/);

  const iisSetupEntry = entries.find((e) => e.name === 'MoneyDeck/iis-setup/setup-local-iis.ps1');
  assert.ok(iisSetupEntry);
  assert.match(iisSetupEntry.data.toString('utf8'), /\/responseBuffer:"0"/);
});

test('buildCleanInstallZip returns non-empty standard ZIP buffer', () => {
  const zip = buildCleanInstallZip(path.resolve(process.cwd()));
  assert.ok(zip.length > 5000);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
});
