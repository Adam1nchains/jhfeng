import { GRAVITY, ROVER_RADIUS } from './lunar-constants.js';

const MAX_MOVING = 20;

// Animate the original obstacle instances, keeping their initial placement and shape.
export function rockKind(radius) { return radius <= .65 ? 'small' : radius <= 1.10 ? 'medium' : 'large'; }

function initialOrientation(yaw) {
  const c1 = Math.cos(.15 / 2), s1 = Math.sin(.15 / 2), c2 = Math.cos(yaw / 2), s2 = Math.sin(yaw / 2), c3 = Math.cos(.12 / 2), s3 = Math.sin(.12 / 2);
  return { qx: s1 * c2 * c3 + c1 * s2 * s3, qy: c1 * s2 * c3 - s1 * c2 * s3, qz: c1 * c2 * s3 + s1 * s2 * c3, qw: c1 * c2 * c3 - s1 * s2 * s3 };
}
function rotateRock(r, dt) {
  const speed = Math.hypot(r.sx, r.sy, r.sz);
  if (speed < 1e-9) return;
  const scale = Math.sin(speed * dt / 2) / speed, w = Math.cos(speed * dt / 2);
  const x = r.sx * scale, y = r.sy * scale, z = r.sz * scale;
  const qx = w * r.qx + x * r.qw + y * r.qz - z * r.qy;
  const qy = w * r.qy - x * r.qz + y * r.qw + z * r.qx;
  const qz = w * r.qz + x * r.qy - y * r.qx + z * r.qw;
  const qw = w * r.qw - x * r.qx - y * r.qy - z * r.qz;
  const length = Math.hypot(qx, qy, qz, qw);
  r.qx = qx / length; r.qy = qy / length; r.qz = qz / length; r.qw = qw / length;
}

function advanceRock(r, dt) {
  r.age += dt; r.vy -= GRAVITY * dt;
  r.x += r.vx * dt; r.y += r.vy * dt; r.z += r.vz * dt;
  rotateRock(r, dt);
}

