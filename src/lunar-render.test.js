import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { ROCKS, BASE, TARGET, START, contacts, createState, heightAt, stepDrive } from './lunar-physics.js';
import { RockField } from './lunar-rocks.js';
import { createRockGeometry } from './lunar-visuals.js';
import { RoverView, rockShadowBatch } from './lunar-render.js';

test('a fixed 90 Hz simulation displays uniform travel at 30, 60, 90, 120 and 144 Hz', () => {
  for (const hz of [30, 60, 90, 120, 144]) {
    const s = createState(), view = new RoverView(s);
    const dt = 1 / 90;
    let a = 0, prev = s.z;
    s.speed = 7.1;
    for (let frame = 0; frame < hz * 2; frame++) {
      a += 1 / hz;
      while (a >= dt) {
        stepDrive(s, { forward: true }, dt, []);
        view.capture(s);
        a -= dt;
      }
      const physicsZ = s.z;
      view.sample(a / dt);
      assert.equal(s.z, physicsZ);
      if (frame > 2) assert.ok(Math.abs(prev - view.display.z - 7.1 / hz) < 1e-9);
      prev = view.display.z;
    }
  }
});

test('wheel suspension and steering blend from independent snapshots and reset never bridges a teleport', () => {
  const s = createState(), view = new RoverView(s);
  const initial = [...view.display.suspension];
  s.z -= .08; s.y += .12; s.yaw = .15; s.steer = .1; s.wheelAngle = .3;
  view.capture(s); view.sample(.5);
  assert.equal(view.display.steer, .05); assert.equal(view.display.wheelAngle, .15);
  contacts(s).forEach((w, i) => assert.ok(Math.abs(view.display.suspension[i] - (initial[i] + w.suspensionY) * .5) < 1e-10));
  assert.equal(view.sample(.5), false);
  s.x = 112; s.z = -65;
  view.reset(s);
  for (const t of [0, .55, 1]) {
    assert.equal(view.sample(t), false);
    assert.equal(view.display.x, s.x);
    assert.equal(view.display.z, s.z);
  }
});

test('the sun batch includes every possible caster and preserves the main pass, colors and moved IDs', () => {
  const sun = new THREE.DirectionalLight();
  Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 180 });
  const { rocks } = new RockField(ROCKS, heightAt);
  const mesh = new THREE.InstancedMesh(createRockGeometry(), new THREE.MeshStandardMaterial(), rocks.length);
  const matrix = new THREE.Matrix4(), color = new THREE.Color(), dummy = new THREE.Object3D();
  function write(r, slot) {
    dummy.position.set(r.x, r.y, r.z);
    dummy.scale.set(r.r, r.r * r.stretch * .7, r.r * .85);
    dummy.rotation.set(r.rx, r.ry, r.rz);
    dummy.updateMatrix(); mesh.setMatrixAt(slot, dummy.matrix);
  }
  for (const r of rocks) {
    write(r, r.id); mesh.setColorAt(r.id, color.setRGB(r.id, 1, 1));
  }
  const batch = rockShadowBatch(mesh, rocks, sun);
  const sites = [START, TARGET, BASE, { x: 140, z: 140 }, { x: -140, z: -140 }];
  for (const site of sites) for (const dx of [0, 2.99, 3.01]) {
    sun.target.position.set(site.x + dx, 0, site.z);
    sun.position.copy(sun.target.position).add(new THREE.Vector3(-65, 42, -48));
    batch.refresh();
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld(); sun.shadow.updateMatrices(sun);
    const frustum = sun.shadow.getFrustum();
    mesh.onBeforeShadow();
    assert.ok(mesh.count > 0 && mesh.count < 85);
    for (const rock of rocks) {
      const slot = batch.slots[rock.id];
      mesh.getMatrixAt(slot, matrix); mesh.getColorAt(slot, color);
      assert.equal(color.r, rock.id); assert.ok(Math.abs(matrix.elements[12] - rock.x) < 1e-5);
      if (frustum.intersectsSphere(mesh.geometry.boundingSphere.clone().applyMatrix4(matrix))) {
        assert.ok(slot < mesh.count);
      }
    }
    mesh.onAfterShadow(); assert.equal(mesh.count, rocks.length);
  }
  const r = rocks.find(o => batch.slots[o.id] >= batch.count);
  Object.assign(r, sun.target.position);
  write(r, batch.slots[r.id]); batch.invalidate(); batch.refresh();
  assert.ok(batch.slots[r.id] < batch.count);
  mesh.getColorAt(batch.slots[r.id], color); assert.equal(color.r, r.id);
});
