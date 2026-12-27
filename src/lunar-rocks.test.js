import test from 'node:test';
import assert from 'node:assert/strict';
import { RockField, rockKind } from './lunar-rocks.js';
import { ROCKS, createState, stepDrive, heightAt } from './lunar-physics.js';

const dt = 1 / 90;
function setup(radius) {
  const s = createState(), f = new RockField([{ x: 0, z: 43, r: radius, rotation: .3, stretch: 1 }], heightAt);
  return { s, f, r: f.rocks[0] };
}
function run(s, f, seconds, input = { forward: true }) {
  for (let i = 0; i < seconds / dt; i++) { stepDrive(s, input, dt, f.rocks, f); f.step(dt, s); }
}
test('original rock population, positions and dimensions remain unchanged', () => {
  const f = new RockField(ROCKS, heightAt); assert.equal(f.rocks.length, ROCKS.length);
  f.rocks.forEach((r, i) => {
    for (const key of ['x', 'z', 'r', 'stretch', 'rotation']) assert.equal(r[key], ROCKS[i][key]);
    assert.equal(r.y, heightAt(r.x, r.z) + r.r * .24);
  });
});
test('an original small obstacle is launched and the rover can pass its old location', () => {
  const { s, f, r } = setup(.55); let airborne = false, minSpeed = Infinity;
  for (let i = 0; i < 7 / dt; i++) {
    stepDrive(s, { forward: true }, dt, f.rocks, f); f.step(dt, s);
    airborne ||= r.y - heightAt(r.x, r.z) > r.r * .24 + .15;
    if (f.hits && s.z > 42) minSpeed = Math.min(minSpeed, s.speed);
  }
  assert.ok(f.hits > 0); assert.ok(airborne); assert.ok(minSpeed > .7);
  assert.ok(s.z < 40, 'no invisible collider remains at the original location');
  assert.notEqual(r.z, 43);
});
test('medium rocks move with resistance and stay near the surface', () => {
  const { s, f, r } = setup(.9); let lift = 0;
  for (let i = 0; i < 6 / dt; i++) {
    stepDrive(s, { forward: true }, dt, f.rocks, f); f.step(dt, s);
    lift = Math.max(lift, r.y - heightAt(r.x, r.z) - r.r * .24);
  }
  assert.ok(r.z < 42); assert.ok(f.hits > 0); assert.ok(lift < .3);
  assert.ok(s.speed > .1 && s.speed < 2);
});
test('large rocks shift slightly, resist sustained pushing and cannot be launched', () => {
  const { s, f, r } = setup(1.7); run(s, f, 6);
  assert.equal(r.x, 0); assert.ok(43 - r.z > .01 && 43 - r.z < .25); assert.ok(f.hits > 0);
  assert.ok(s.z >= r.z + r.r + 1.249); assert.ok(s.speed < .1); assert.equal(s.collision, true);
  assert.equal(r.y, heightAt(r.x, r.z) + r.r * .24);
  const settledZ = r.z, hits = f.hits; run(s, f, 12);
  assert.equal(r.z, settledZ); assert.equal(f.hits, hits); assert.equal(f.active.size, 0);
});
test('heavy impact response scales with mass and speed, rocks settle and can be hit again', () => {
  function impact(radius, speed) {
    const f = new RockField([{ x: 0, z: 0, r: radius }], () => 0), r = f.rocks[0];
    const s = { ...createState(), x: 0, z: radius + 1.2, y: 1.06, speed };
    f.resolveContact(s, r, dt); let tilt = 0;
    for (let i = 0; i < 4 / dt; i++) {
      f.step(dt, s); tilt = Math.max(tilt, Math.abs(r.rx - .15));
      assert.equal(r.y, radius * .24); assert.ok(f.active.size <= f.limit);
    }
    assert.ok(tilt > .001 && tilt < .08); assert.equal(f.active.size, 0);
    assert.equal(r.rx, .15); f.takeDirty(); f.step(dt, s); assert.deepEqual(f.takeDirty(), []);
    const displacement = -r.z;
    s.z = r.z + radius + 1.2; s.speed = speed;
    f.resolveContact(s, r, dt); assert.equal(f.hits, 2);
    return displacement;
  }
  assert.ok(impact(1.2, 5) > impact(2.4, 5) * 4);
  assert.ok(impact(1.7, 5) > impact(1.7, 1) * 2);
});
test('fixed landmarks remain solid independently of movable rock classification', () => {
  const s = createState(), f = new RockField([], heightAt), target = { x: 0, z: 43, r: .6 };
  for (let i = 0; i < 6 / dt; i++) stepDrive(s, { forward: true }, dt, [target], f);
  assert.ok(s.z > 44.8); assert.equal(f.hits, 0);
});
test('low-budget pool never makes a small obstacle immovable', () => {
  const f = new RockField(Array.from({ length: 8 }, (_, i) => ({ x: i * 5, z: 0, r: .5, stretch: 1 })), () => 0);
  f.setBudget(2);
  for (const r of f.rocks) {
    const s = { ...createState(), x: r.x, z: 1.6, y: 1.06, speed: 3 };
    assert.equal(f.resolveContact(s, r, dt), true); assert.ok(f.active.size <= 2);
    assert.ok(r.active); assert.ok(r.vy > 0); assert.ok(s.speed > 2);
  }
  assert.equal(f.hits, 8); f.setBudget(1); assert.equal(f.active.size, 1);
});
test('a budget drop retires distant, slow grounded rocks before nearby movement or flight', () => {
  const f = new RockField([0, 1, 2, 3].map(x => ({ x, z: 0, r: .4 })), () => 0);
  const [air, near, fast, slow] = f.rocks;
  air.y = 1; fast.vx = 2;
  for (const r of f.rocks) f.activate(r);
  f.setBudget(3);
  assert.equal(slow.active, false); assert.equal(f.landing.size, 0);
  assert.ok(fast.active && near.active && air.active);
  f.setBudget(1);
  assert.deepEqual([...f.active], [air.id]); assert.equal(air.y, 1);
});
test('replaced flights coast to first contact, keep rendering and can rejoin the main pool', () => {
  const f = new RockField([{ x: 0, z: 0, r: .5 }, { x: 5, z: 0, r: .5 }], () => 0);
  const s = { x: 0, z: 0 }, [a, b] = f.rocks;
  a.y = 1; a.vx = 2; a.sy = .4; b.y = 1.5;
  f.activate(a); f.activate(b); f.setBudget(1);
  assert.equal(f.landing.has(b.id), true); assert.equal(b.y, 1.5);
  f.activate(b);
  assert.equal(f.active.has(b.id), true); assert.deepEqual([...f.landing], [a.id]);
  assert.equal(f.movingCount, 2); assert.equal(a.y, 1);
  const yaw = a.qy;
  f.step(dt, s);
  assert.equal(a.x, 2 * dt); assert.ok(a.y > .99 && a.y < 1); assert.notEqual(a.qy, yaw);
  assert.ok(f.takeDirty().includes(a.id));
  for (let i = 0; i < 450; i++) f.step(dt, s);
  assert.equal(f.movingCount, 0); assert.equal(a.y, a.r * .24); assert.ok(a.x > 2);
  f.takeDirty(); f.step(dt, s); assert.deepEqual(f.takeDirty(), []);
});
test('even a full airborne pool is bounded and does not turn the next pebble into a wall', () => {
  const f = new RockField(Array.from({ length: 21 }, (_, x) => ({ x, z: 0, r: .3 })), () => 0);
  f.setBudget(20);
  for (const r of f.rocks.slice(0, 20)) { r.y = 1; f.activate(r); }
  f.setBudget(1);
  const s = { ...createState(), x: 20, y: 1.06, z: 1.5, speed: 3 }, extra = f.rocks[20];
  assert.equal(f.resolveContact(s, extra, dt), true);
  assert.ok(extra.z < 0); assert.equal(s.speed, 3);
  assert.equal(f.active.size, 1); assert.equal(f.movingCount, 20);
  assert.ok(f.rocks.slice(0, 20).every(r => r.y === 1));
  for (let i = 0; i < 450; i++) f.step(dt, s);
  assert.equal(f.movingCount, 0);
});
test('a rock settles at its new position and no longer updates while sleeping', () => {
  const { s, f, r } = setup(.5); run(s, f, 2.5);
  s.speed = 0; s.x -= 10;
  for (let i = 0; i < 7 / dt; i++) f.step(dt, s);
  assert.equal(f.active.size, 0); assert.notEqual(r.z, 43); f.takeDirty();
  for (let i = 0; i < 90; i++) f.step(dt, s);
  assert.deepEqual(f.takeDirty(), []);
  s.x = r.x; s.z = r.z + r.r + 1.2; s.y = heightAt(s.x, s.z) + 1.06; s.speed = 3;
  const hits = f.hits; f.resolveContact(s, r, dt); assert.equal(f.hits, hits + 1);
});
test('backing away does not re-launch a rock; sizes have distinct responses', () => {
  const { s, f } = setup(.5); s.z = 44.6; s.speed = -2;
  f.resolveContact(s, f.rocks[0], dt); assert.equal(f.hits, 0);
  assert.equal(rockKind(.5), 'small'); assert.equal(rockKind(.9), 'medium'); assert.equal(rockKind(1.5), 'large');
});

