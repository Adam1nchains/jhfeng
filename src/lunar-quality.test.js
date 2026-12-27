import test from 'node:test';
import assert from 'node:assert/strict';
import { PROFILES, pixelRatioFor, QualityBudget } from './lunar-quality.js';
import { heightAt, rawHeight, SIZE, GRID } from './lunar-physics.js';

test('all tiers bound pixel count for small, HD, 4K, and 8K screens and browser zoom', () => {
  for (const [w, h] of [[848, 786], [1920, 1080], [3840, 2160], [7680, 4320]]) {
    for (const dpr of [.5, 1, 1.25, 2, 3]) for (const profile of PROFILES) {
      const ratio = pixelRatioFor(profile, w, h, dpr);
      assert.ok(w * h * ratio * ratio <= profile.pixels + .001);
      assert.ok(ratio <= dpr && ratio <= profile.ratio && ratio > 0);
    }
  }
});
test('a resolution trial reduces the real pixel count even on a DPR-limited display', () => {
  const full = pixelRatioFor(PROFILES[1], 1280, 720, 1);
  assert.equal(full, 1);
  assert.equal(pixelRatioFor(PROFILES[1], 1280, 720, 1, .85), full * .85);
});
test('a stable frame cap with no gain from lower resolution only triggers one reversible trial', () => {
  for (const hz of [30, 40, 45]) {
    const q = new QualityBudget();
    const window = Array.from({ length: hz * 2 }, (_, i) => 1000 / hz + (i % 3 - 1) * .6);
    const changes = [];
    for (let i = 0; i < 80; i++) if (q.observe(window)) changes.push([q.tier, q.scale]);
    assert.deepEqual(changes, [[1, .85], [1, 1]]);
  }
});
test('a real gain keeps the lower resolution and later recovers, even on the high tier', () => {
  const q = new QualityBudget();
  for (let i = 0; i < 6; i++) q.observe(Array(120).fill(16.7));
  for (let i = 0; i < 2; i++) q.observe(Array(60).fill(33.3));
  assert.equal(q.tier, 2); assert.equal(q.scale, .85);
  q.observe(Array(120).fill(16.7));
  assert.equal(q.scale, .85);
  for (let i = 0; i < 40; i++) q.observe(Array(120).fill(16.7));
  assert.equal(q.tier, 2); assert.equal(q.scale, 1);
});
test('a 30 to 40 FPS improvement keeps the gain and rolls back only the redundant step', () => {
  const q = new QualityBudget();
  for (let i = 0; i < 2; i++) q.observe(Array(60).fill(33.3));
  for (let i = 0; i < 12; i++) q.observe(Array(80).fill(25));
  assert.equal(q.tier, 1); assert.equal(q.scale, .85);
});
test('a single noisy sample window after resizing does not strand a limited display at lower resolution', () => {
  const q = new QualityBudget(), stable = Array(60).fill(33.3);
  q.observe(stable); q.observe(stable);
  q.observe([...stable, 150]);
  q.observe(stable);
  assert.equal(q.tier, 1); assert.equal(q.scale, 1);
});
test('sustained recovery allows a new trial if a previous cap later becomes a bottleneck', () => {
  const q = new QualityBudget();
  const stable = Array(60).fill(33.3);
  for (let i = 0; i < 4; i++) q.observe(stable);
  for (let i = 0; i < 6; i++) q.observe(Array(120).fill(16.7));
  assert.equal(q.observe(stable), false);
  assert.equal(q.observe(stable), true);
  assert.equal(q.scale, .85);
  for (let i = 0; i < 2; i++) q.observe(Array(50).fill(40));
  assert.equal(q.tier, 0); assert.equal(q.scale, 1);
});
test('sustained stutter or overload overrides a previously steady cadence', () => {
  for (const slow of [Array(40).fill(50), Array.from({ length: 60 }, (_, i) => i % 5 ? 33.3 : 50)]) {
    const q = new QualityBudget();
    const stable = Array(60).fill(33.3);
    for (let i = 0; i < 5; i++) q.observe(stable);
    assert.equal(q.observe(slow), false);
    assert.equal(q.observe(stable), false);
    assert.equal(q.observe(slow), false);
    assert.equal(q.observe(slow), true);
    assert.equal(q.tier, 0);
    for (let i = 0; i < 4; i++) q.observe(stable);
    assert.equal(q.tier, 0); assert.equal(q.scale, 1);
    for (let i = 0; i < 10; i++) q.observe(slow);
    assert.equal(q.scale, .5);
  }
});
test('manual changes discard both an outstanding trial and a previous cadence', () => {
  const stable = Array(80).fill(25);
  for (const windows of [2, 3]) {
    const q = new QualityBudget();
    for (let i = 0; i < windows; i++) q.observe(stable);
    q.setMode('low'); assert.equal(q.tier, 0); assert.equal(q.scale, 1);
    q.setMode('auto'); assert.equal(q.tier, 1); assert.equal(q.scale, 1);
    assert.equal(q.observe(stable), false);
    assert.equal(q.observe(stable), true); assert.equal(q.scale, .85);
  }
});
test('slow visitors downgrade to low and can reduce resolution further', () => {
  const q = new QualityBudget(); assert.equal(q.tier, 1);
  assert.equal(q.observe(Array(50).fill(40)), false);
  assert.equal(q.observe(Array(50).fill(40)), true); assert.equal(q.tier, 0);
  for (let i = 0; i < 12; i++) q.observe(Array(20).fill(100));
  assert.equal(q.scale, .5); assert.equal(q.tier, 0);
  assert.equal(q.observe(Array(20).fill(100)), false);
});
test('isolated stutter does not change quality; sustained smoothness raises it', () => {
  const q = new QualityBudget();
  q.observe([...Array(119).fill(16.7), 120]); assert.equal(q.tier, 1);
  for (let i = 0; i < 5; i++) q.observe(Array(120).fill(16.7));
  assert.equal(q.tier, 2);
});
test('a downgrade has a cooldown to avoid repeated quality oscillation', () => {
  const q = new QualityBudget(); q.observe([50, 50]); q.observe([50, 50]); assert.equal(q.tier, 0);
  for (let i = 0; i < 29; i++) q.observe(Array(120).fill(16.7));
  assert.equal(q.tier, 0); q.observe(Array(120).fill(16.7)); assert.equal(q.tier, 1);
});
test('manual choices and returning to automatic start with the intended budget', () => {
  const q = new QualityBudget(); q.setMode('high'); assert.equal(q.tier, 2);
  q.setMode('low'); assert.equal(q.tier, 0);
  q.setMode('auto'); assert.equal(q.tier, 1); assert.equal(q.slow, 0);
});
test('automatic recovery fills the low resolution budget in stages before enabling shadows', () => {
  const q = new QualityBudget();
  for (let i = 0; i < 12; i++) q.observe([45]);
  assert.equal(q.scale, .5);
  const changes = [];
  for (let i = 0; i < 54; i++) if (q.observe([16.7])) changes.push([q.tier, q.scale]);
  assert.deepEqual(changes, [[0, .625], [0, .75], [0, .875], [0, 1], [1, 1]]);
});
test('cached terrain matches the actual triangle surface including camera positions beyond the edge', () => {
  const step = SIZE / GRID;
  for (const [x, z] of [[0, 48], [-18.2, -53.7], [-159.9, 30], [163, -168], [30.1, 160]]) {
    const gx = (x + SIZE / 2) / step, gz = (z + SIZE / 2) / step;
    const ix = Math.floor(gx), iz = Math.floor(gz), u = gx - ix, v = gz - iz;
    const x0 = ix * step - SIZE / 2, z0 = iz * step - SIZE / 2;
    const a = rawHeight(x0, z0), b = rawHeight(x0 + step, z0), c = rawHeight(x0, z0 + step), d = rawHeight(x0 + step, z0 + step);
    const expected = u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
    assert.ok(Math.abs(heightAt(x, z) - expected) < 1e-10);
  }
});