export class RockField {
  constructor(rocks, heightAt) {
    this.heightAt = heightAt; this.active = new Set(); this.dirty = new Set(); this.limit = 12;
    this.landing = new Set(); this.roverX = 0; this.roverZ = 0;
    this.time = 0; this.hits = 0; this.peak = 0;
    this.rocks = rocks.map((r, id) => ({ ...r, ...initialOrientation(r.rotation || 0), id, kind: rockKind(r.r),
      y: heightAt(r.x, r.z) + r.r * .24, rx: .15, ry: r.rotation || 0, rz: .12,
      vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0, age: 0, restTime: 0, lastHit: -10, active: false }));
  }
  sleep(r) {
    r.y = this.heightAt(r.x, r.z) + r.r * .24;
    r.vx = r.vy = r.vz = r.sx = r.sy = r.sz = 0;
    if (r.kind === 'large') { r.rx = .15; r.rz = .12; }
    r.active = false; this.active.delete(r.id); this.landing.delete(r.id); this.dirty.add(r.id);
  }
  get movingCount() { return this.active.size + this.landing.size; }
  someMoving(test) {
    for (const id of this.active) if (test(this.rocks[id])) return true;
    for (const id of this.landing) if (test(this.rocks[id])) return true;
    return false;
  }
  releaseSlot(allowLanding) {
    // Preserve nearby movement. A launch still at ground height counts as flight.
    let chosen, grounded = false, best = -1;
    for (const id of this.active) {
      const r = this.rocks[id];
      const onGround = r.vy <= 0 && r.y <= this.heightAt(r.x, r.z) + r.r * .24;
      if (!onGround && (grounded || !allowLanding)) continue;
      const distance = Math.hypot(r.x - this.roverX, r.z - this.roverZ);
      const score = (1 + distance) / (1 + Math.hypot(r.vx, r.vy, r.vz));
      if (onGround === grounded && score <= best) continue;
      chosen = r; grounded = onGround; best = score;
    }
    if (!chosen) return false;
    if (grounded) this.sleep(chosen);
    else {
      this.active.delete(chosen.id);
      this.landing.add(chosen.id);
    }
    return true;
  }
  setBudget(limit) {
    this.limit = Math.max(1, Math.min(MAX_MOVING, Math.floor(limit)));
    while (this.active.size > this.limit) this.releaseSlot(true);
  }
  activate(r) {
    if (this.active.has(r.id)) return true;
    this.landing.delete(r.id);
    if (this.active.size >= this.limit || this.movingCount >= MAX_MOVING) {
      if (!this.releaseSlot(this.movingCount < MAX_MOVING)) return false;
    }
    r.active = true; r.age = r.restTime = 0; this.active.add(r.id);
    this.peak = Math.max(this.peak, this.active.size);
    return true;
  }
  resolveContact(rover, rock, dt) {
    // Fixed landmarks remain immovable; every original rock has a size response.
    if (!rock.kind) return false;
    if (rock.active && rock.y - this.heightAt(rock.x, rock.z) > 1.6) return true;
    const dx = rock.x - rover.x, dz = rock.z - rover.z, d = Math.hypot(dx, dz), reach = rock.r + ROVER_RADIUS;
    if (d >= reach) return true;
    this.roverX = rover.x; this.roverZ = rover.z;
    const ground = this.heightAt(rock.x, rock.z);
    if (rover.y - ground > 2.5 + rock.r) return true;
    const sign = Math.sign(rover.speed) || 1, fx = -Math.sin(rover.yaw) * sign, fz = -Math.cos(rover.yaw) * sign;
    const nx = d > .001 ? dx / d : fx, nz = d > .001 ? dz / d : fz;
    const speed = Math.abs(rover.speed), drivingInto = speed * (fx * nx + fz * nz);
    const relativeX = fx * speed - rock.vx, relativeZ = fz * speed - rock.vz;
    const approach = relativeX * nx + relativeZ * nz;
    if (rock.kind === 'large') {
      // Resolve penetration fully; only a real impact can overcome static friction.
      // Sustained throttle at rest cannot repeatedly pump a boulder down the road.
      rover.x -= nx * (reach - d); rover.z -= nz * (reach - d);
      if (drivingInto <= .02) return true;
      if (drivingInto > speed * .5) rover.collision = true;
      rover.speed *= Math.max(.08, 1 - .92 * drivingInto / speed);
      if (approach < .35 || this.time - rock.lastHit < .65) return true;
      if (!this.activate(rock)) return true;
      const mobility = Math.min(1, (1.1 / rock.r) ** 3);
      const kick = Math.min(1.2, approach * .35) * mobility;
      rock.vx = nx * kick; rock.vz = nz * kick;
      const tilt = Math.min(.7, approach * .22) * mobility;
      rock.sx = -nz * tilt; rock.sz = nx * tilt;
      rock.lastHit = this.time; rock.age = 0; this.hits++;
      this.dirty.add(rock.id);
      return true;
    }
    // Allow backing away without repeatedly re-launching the same object.
    if (approach <= .02) return true;
    const small = rock.kind === 'small', mobility = small ? 1 : .38;
    const overlap = reach - d;
    rock.x += nx * overlap * mobility; rock.z += nz * overlap * mobility;
    if (!small) {
      rover.x -= nx * overlap * (1 - mobility); rover.z -= nz * overlap * (1 - mobility);
      rover.speed *= Math.exp(-2.4 * dt);
    }
    this.dirty.add(rock.id);
    const cooling = this.time - rock.lastHit < .32;
    if (cooling && rock.active) return true;
    // Even if all 20 slots are airborne the wheel still shoves the next stone.
    if (cooling || !this.activate(rock)) {
      rock.y = this.heightAt(rock.x, rock.z) + rock.r * .24;
      return true;
    }
    rock.lastHit = this.time; rock.age = 0; this.hits++;
    const massFactor = small ? 1 - (rock.r - .25) * .75 : .22;
    // Apply only the closing velocity, never reset a moving rock to a canned kick.
    const kick = Math.min(4.2, approach * .85) * massFactor;
    rock.vx += nx * kick; rock.vz += nz * kick;
    if (rock.y <= ground + rock.r * .24 + .025 && approach > .35)
      rock.vy = Math.max(rock.vy, small ? Math.min(1.05, .35 + approach * .2) * massFactor : Math.min(.17, approach * .025));
    // A low wheel contact supplies modest pitch; a glancing contact supplies yaw.
    // Rotation depends on contact direction and size, not the rock's array index.
    const radius = Math.max(.2, rock.r), lever = small ? .12 : .07;
    rock.sx += nz * kick * lever / radius; rock.sz -= nx * kick * lever / radius;
    rock.sy += (nx * relativeZ - nz * relativeX) * massFactor * .10 / radius;
    const angularSpeed = Math.hypot(rock.sx, rock.sy, rock.sz), angularLimit = small ? 3.5 : 1.2;
    if (angularSpeed > angularLimit) { const scale = angularLimit / angularSpeed; rock.sx *= scale; rock.sy *= scale; rock.sz *= scale; }
    rock.restTime = 0;
    if (small) { rover.speed *= .97; rover.vy = Math.min(.3, rover.vy + Math.min(.12, speed * .025)); }
    return true;
  }
  step(dt, rover) {
    this.time += dt; this.roverX = rover.x; this.roverZ = rover.z;
    // Overflow flights retain momentum to first contact, without bounce or rolling.
    for (const id of this.landing) {
      const r = this.rocks[id];
      advanceRock(r, dt);
      if (r.y <= this.heightAt(r.x, r.z) + r.r * .24) this.sleep(r);
      else this.dirty.add(id);
    }
    for (const id of this.active) {
      const heavy = this.rocks[id];
      if (heavy.kind === 'large') {
        heavy.age += dt;
        heavy.x += heavy.vx * dt; heavy.z += heavy.vz * dt;
        heavy.y = this.heightAt(heavy.x, heavy.z) + heavy.r * .24;
        heavy.vx *= Math.exp(-5 * dt); heavy.vz *= Math.exp(-5 * dt);
        // A damped rocking response settles without lifting the entire boulder.
        heavy.sx += (-28 * (heavy.rx - .15) - 9 * heavy.sx) * dt;
        heavy.sz += (-28 * (heavy.rz - .12) - 9 * heavy.sz) * dt;
        heavy.rx += heavy.sx * dt; heavy.rz += heavy.sz * dt;
        if (heavy.age > 3 || (Math.hypot(heavy.vx, heavy.vz, heavy.sx, heavy.sz) < .003 &&
          Math.hypot(heavy.rx - .15, heavy.rz - .12) < .001)) this.sleep(heavy);
        else this.dirty.add(id);
        continue;
      }
      const r = this.rocks[id];
      advanceRock(r, dt);
      const floor = this.heightAt(r.x, r.z) + r.r * .24;
      if (r.y <= floor) {
        const impact = Math.max(0, -r.vy), bounce = impact > .55 && r.kind === 'small' ? .16 : 0;
        r.y = floor; r.vy = impact * bounce;
        const radius = Math.max(.15, r.r * .65), inertiaRatio = .4;
        // Coulomb friction removes contact slip and transfers some of it into rolling.
        // Contact velocity is v + omega x (0, -radius, 0).
        const slipX = r.vx + r.sz * radius, slipZ = r.vz - r.sx * radius;
        const slip = Math.hypot(slipX, slipZ);
        if (slip > 1e-8) {
          const delta = Math.min(slip / (1 + 1 / inertiaRatio), .65 * ((1 + bounce) * impact));
          const dx = slipX / slip * delta, dz = slipZ / slip * delta;
          r.vx -= dx; r.vz -= dz; r.sx += dz / (inertiaRatio * radius); r.sz -= dx / (inertiaRatio * radius);
        }
        if (!bounce) {
          // Resolve downhill gravity while moving; low-speed static friction holds rest.
          const gx = (this.heightAt(r.x + .1, r.z) - this.heightAt(r.x - .1, r.z)) / .2;
          const gz = (this.heightAt(r.x, r.z + .1) - this.heightAt(r.x, r.z - .1)) / .2;
          if (Math.hypot(r.vx, r.vz) > .06 || Math.hypot(gx, gz) > .65) {
            const gravity = GRAVITY * dt / (1 + gx * gx + gz * gz);
            r.vx -= gx * gravity; r.vz -= gz * gravity;
          }
          // Time-based rolling resistance, only while in contact with the ground.
          const speed = Math.hypot(r.vx, r.vz);
          const rolling = speed > 1e-8 ? Math.max(0, 1 - .18 * GRAVITY * dt / speed) : 0;
          const resistance = rolling * Math.exp(-(r.kind === 'small' ? 1.8 : 2.8) * dt);
          r.vx *= resistance; r.vz *= resistance; r.sx *= resistance; r.sz *= resistance;
          r.sy *= Math.exp(-5 * dt);
        }
        if (Math.hypot(r.vx, r.vz) < .07 && Math.hypot(r.sx, r.sy, r.sz) < .18 && !bounce) r.restTime += dt;
        else r.restTime = 0;
        if (r.restTime > .2) { this.sleep(r); continue; }
        if (r.age > 12 || Math.hypot(r.x - rover.x, r.z - rover.z) > 32) { this.sleep(r); continue; }
      } else r.restTime = 0;
      this.dirty.add(id);
    }
  }
  takeDirty() { const ids = [...this.dirty]; this.dirty.clear(); return ids; }
}
