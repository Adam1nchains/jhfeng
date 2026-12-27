import * as THREE from 'three';
import { SIZE, GRID, BASE, TARGET, heightAt, seededRandom } from './lunar-physics.js';
import { regolithTextures } from './lunar-visuals.js';

const stride = GRID + 1, step = SIZE / GRID;
const { clamp } = THREE.MathUtils;

function tint(colors, i, shade) {
  colors.setXYZ(i, shade, shade * .99, shade * .97);
}

function regolith(rng) {
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, GRID, GRID);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const normal = geo.attributes.normal;
  const colors = new THREE.BufferAttribute(new Float32Array(3 * pos.count), 3);
  colors.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    // Compare with a 5 m neighbourhood. Highlight crater lips and mute steep walls.
    const dx = Math.min(4, i % stride, GRID - i % stride);
    const dz = Math.min(4, Math.floor(i / stride), GRID - Math.floor(i / stride)) * stride;
    const mean = (pos.getY(i - dx) + pos.getY(i + dx) + pos.getY(i - dz) + pos.getY(i + dz)) * .25;
    const relief = clamp(pos.getY(i) - mean, -.9, .9);
    const slope = Math.sqrt(Math.max(0, 1 - normal.getY(i) ** 2));
    const tone = .09 * Math.sin(x * .075 + z * .04) + .04 * Math.cos(x * .3 - z * .2)
      + .05 * Math.sin(x * .17 + z * .085 + Math.sin(z * .32))
      + .024 * Math.cos(x * .32 - z * .17 + Math.sin(x * .38));
    // Consume exactly one sample per vertex so the existing pebble field stays put.
    tint(colors, i, .808 + tone + .21 * relief - .19 * slope + (rng() - .5) * .048);
  }
  geo.setAttribute('color', colors);
  return geo;
}

function distantRidges(ground, soilMap) {
  // Trace the actual square perimeter so even the corners join without cracks.
  const edge = ground.attributes.position, columns = GRID * 4;
  const radii = [260, 337, 450, 550, 621, 940];
  const count = columns * (radii.length + 1);
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const colors = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const indices = new Uint16Array(6 * columns * radii.length);
  const noise = seededRandom(638);
  const bands = [13, 29, 57, 101, 193, 457].map(n => Float32Array.from({ length: n }, () => noise() - .5));
  function rough(angle, octave) {
    const band = bands[octave], p = (angle / (Math.PI * 2) + 1) * band.length;
    const i = Math.floor(p);
    return THREE.MathUtils.lerp(band[i % band.length], band[(i + 1) % band.length], p - i);
  }

  for (let col = 0; col < columns; col++) {
    const t = col % GRID;
    const idx = col < GRID ? t : col < 2 * GRID ? GRID + t * stride
      : col < 3 * GRID ? edge.count - 1 - t : (GRID - t) * stride;
    const a = Math.atan2(edge.getZ(idx), edge.getX(idx));
    position.copyAt(col, edge, idx);
    // Match the average textured soil reflectance at the boundary.
    tint(colors, col, ground.attributes.color.getX(idx) * 1.53);
    for (let j = 0; j < radii.length; j++) {
      const d = radii[j], i = j * columns + col, next = j * columns + (col + 1) % columns;
      const b = a + .035 * Math.sin(d * .018 + a * 6) + .017 * Math.cos(d * .03 + a * 11);
      const outcrop = rough(b, 3) * 7 + rough(b, 4) * 4 + rough(b, 5) * 3;
      const profile = 18 + 8 * Math.sin(b * 9 + .7) + 6 * Math.cos(b * 17)
        + 19 * rough(b, 0) + 16 * rough(b, 1) + 12 * rough(b, 2) + outcrop;
      const near = Math.exp(-(((d - 337) / 125) ** 2));
      const far = Math.exp(-(((d - 621) / 156) ** 2));
      const h = -9 + Math.min(1, (d - 160) / 145) * (near * profile
        + far * (26 + profile * .72 + Math.sin(a * 12) * 12) + 3 * Math.sin(d * .031 + a * 6));
      position.setXYZ(i + columns, d * Math.cos(a), h, d * Math.sin(a));
      const shade = .55 + Math.min(.2, .25 * far) + .18 * noise() + .04 * outcrop;
      colors.setXYZ(i + columns, shade, shade, shade);
      indices.set([i, next, i + columns, next, next + columns, i + columns], 6 * i);
    }
  }
  const geo = new THREE.BufferGeometry();
  // Reuse the soil colour texture at a coarser scale on the horizon.
  const uv = new THREE.BufferAttribute(new Float32Array(count * 2), 2);
  for (let i = 0; i < count; i++) uv.setXY(i, position.getX(i) / 840, position.getZ(i) / 840);
  geo.setAttribute('uv', uv);
  geo.setAttribute('position', position);
  geo.setAttribute('color', colors);
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x9c9c9c, map: soilMap, vertexColors: true, roughness: 1 }));
}

