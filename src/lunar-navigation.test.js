import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { LIMIT, heightAt } from './lunar-physics.js';
import { clearTerrain, mapScale, siteRing, sites } from './lunar-navigation.js';
import { createTracks } from './lunar-tracks.js';

test('both mission rings follow the ground and match the stopping radii', () => {
  assert.deepEqual(sites.map(s => s.radius), [7, 9]);
  for (const site of sites) {
    const vertices = siteRing(site).attributes.position;
    let max = 0;
    for (let i = 0; i < vertices.count; i++) {
      const x = vertices.getX(i), z = vertices.getZ(i);
      max = Math.max(max, Math.hypot(x - site.x, z - site.z));
      assert.ok(Math.abs(vertices.getY(i) - heightAt(x, z) - .016) < .00001);
    }
    assert.ok(Math.abs(max - site.radius) < .00001);
  }
});

test('a ridge between the vehicle and the camera lifts the sightline, flat ground leaves it alone', () => {
  const look = { x: 0, y: 1.7, z: 0 }, eye = { x: 12, y: 3, z: 0 };
  clearTerrain(look, eye, () => 0);
  assert.equal(eye.y, 3);
  clearTerrain(look, eye, x => 4 - Math.abs(x - 6));
  assert.ok((eye.y + look.y) / 2 > 4.25);
  for (let i = 0; i < 36; i++) {
    const x = 58, z = -56;
    const a = { x, z, y: heightAt(x, z) + 1.7 };
    const b = { x: x + 37 * Math.cos(i), z: z + 37 * Math.sin(i), y: a.y };
    clearTerrain(a, b);
    for (let j = 1; j <= 200; j++) {
      const t = j / 200;
      assert.ok(a.y + t * (b.y - a.y) > heightAt(x + t * (b.x - x), z + t * (b.z - z)));
    }
  }
});

test('the minimap keeps the rover fully inside the circle even in the corners', () => {
  assert.equal(mapScale({ x: 0, z: 48 }), .75);
  for (const x of [-LIMIT, LIMIT]) for (const z of [-LIMIT, LIMIT]) {
    assert.ok(Math.hypot(x, z) * mapScale({ x, z }) + 6 < 120);
  }
});

test('tread strips follow both wheels, avoid duplicate overprints, breaks and unbounded growth', () => {
  const tracks = createTracks(new THREE.Scene(), () => 0), mesh = tracks.mesh;
  const s = { x: 0, y: 1.06, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 1 };
  function drive(steps) {
    for (let i = 0; i < steps; i++) { s.z -= s.speed * .05; tracks.markTracks(s); }
  }
  drive(200);
  assert.equal(mesh.count, 56);
  s.speed = -1; drive(200);
  assert.ok(mesh.count < 80);
  const n = mesh.count;
  tracks.reset(); s.x = 30; drive(2);
  assert.equal(mesh.count, n);
  s.y = 3; drive(200);
  assert.equal(mesh.count, n);
  s.y = 1.06; drive(6600);
  assert.equal(mesh.count, 1800);
  assert.ok(mesh.instanceMatrix.array.every(Number.isFinite));
});
