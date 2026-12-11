import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCpuUsageFromTicks,
  calculateNetworkRates,
  parseDfPosixOutput,
  parseLinuxProcNetDev,
  parseNvidiaSmiCsv,
  selectPreferredWin32VideoController,
} from './resourceCollector';

test('selectPreferredWin32VideoController ranks discrete NVIDIA/AMD GPUs over integrated Intel and skips Basic Render', () => {
  const adapters = [
    { Name: 'Microsoft Basic Display Adapter', DriverVersion: '10.0.19041' },
    { Name: 'Intel(R) UHD Graphics 770', DriverVersion: '31.0.101.5333' },
    { Name: 'NVIDIA GeForce RTX 4080', DriverVersion: '32.0.15.6636' },
  ];
  const preferred = selectPreferredWin32VideoController(adapters);
  assert.ok(preferred);
  assert.equal(preferred.Name, 'NVIDIA GeForce RTX 4080');

  const amdHybrid = [
    { Name: 'Intel(R) Iris(R) Xe Graphics', DriverVersion: '31.0.101.5186' },
    { Name: 'AMD Radeon RX 7800 XT', DriverVersion: '24.8.1' },
  ];
  assert.equal(selectPreferredWin32VideoController(amdHybrid)?.Name, 'AMD Radeon RX 7800 XT');

  assert.equal(
    selectPreferredWin32VideoController([{ Name: 'Microsoft Remote Display Adapter', DriverVersion: '1.0' }]),
    null
  );
});

test('calculateCpuUsageFromTicks computes accurate per-core and total percentages', () => {
  const prev = [
    { idle: 100, total: 200, speed: 3200 },
    { idle: 150, total: 200, speed: 3200 },
  ];
  const curr = [
    { idle: 120, total: 300, speed: 3200 }, // 80 busy / 100 total = 80%
    { idle: 230, total: 300, speed: 3200 }, // 20 busy / 100 total = 20%
  ];
  const usage = calculateCpuUsageFromTicks(prev, curr);
  assert.equal(usage.totalPct, 50);
  assert.equal(usage.cores[0].usagePct, 80);
  assert.equal(usage.cores[1].usagePct, 20);
});

test('parseLinuxProcNetDev skips loopback and sums active interfaces', () => {
  const sample = [
    'Inter-|   Receive                                                |  Transmit',
    ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
    '    lo:  50000     100    0    0    0     0          0         0    50000     100    0    0    0     0       0          0',
    '  eth0: 102400     200    0    0    0     0          0         0    25600     150    0    0    0     0       0          0',
    ' wlan0:   1000       5    0    0    0     0          0         0      400       2    0    0    0     0       0          0',
  ].join('\n');

  const res = parseLinuxProcNetDev(sample);
  assert.equal(res.rxBytes, 103400);
  assert.equal(res.txBytes, 26000);
});

test('calculateNetworkRates calculates bytes per second and guards counter resets', () => {
  const rate = calculateNetworkRates(
    { rxBytes: 10_000, txBytes: 5_000, ts: 1000 },
    { rxBytes: 30_000, txBytes: 15_000, ts: 3000 }
  );
  assert.equal(rate.rxBytesPerSec, 10_000);
  assert.equal(rate.txBytesPerSec, 5_000);

  const resetRate = calculateNetworkRates(
    { rxBytes: 50_000, txBytes: 50_000, ts: 1000 },
    { rxBytes: 1_000, txBytes: 1_000, ts: 3000 }
  );
  assert.equal(resetRate.rxBytesPerSec, 0);
  assert.equal(resetRate.txBytesPerSec, 0);
});

test('parseNvidiaSmiCsv parses GPU name, utilization, VRAM, temperature, and watts', () => {
  const gpu = parseNvidiaSmiCsv('NVIDIA GeForce RTX 4080, 42, 4096, 16384, 58, 124.5');
  assert.ok(gpu);
  assert.equal(gpu.available, true);
  assert.equal(gpu.name, 'NVIDIA GeForce RTX 4080');
  assert.equal(gpu.utilizationPct, 42);
  assert.equal(gpu.memoryUsedMb, 4096);
  assert.equal(gpu.memoryTotalMb, 16384);
  assert.equal(gpu.memoryUsedPct, 25);
  assert.equal(gpu.temperatureC, 58);
  assert.equal(gpu.powerWatts, 124.5);
});

test('parseDfPosixOutput skips tmpfs and marks workspace mount', () => {
  const df = [
    'Filesystem     1024-blocks     Used Available Capacity Mounted on',
    'tmpfs               512000     1000    511000       1% /dev/shm',
    '/dev/sda1        104857600 52428800  52428800      50% /',
  ].join('\n');
  const disks = parseDfPosixOutput(df, '/app/applet');
  assert.equal(disks.length, 1);
  assert.equal(disks[0].mount, '/');
  assert.equal(disks[0].usedPct, 50);
  assert.equal(disks[0].isWorkspaceDrive, true);
});