export function createLandscape(scene, renderer, rng) {
  const textures = regolithTextures(renderer);
  const surface = new THREE.MeshStandardMaterial({
    color: 0xbfc0c0, roughness: 1, map: textures.map, normalMap: textures.normalMap,
    normalScale: new THREE.Vector2(.65, .65), vertexColors: true
  });
  const terrain = new THREE.Mesh(regolith(rng), surface);
  terrain.receiveShadow = true;
  scene.add(terrain, distantRidges(terrain.geometry, textures.map));
  return { surface, terrain, textures };
}

// Soft contact shading on the existing vertices also works with shadow maps off.
// Integer contributions let overlapping footprints move independently without drift.
function groundContacts(terrain, rocks) {
  const { color, position } = terrain.geometry.attributes;
  const base = Float32Array.from({ length: color.count }, (_, i) => color.getX(i));
  const coverage = new Uint16Array(color.count);
  const last = new Array(rocks.length);
  function shade(x, z, radius, opacity, moving = false) {
    const left = Math.max(0, Math.ceil((x - radius + SIZE / 2) / step));
    const right = Math.min(GRID, Math.floor((x + radius + SIZE / 2) / step));
    const top = Math.max(0, Math.ceil((z - radius + SIZE / 2) / step));
    const bottom = Math.min(GRID, Math.floor((z + radius + SIZE / 2) / step));
    if (left > right) return;
    for (let row = top; row <= bottom; row++) {
      for (let col = left; col <= right; col++) {
        const i = row * stride + col;
        const d2 = (position.getX(i) - x) ** 2 + (position.getZ(i) - z) ** 2;
        if (d2 >= radius ** 2) continue;
        const falloff = (1 - d2 / radius ** 2) ** 2;
        coverage[i] += Math.sign(opacity) * Math.round(Math.abs(opacity) * 255 * falloff);
        tint(color, i, base[i] * (1 - Math.min(.65, coverage[i] / 255)));
      }
      // WebGLAttributes merges these and clears them only after the GPU upload.
      if (moving) color.addUpdateRange((row * stride + left) * 3, (right - left + 1) * 3);
    }
  }

  shade(BASE.x, BASE.z, 4, .31);
  for (const x of [-2.6, 2.6]) for (const z of [-2.6, 2.6]) shade(BASE.x + x, BASE.z + z, 1.6, .44);
  shade(TARGET.x, TARGET.z, 2, .48);
  for (const r of rocks) {
    // Sub-metre pebbles are too small to resolve on the 1.43 m grid.
    if (r.kind === 'small') continue;
    const radius = 1.55 * r.r + .4;
    last[r.id] = { x: r.x, z: r.z, radius };
    shade(r.x, r.z, radius, .52);
  }
  color.needsUpdate = true;

  return function syncGround(dirty) {
    let changed = false;
    for (const id of dirty) {
      const old = last[id], r = rocks[id];
      if (!old || (r.x === old.x && r.z === old.z)) continue;
      if (r.active && Math.abs(r.x - old.x) + Math.abs(r.z - old.z) < .025) continue;
      shade(old.x, old.z, old.radius, -.52, true);
      shade(r.x, r.z, old.radius, .52, true);
      old.x = r.x; old.z = r.z;
      changed = true;
    }
    if (changed) color.needsUpdate = true;
  };
}

export function styleRocks(rockMesh, rockField, terrain) {
  const random = seededRandom(1053), color = new THREE.Color();
  for (const r of rockField.rocks) {
    const value = .74 + .48 * random(), warmth = .095 * (random() - .28);
    rockMesh.setColorAt(r.id, color.setRGB(value + warmth, value, value - warmth));
  }
  if (rockMesh.instanceColor) rockMesh.instanceColor.needsUpdate = true;
  return groundContacts(terrain, rockField.rocks);
}
