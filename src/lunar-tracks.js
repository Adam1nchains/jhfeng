import * as THREE from 'three';
import { seededRandom, WHEELS } from './lunar-physics.js';

const CAPACITY = 1800, WIDTH = .36;
// Two tread bars per strip, matching the 16 grousers on a 44 cm radius wheel.
const LENGTH = 2 * (2 * Math.PI * .44 / 16);
const AXLE = Math.max(...WHEELS.map(p => Math.abs(p.z)));

function treadTexture() {
  const size = 96, pixels = new Uint8Array(size * size * 4), random = seededRandom(681);
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
    const i = (row * size + col) * 4, side = Math.abs((col + .5) * 2 / size - 1);
    const edge = Math.min(1, Math.max(0, (1 - side) * 9 + random() * .28 - .15));
    const phase = (row + side * 4 + random() * 2) % (size / 2);
    const bar = phase >= 14 && phase < 29, lip = phase >= 29 && phase < 34;
    const value = (lip ? 200 : 18) + random() * 23;
    pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
    pixels[i + 3] = edge * (bar ? 200 : lip ? 30 : 69) * (.6 + .4 * random());
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter; texture.anisotropy = 4; texture.needsUpdate = true;
  return texture;
}

export function createTracks(scene, heightAt) {
  const material = new THREE.MeshBasicMaterial({
    map: treadTexture(), transparent: true, opacity: .52, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -1
  });
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, CAPACITY);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0; mesh.frustumCulled = false; scene.add(mesh);
  const paths = WHEELS.filter(p => p.z === 0).map(p => ({ side: p.x, ready: false, x: 0, y: 0, z: 0 }));
  const matrix = new THREE.Matrix4();
  let next = 0, direction = 0;

  // Skip aligned strips on a retraced path. Crossings at an angle are still visible.
  function retraced(x, z, ux, uz) {
    const a = mesh.instanceMatrix.array;
    for (let i = 0; i < mesh.count * 16; i += 16) {
      const dx = x - a[i + 12], dz = z - a[i + 14];
      if (dx * dx + dz * dz < .23 * .23 && Math.abs(dx * uz - dz * ux) < .1 &&
          Math.abs(a[i] * uz - a[i + 2] * ux) > WIDTH * .92) return true;
    }
    return false;
  }

  function stamp(start, x, y, z) {
    const dx = x - start.x, dz = z - start.z, horizontal = Math.hypot(dx, dz);
    const ux = dx / horizontal, uz = dz / horizontal;
    const cx = (start.x + x) / 2, cz = (start.z + z) / 2;
    if (retraced(cx, cz, ux, uz)) return;
    // Fit the terrain at the center, corners and edge midpoints. A slight
    // length overlap closes the outside seam on bends without widening the rut.
    const wx = -uz * WIDTH, wz = ux * WIDTH;
    const left = heightAt(cx - wx / 2, cz - wz / 2), right = heightAt(cx + wx / 2, cz + wz / 2);
    const startL = heightAt(start.x - wx / 2, start.z - wz / 2), startR = heightAt(start.x + wx / 2, start.z + wz / 2);
    const endL = heightAt(x - wx / 2, z - wz / 2), endR = heightAt(x + wx / 2, z + wz / 2);
    const across = (right - left + startR - startL + endR - endL) / 3;
    const along = (y - start.y + endR - startR + endL - startL) / 3;
    const cy = Math.max(
      heightAt(cx, cz), left + across / 2, right - across / 2, start.y + along / 2, y - along / 2,
      startL + (across + along) / 2, startR + (along - across) / 2,
      endL + (across - along) / 2, endR - (across + along) / 2
    ) + .005;
    const seam = 1.035;
    matrix.set(
      wx, dx * seam, 0, cx,
      across, along * seam, 1, cy,
      wz, dz * seam, 0, cz,
      0, 0, 0, 1
    );
    mesh.setMatrixAt(next, matrix);
    mesh.instanceMatrix.addUpdateRange(next * 16, 16);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = Math.min(CAPACITY, mesh.count + 1);
    next = (next + 1) % CAPACITY;
  }

  function reset() {
    direction = 0;
    for (const p of paths) p.ready = false;
  }
  function markTracks(s) {
    if (!s.speed) return;
    const travel = Math.sign(s.speed);
    if (travel !== direction) { reset(); direction = travel; }
    const sin = Math.sin(s.yaw), cos = Math.cos(s.yaw), axle = direction * AXLE;
    const rollHeight = Math.sin(s.roll) * Math.cos(s.pitch), pitchHeight = Math.sin(s.pitch);
    for (const p of paths) {
      const x = s.x + p.side * cos + axle * sin, z = s.z - p.side * sin + axle * cos;
      const y = heightAt(x, z);
      // Do not paint while even a fully extended suspension cannot reach the surface.
      if (s.y + p.side * rollHeight - axle * pitchHeight - y > 1.46) { p.ready = false; continue; }
      const length = Math.hypot(x - p.x, y - p.y, z - p.z);
      if (!p.ready || length > LENGTH + .32) {
        p.ready = true; p.x = x; p.y = y; p.z = z;
      } else if (length >= LENGTH) {
        const f = LENGTH / length;
        const endX = p.x + (x - p.x) * f, endZ = p.z + (z - p.z) * f;
        const endY = heightAt(endX, endZ);
        stamp(p, endX, endY, endZ);
        p.x = endX; p.y = endY; p.z = endZ;
      }
    }
  }
  return { markTracks, reset, mesh };
}
