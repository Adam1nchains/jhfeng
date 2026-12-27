import * as THREE from 'three';
import { BASE, TARGET, SIZE, heightAt } from './lunar-physics.js';

export const sites = [
  { ...TARGET, radius: 7, label: 'A' },
  { ...BASE, radius: 9, label: 'B' }
];

// One thin strip per stop. Sample both edges so a tilted site needs no floating disc.
export function siteRing(site) {
  const { x, z, radius } = site;
  const geometry = new THREE.RingGeometry(radius - .085, radius, 144).rotateX(-Math.PI / 2);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const sx = x + p.getX(i), sz = z + p.getZ(i);
    p.setXYZ(i, sx, heightAt(sx, sz) + .016, sz);
  }
  return geometry;
}

// Lift the end of the actual, smoothed sightline when crossing a crater lip.
export function clearTerrain(look, eye, ground = heightAt) {
  const dx = eye.x - look.x, dz = eye.z - look.z;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / .5));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, y = ground(look.x + t * dx, look.z + t * dz);
    const clearance = .28 + .82 * t ** 4;
    eye.y = Math.max(eye.y, look.y + (y + clearance - look.y) / t);
  }
}

// Leave room for the arrowhead inside the circular crop, including at all four corners.
export function mapScale(state) {
  return Math.min(240 / SIZE, 108 / Math.max(1, Math.hypot(state.x, state.z)));
}

export function createMap(canvas) {
  const ctx = canvas.getContext('2d'), bg = document.createElement('canvas');
  bg.width = bg.height = 240;
  const pen = bg.getContext('2d');
  for (let z = 0; z < 240; z += 2) for (let x = 0; x < 240; x += 2) {
    const h = heightAt((x - 120) * SIZE / 240, (z - 120) * SIZE / 240);
    pen.fillStyle = Math.abs(h - Math.round(h)) < .11 ? '#52615b' : `rgb(${22 + h * 1.2},${33 + h * 1.2},${36 + h * 1.2})`;
    pen.fillRect(x, z, 2, 2);
  }
  pen.strokeStyle = '#8ca49722';
  for (let i = 0; i <= 240; i += 40) {
    pen.beginPath(); pen.moveTo(i, 0); pen.lineTo(i, 240); pen.moveTo(0, i); pen.lineTo(240, i); pen.stroke();
  }
  return (state, mission) => {
    const scale = mapScale(state), size = SIZE * scale;
    ctx.fillStyle = '#111b20'; ctx.fillRect(0, 0, 240, 240);
    ctx.drawImage(bg, 120 - size / 2, 120 - size / 2, size, size);
    const sx = 120 + state.x * scale, sz = 120 + state.z * scale, site = sites[mission];
    ctx.font = '11px sans-serif';
    if (site) {
      const tx = 120 + site.x * scale, tz = 120 + site.z * scale;
      ctx.strokeStyle = '#dceaac66'; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(sx, sz); ctx.lineTo(tx, tz); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#deebaf'; ctx.beginPath(); ctx.arc(tx, tz, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillText(site.label, tx + 8, tz + 4);
    }
    if (sz > 26 || Math.abs(sx - 120) > 12) { ctx.fillStyle = '#bbcdbf'; ctx.fillText('N', 116, 16); }
    ctx.save(); ctx.translate(sx, sz); ctx.rotate(-state.yaw); ctx.fillStyle = '#f1f3e6';
    ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(0, 3); ctx.lineTo(-4, 5);
    ctx.closePath(); ctx.fill(); ctx.restore();
  };
}
