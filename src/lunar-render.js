import * as THREE from 'three';
import { contacts, WHEELS } from './lunar-physics.js';

const channels = ['x', 'y', 'z', 'pitch', 'roll', 'yaw', 'steer', 'wheelAngle'];
const pose = () => ({ suspension: new Float64Array(WHEELS.length) });

// All angles are continuous in the driving simulation. Keep both ends of the
// last fixed step so an interpolated render never writes to the simulation.
export class RoverView {
  constructor(state) {
    this.last = pose();
    this.current = pose();
    this.display = pose();
    this.reset(state);
  }
  capture(state) {
    const next = this.last;
    this.last = this.current;
    this.current = next;
    for (const k of channels) next[k] = state[k];
    const wheels = contacts(state);
    for (let i = 0; i < wheels.length; i++) next.suspension[i] = wheels[i].suspensionY;
  }
  reset(state) {
    this.capture(state);
    this.capture(state);
    this.sample(1);
  }
  sample(alpha) {
    const { last, current, display } = this;
    let changed = false;
    for (const k of channels) {
      const value = last[k] + (current[k] - last[k]) * alpha;
      if (Math.abs(value - display[k]) > 1e-7) changed = true;
      display[k] = value;
    }
    for (let i = 0; i < WHEELS.length; i++) {
      const value = last.suspension[i] + (current.suspension[i] - last.suspension[i]) * alpha;
      if (Math.abs(value - display.suspension[i]) > 1e-7) changed = true;
      display.suspension[i] = value;
    }
    return changed;
  }
}

// Keep one instanced draw. Only its prefix casts into the local sun map. The
// view camera still sees the entire field, including during photo composition.
export function rockShadowBatch(mesh, rocks, sun) {
  const size = rocks.length;
  const ids = Uint16Array.from(rocks, r => r.id), slots = ids.slice();
  const sphere = new THREE.Sphere();
  mesh.geometry.computeBoundingSphere();
  const bounds = mesh.geometry.boundingSphere;
  const radius = bounds.radius + bounds.center.length();
  const padding = 3;
  let casters = size, x = Infinity, z = Infinity, dirty = true;
  sun.shadow.camera.updateProjectionMatrix();
  mesh.onBeforeShadow = () => { mesh.count = casters; };
  mesh.onAfterShadow = () => { mesh.count = size; };

  function swap(a, b) {
    if (a === b) return;
    for (const attribute of [mesh.instanceMatrix, mesh.instanceColor]) {
      const { array, itemSize } = attribute;
      for (let k = 0; k < itemSize; k++) {
        const i = a * itemSize + k, j = b * itemSize + k, value = array[i];
        array[i] = array[j]; array[j] = value;
      }
      attribute.addUpdateRange(a * itemSize, itemSize);
      attribute.addUpdateRange(b * itemSize, itemSize);
      attribute.needsUpdate = true;
    }
    const id = ids[a];
    ids[a] = ids[b]; ids[b] = id;
    slots[ids[a]] = a; slots[id] = b;
  }

  function refresh() {
    // Fixed-size directional frustum translated with the rover. Padding covers
    // the distance between rebuilds. Moving rocks invalidate it immediately.
    const target = sun.target.position;
    if (!dirty && Math.hypot(target.x - x, target.z - z) < padding) return;
    x = target.x; z = target.z; dirty = false;
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
    sun.shadow.updateMatrices(sun);
    const frustum = sun.shadow.getFrustum();
    casters = 0;
    for (let i = 0; i < size; i++) {
      const r = rocks[ids[i]];
      sphere.center.set(r.x, r.y, r.z);
      sphere.radius = radius * r.r * Math.max(1, r.stretch * .7) + padding;
      if (frustum.intersectsSphere(sphere)) swap(i, casters++);
    }
  }
  return {
    slots, refresh,
    invalidate() { dirty = true; },
    get count() { return casters; }
  };
}
