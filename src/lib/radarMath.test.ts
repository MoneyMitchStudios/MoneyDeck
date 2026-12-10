import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAviationRadarTargets,
  computePhosphorAlpha,
  deterministicAzimuthDeg,
  rssiToNormalizedRadius,
} from './radarMath';
import type { WifiNetworkInfo } from '../types/moneydeck';

test('rssiToNormalizedRadius places stronger signals closer to radar center', () => {
  const strong = rssiToNormalizedRadius(-32, 96);
  const medium = rssiToNormalizedRadius(-62, 60);
  const weak = rssiToNormalizedRadius(-92, 12);

  assert.ok(strong < medium && medium < weak);
  assert.ok(strong >= 0.16 && strong <= 0.22);
  assert.ok(weak >= 0.88 && weak <= 0.94);
});

test('deterministicAzimuthDeg returns stable compass heading in [0, 359]', () => {
  const a1 = deterministicAzimuthDeg('aa:bb:cc:11:22:33', 'Office5G', 36);
  const a2 = deterministicAzimuthDeg('aa:bb:cc:11:22:33', 'Office5G', 36);
  const b1 = deterministicAzimuthDeg('ff:ee:dd:44:55:66', 'Guest2G', 6);

  assert.equal(a1, a2);
  assert.ok(a1 >= 0 && a1 < 360);
  assert.ok(b1 >= 0 && b1 < 360);
  assert.notEqual(a1, b1);
});

test('computePhosphorAlpha flares bright immediately after sweep and decays smoothly', () => {
  const fresh = computePhosphorAlpha(1.0, 1.05);
  const mid = computePhosphorAlpha(1.0, 2.5);
  const stale = computePhosphorAlpha(1.0, 0.8);

  assert.ok(fresh > 0.9);
  assert.ok(fresh > mid);
  assert.ok(mid > stale);
  assert.equal(stale, 0.24);
});

test('buildAviationRadarTargets produces empty list when no real APs exist and masks SSID/BSSID in private mode', () => {
  assert.deepEqual(buildAviationRadarTargets([], false), []);

  const realAps: WifiNetworkInfo[] = [
    {
      ssid: 'FiberLab_6E',
      bssid: 'a4:2b:8c:10:22:9f',
      signalPct: 88,
      rssiDbm: -42,
      channel: 36,
      band: '5 GHz',
      authentication: 'WPA3-Personal',
      encryption: 'GCMP',
      isConnected: true,
    },
  ];

  const openTargets = buildAviationRadarTargets(realAps, false);
  assert.equal(openTargets.length, 1);
  assert.equal(openTargets[0].callsign, 'FiberLab_6E');
  assert.equal(openTargets[0].bssidDisplay, 'a4:2b:8c:10:22:9f');

  const privateTargets = buildAviationRadarTargets(realAps, true);
  assert.equal(privateTargets[0].callsign, 'SSID-01');
  assert.equal(privateTargets[0].bssidDisplay, '••:••:••:••:••:••');
});