test('a separating or co-moving rock receives no extra impact even after the cooldown', () => {
  const { s, f, r } = setup(.5); s.z = r.z + r.r + 1.2; s.speed = 3;
  for (const velocity of [-3, -5]) {
    r.vz = velocity; f.time += 1; const before = {...r};
    f.resolveContact(s, r, dt);
    assert.equal(f.hits, 0); assert.equal(r.vz, before.vz); assert.equal(r.vy, 0); assert.equal(r.sy, 0);
  }
});
test('centered hits have no arbitrary yaw spin, and glancing hits rotate in opposite directions', () => {
  function impact(x) {
    const f = new RockField([{x:0,z:0,r:.3}],()=>0), r=f.rocks[0];
    const s={...createState(),x,z:1.1,y:1.06,speed:5}; f.resolveContact(s,r,dt); return r;
  }
  assert.equal(impact(0).sy, 0);
  assert.ok(impact(-.6).sy * impact(.6).sy < 0);
  assert.ok(Math.abs(impact(-.6).sy) > .1);
  for(const x of [-.6,0,.6]) { const r=impact(x); assert.ok(Math.hypot(r.sx,r.sy,r.sz)<=3.5); }
});
test('free flight preserves angular momentum and uses a normalized continuous orientation', () => {
  const f=new RockField([{x:0,z:0,r:.3}],()=>0),r=f.rocks[0],s=createState();
  r.y=20; r.vx=2; r.sx=1; r.sy=.7; r.sz=-.4; f.activate(r);
  for(let i=0;i<90;i++) f.step(dt,s);
  assert.equal(r.vx,2); assert.equal(r.sx,1); assert.equal(r.sy,.7); assert.equal(r.sz,-.4);
  assert.ok(Math.abs(Math.hypot(r.qx,r.qy,r.qz,r.qw)-1)<1e-12);
  assert.ok(r.y>18); assert.ok(r.active, 'distance alone must not snap a flying rock to ground');
});
test('ground contact dissipates energy, reduces slip and settles with similar results across time steps', () => {
  function simulate(step) {
    const f=new RockField([{x:0,z:0,r:.5}],()=>0),r=f.rocks[0]; r.vx=3; f.activate(r);
    const radius=r.r*.65;
    const energy=()=>.5*(r.vx*r.vx+r.vz*r.vz+.4*radius*radius*(r.sx*r.sx+r.sy*r.sy+r.sz*r.sz));
    let previous=energy();
    for(let i=0;i<8/step;i++) {
      f.step(step,{x:0,z:0}); const current=energy(); assert.ok(current<=previous+1e-9); previous=current;
    }
    assert.equal(r.active,false); return r.x;
  }
  const fine=simulate(1/180), normal=simulate(1/90), coarse=simulate(1/60);
  assert.ok(Math.abs(fine-normal)<.05); assert.ok(Math.abs(fine-coarse)<.08);
});
test('a fast centered hit no longer causes multiple free-flight revolutions', () => {
  const f=new RockField([{x:0,z:0,r:.25}],()=>0),r=f.rocks[0],s={...createState(),x:0,z:1.45,y:1.06,speed:7.1};
  f.resolveContact(s,r,dt); let flightAngle=0;
  while(r.active && r.y>=.25*.24) {
    flightAngle+=Math.hypot(r.sx,r.sy,r.sz)*dt; f.step(dt,s);
    if(r.y===.25*.24)break;
  }
  assert.ok(flightAngle<Math.PI, 'a head-on impact should tumble less than half a turn in flight');
});
