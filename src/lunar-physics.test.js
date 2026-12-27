import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createState, createCollisionWorld, contacts, stepDrive, heightAt, LIMIT, TARGET, BASE, ROCKS, WHEELS } from './lunar-physics.js';
import { ROVER_RADIUS, WHEEL_RADIUS } from './lunar-constants.js';
import { RockField } from './lunar-rocks.js';
const dt = 1 / 90;
function run(s, keys, seconds, obstacles = []) { for (let i = 0; i < seconds / dt; i++) stepDrive(s, keys, dt, obstacles); return s; }
test('forward motion, braking, reverse, steering and idle remain controllable', () => {
  const s = createState(); const z = s.z;
  run(s, { forward: true }, 4); assert.ok(s.z < z - 8); assert.ok(s.speed > 3);
  run(s, { brake: true }, 2); assert.ok(Math.abs(s.speed) < .1);
  const stoppedZ = s.z; run(s, { reverse: true }, 2); assert.ok(s.z > stoppedZ); assert.ok(s.speed < 0);
  run(s, { forward: true, left: true }, 4); assert.ok(s.yaw > .1);
  run(s, {}, 8); assert.ok(Math.abs(s.speed) < .2); assert.ok(Number.isFinite(s.y));
});
test('fixed obstacles prevent driving through them and allow reversing away', () => {
  const s = createState(), rock = { x: 0, z: 38, r: 2 };
  run(s, { forward: true }, 10, [rock]);
  assert.ok(Math.hypot(s.x - rock.x, s.z - rock.z) >= 3.249);
  assert.ok(s.z > rock.z); run(s, { reverse: true }, 3, [rock]); assert.ok(s.z > 43);
});
test('the shared world filters distant rocks and routes newly loaded objects without stale positions', () => {
  const rover = createState(), field = new RockField([{ x: 30, z: rover.z, r: .3 }], heightAt);
  const rock = field.rocks[0], world = createCollisionWorld(field);
  assert.equal(world.collisionObjects.length, 3);
  let calls = 0;
  const counting = { resolveContact(s, object, delta) {
    calls++;
    return world.contactResolver.resolveContact(s, object, delta);
  } };
  stepDrive(rover, {}, dt, world.collisionObjects, counting);
  assert.equal(calls, 0);
  rock.x = rover.x; rock.z = rover.z - ROVER_RADIUS - rock.r; rock.y = heightAt(rock.x, rock.z) + rock.r * .24;
  rover.speed = 3;
  stepDrive(rover, { forward: true }, dt, world.collisionObjects, counting);
  assert.equal(calls, 1); assert.equal(field.hits, 1); assert.ok(!rover.collision);

  rock.x = 30;
  const suit = { x: 30, z: 0, r: .43 };
  const bouquet = { collider: { x: rover.x, z: rover.z, r: .46 }, hits: 0,
    resolveContact(s, object) { assert.equal(object, this.collider); this.hits++; return true; } };
  const loaded = createCollisionWorld(field, [suit], bouquet);
  stepDrive(rover, {}, dt, loaded.collisionObjects, loaded.contactResolver);
  assert.equal(bouquet.hits, 1); assert.ok(!rover.collision);
  suit.x = rover.x; suit.z = rover.z - 1.6; bouquet.collider.x = 30;
  stepDrive(rover, {}, dt, loaded.collisionObjects, loaded.contactResolver);
  assert.ok(rover.collision); assert.equal(bouquet.hits, 1);
});
test('wheel samples are reused per footprint and match the displayed YXZ suspension', () => {
  let calls = 0;
  function ground(x, z) { calls++; return .04 * x + .07 * z; }
  const s = { ...createState(), x: 3, z: -1, y: 1.12, yaw: .73, pitch: .13, roll: -.18 };
  const wheels = contacts(s, ground);
  assert.equal(contacts(s, ground), wheels); assert.equal(calls, 6);
  const rover = new THREE.Group();
  rover.position.set(s.x, s.y, s.z); rover.rotation.set(s.pitch, s.yaw, s.roll, 'YXZ');
  for (const [i, wheel] of wheels.entries()) {
    const p = WHEELS[i], world = new THREE.Vector3(p.x, 0, p.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw);
    world.add(rover.position);
    assert.ok(Math.hypot(world.x - wheel.x, world.z - wheel.z) < 1e-12);
    world.y = wheel.y + WHEEL_RADIUS;
    const local = rover.worldToLocal(world);
    assert.ok(Math.abs(wheel.suspensionY - THREE.MathUtils.clamp(local.y, -1, -.32)) < 1e-12);
  }
  s.y = 3;
  assert.ok(contacts(s, ground).every(w => !w.grounded && w.suspensionY === -1));
  assert.equal(calls, 6);
  const display = { ...s, y: 1.06 };
  assert.notEqual(contacts(display, ground), wheels);
  assert.ok(wheels.every(w => !w.grounded));
  s.z += 1;
  assert.equal(contacts(s, ground), wheels); assert.equal(calls, 18);
});
test('map edge stops outward movement and allows reversing back', () => {
  const s = createState(); s.x = 0; s.z = -LIMIT + .2; s.y = heightAt(s.x, s.z) + 1.06;
  run(s, { forward: true }, 5); assert.ok(s.z >= -LIMIT); assert.ok(Math.abs(s.speed) < .1);
  run(s, { reverse: true }, 3); assert.ok(s.z > -LIMIT + 1);
});
test('both mission destinations are reachable through actual terrain and obstacles', () => {
  const s = createState(), field = new RockField(ROCKS, heightAt);
  const { collisionObjects, contactResolver } = createCollisionWorld(field);
  function drive(input) {
    stepDrive(s, input, dt, collisionObjects, contactResolver);
    field.step(dt, s);
  }
  for (const target of [TARGET, BASE]) {
    let reached = false;
    for (let i = 0; i < 140 / dt; i++) {
      const distance = Math.hypot(target.x - s.x, target.z - s.z);
      if (distance < 6.3) {
        for (let i = 0; i < 1 / dt; i++) drive({ brake: true });
        reached = true; break;
      }
      const desired = Math.atan2(s.x - target.x, s.z - target.z);
      const angle = Math.atan2(Math.sin(desired - s.yaw), Math.cos(desired - s.yaw));
      drive({ forward: true, left: angle > .045, right: angle < -.045, brake: distance < 12 && s.speed > 2 });
      assert.ok(Number.isFinite(s.y)); assert.ok(Math.abs(s.pitch) < 1.1); assert.ok(Math.abs(s.roll) < 1.1);
    }
    assert.ok(reached, `unreachable destination ${JSON.stringify(target)}; stopped at ${s.x}, ${s.z}`);
  }
});
