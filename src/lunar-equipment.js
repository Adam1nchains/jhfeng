import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { panelTexture, foilTexture, batchParts } from './lunar-visuals.js';
import { WHEEL_RADIUS, WHEEL_WIDTH, TREAD_WIDTH, GROUSERS } from './lunar-constants.js';

// Keep the suspension independent, but bake all stationary detailing into the
// same material batches as the main body. Tint trim and dust at the vertices.
export function createEquipment({ scene, WHEELS, BASE, TARGET, heightAt }) {
  const ivory = new THREE.MeshStandardMaterial({ color: 0xcdd0c6, metalness: .45, roughness: .42, vertexColors: true });
  const gold = new THREE.MeshStandardMaterial({ color: 0xb99a58, metalness: .8, roughness: .43, bumpMap: foilTexture(), bumpScale: .055 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x22292d, metalness: .5, roughness: .52 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x444946, metalness: .7, roughness: .67 });
  const panel = new THREE.MeshStandardMaterial({ color: 0xa4beef, map: panelTexture(), metalness: .3, roughness: .4, envMapIntensity: .35 });
  const lens = new THREE.MeshStandardMaterial({ color: 0x142c31, metalness: .45, roughness: .18 });
  const light = new THREE.MeshStandardMaterial({ color: 0xdcefb6, emissive: 0xb2cc72, emissiveIntensity: 1.5 });

  const up = new THREE.Vector3(0, 1, 0);
  function part(group, geometry, material, x, y, z, tint = 1) {
    if (material === ivory) {
      const colors = new Float32Array(geometry.attributes.position.count * 3);
      geometry.setAttribute('color', new THREE.BufferAttribute(colors.fill(tint), 3));
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
  function box(group, x, y, z, width, height, depth, material = ivory, tint = 1, bevel = 0) {
    const shape = bevel ? mergeVertices(new RoundedBoxGeometry(width, height, depth, 1, bevel))
      : new THREE.BoxGeometry(width, height, depth);
    return part(group, shape, material, x, y, z, tint);
  }
  function cylinder(group, x, y, z, radius, height, material, sides = 12, tint = 1) {
    return part(group, new THREE.CylinderGeometry(radius, radius, height, sides), material, x, y, z, tint);
  }
  function rod(group, a, b, radius, material = ivory, tint = 1) {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b);
    const delta = to.clone().sub(from), center = from.lerp(to, .5);
    const mesh = cylinder(group, center.x, center.y, center.z, radius, delta.length(), material, 8, tint);
    mesh.quaternion.setFromUnitVectors(up, delta.normalize());
    return mesh;
  }
  function cable(group, points, radius) {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
    part(group, new THREE.TubeGeometry(curve, 10, radius, 5), dark, 0, 0, 0);
  }
  function station(pos) {
    const group = new THREE.Group();
    group.position.set(pos.x, heightAt(pos.x, pos.z), pos.z);
    scene.add(group);
    return group;
  }
  // Both rings of each skid follow the local slope. For the rigid beacon
  // housing only the lower skirt follows the ground, so the top stays level.
  function foot(group, x, z, r, height, material, housing = false) {
    const ground = (u, v) => heightAt(group.position.x + u, group.position.z + v) - group.position.y;
    const pad = new THREE.CylinderGeometry(r * .7, r, height, housing ? 8 : 12);
    const vertices = pad.attributes.position;
    for (let i = 0; i < vertices.count; i++) {
      const h = ground(x + vertices.getX(i), z + vertices.getZ(i));
      vertices.setY(i, vertices.getY(i) < 0 ? h - .004 : height + (housing ? 0 : h));
    }
    pad.computeVertexNormals();
    part(group, pad, material, x, 0, z);
    return [x, ground(x, z) + height - .012, z];
  }

  const rover = new THREE.Group();
  rover.rotation.order = 'YXZ';
  scene.add(rover);
  box(rover, 0, 0, 0, 1.52, .48, 2.62, gold, 1, .065);
  box(rover, 0, .29, 0, 1.64, .12, 2.72, ivory, 1, .032);
  box(rover, 0, -.28, .25, 1.24, .18, 1.75, dark);
  box(rover, 0, -.204, 0, 1.54, .07, 2.64, ivory, .54);

  // Rear electronics bay and the two mounting rails under the array.
  box(rover, 0, .055, 1.314, .76, .306, .055, ivory, .83, .028);
  box(rover, 0, .065, 1.348, .57, .19, .022, dark);
  for (let j = -1; j <= 1; j++) box(rover, 0, .065 + j * .053, 1.362, .53, .018, .025, ivory, .46);
  for (const side of [-1, 1]) {
    box(rover, side * .55, .43, .53, .09, .20, 1.16, dark);
    box(rover, side * .7, .01, 1.3, .07, .456, .065, ivory, .8);
    for (const z of [-1.22, -.23, .23, 1.22]) box(rover, side * .758, 0, z, .036, .462, .056, ivory, .72);
    for (const y of [-.104, .146]) cylinder(rover, side * .70, y, 1.335, .026, .02, dark, 6).rotation.x = Math.PI / 2;
    cable(rover, [[side * .34, .025, 1.337], [side * .49, -.021, 1.412],
      [side * .57, .16, 1.384], [side * .54, .33, 1.31]], .017);
    box(rover, side * .545, .308, 1.364, .16, .068, .016, dark);
    box(rover, side * .545, .308, 1.374, .092, .034, .012, light);
    box(rover, side * .59, .1, -1.34, .21, .10, .08, light);
  }
  box(rover, 0, .56, .53, 1.48, .1, 1.44, ivory, .87);
  box(rover, 0, .617, .535, 1.423, .015, 1.314, panel);
  box(rover, 0, .626, .535, .014, .006, 1.313);
  box(rover, 0, .585, -.83, .73, .47, .57, ivory, 1, .05);
  box(rover, 0, .584, -.546, .52, .15, .029, dark);
  for (let i = -2; i <= 2; i++) box(rover, i * .115, .82, -.83, .028, .023, .39, ivory, .6);

  // Pan / tilt joint, twin camera barrels and a service loop behind the mast.
  cylinder(rover, .45, .41, -.66, .11, .12, dark);
  cylinder(rover, .45, 1.11, -.66, .064, 1.36, ivory);
  for (const y of [.95, 1.54]) cylinder(rover, .45, y, -.66, .079, .045, dark);
  cylinder(rover, .45, 1.684, -.66, .135, .117, gold);
  cylinder(rover, .45, 1.74, -.66, .148, .055, dark);
  box(rover, .40, 1.89, -.71, .75, .32, .35, ivory, 1, .047);
  box(rover, .40, 1.91, -.535, .51, .17, .024, ivory, .45);
  for (const y of [1.866, 1.918, 1.97]) box(rover, .40, y, -.517, .412, .02, .018);
  for (const x of [.18, .62]) {
    cylinder(rover, x, 1.89, -.916, .129, .113, dark, 16).rotation.x = Math.PI / 2;
    cylinder(rover, x, 1.89, -.975, .096, .015, lens, 16).rotation.x = Math.PI / 2;
  }
  cable(rover, [[.45, .465, -.64], [.515, .79, -.60], [.515, 1.54, -.59],
    [.588, 1.68, -.42], [.65, 1.86, -.53]], .014);

  // Keep both antenna bases on exposed deck, apart from the solar cells.
  box(rover, -.775, .39, 1.28, .09, .08, .10, ivory);
  cylinder(rover, -.775, .48, 1.28, .044, .11, gold);
  cylinder(rover, -.775, 1.026, 1.28, .022, 1.15, dark, 8);
  part(rover, new THREE.SphereGeometry(.045, 8, 6), light, -.775, 1.6, 1.28);
  box(rover, -.67, .395, -.83, .20, .09, .24);
  const dishAxis = new THREE.Vector3(-Math.sin(.5), Math.cos(.5), 0);
  const dishOrigin = new THREE.Vector3(-.74, 1.03, -.83);
  rod(rover, [-.67, .395, -.83], dishOrigin.toArray(), .055, dark);
  const bowl = [[0, -.02], [.128, .005], [.25, .072], [.25, .092], [.128, .025], [0, 0]];
  const reflector = new THREE.LatheGeometry(bowl.map(([r, y]) => new THREE.Vector2(r, y)), 20);
  part(rover, reflector, ivory, ...dishOrigin.toArray()).quaternion.setFromUnitVectors(up, dishAxis);
  const feed = dishOrigin.clone().addScaledVector(dishAxis, .225);
  rod(rover, dishOrigin.toArray(), feed.toArray(), .014, dark);
  cylinder(rover, feed.x, feed.y, feed.z, .029, .055, gold, 8).quaternion.setFromUnitVectors(up, dishAxis);
  rod(rover, [-.45, -.05, -1.15], [-.57, -.18, -1.9], .05);
  rod(rover, [-.57, -.18, -1.9], [-.22, -.30, -2.05], .045);
  box(rover, -.19, -.32, -2.04, .25, .14, .18, dark);

  const wheelGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_WIDTH, 24).rotateZ(Math.PI / 2);
  const wheels = WHEELS.map(p => {
    const assembly = new THREE.Group();
    assembly.position.set(p.x, -.60, p.z);
    rover.add(assembly);
    const wheel = new THREE.Group(), side = Math.sign(p.x);
    assembly.add(wheel);
    part(wheel, wheelGeo, rubber, 0, 0, 0);
    cylinder(wheel, 0, 0, 0, .26, .335, ivory, 16, .54).rotation.z = Math.PI / 2;
    cylinder(wheel, side * .175, 0, 0, .177, .025, rubber).rotation.z = Math.PI / 2;
    cylinder(wheel, side * .193, 0, 0, .077, .056, ivory, 8).rotation.z = Math.PI / 2;
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      box(wheel, side * .19, Math.sin(a) * .124, Math.cos(a) * .124, .021, .036, .113, ivory, .77).rotation.x = -a;
    }
    for (let i = 0; i < GROUSERS; i++) {
      const a = i * Math.PI * 2 / GROUSERS, radius = WHEEL_RADIUS - .005;
      box(wheel, 0, Math.sin(a) * radius, Math.cos(a) * radius, TREAD_WIDTH, .033, .055, ivory, .55).rotation.x = -a;
    }
    batchParts(wheel);
    const arm = rod(rover, [side * .62, -.13, p.z - .22], [p.x, -.60, p.z], .065, dark);
    return { assembly, wheel, arm, p };
  });
  batchParts(rover, new Set(wheels.map(w => w.arm)));

  const lander = station(BASE);
  part(lander, new THREE.CylinderGeometry(1.65, 1.85, 1.4, 8), gold, 0, 2.2, 0);
  cylinder(lander, 0, 1.54, 0, 1.88, .14, dark, 8);
  cylinder(lander, 0, 2.864, 0, 1.70, .13, ivory, 8);
  part(lander, new THREE.CylinderGeometry(.46, .86, .82, 12), dark, 0, 1.1, 0);
  cylinder(lander, 0, .703, 0, .88, .079, ivory, 12, .54);
  box(lander, 0, 3.05, 0, 2.2, .4, 2.1, ivory, 1, .084);
  for (const side of [-1, 1]) {
    const x = 3 * side;
    box(lander, x, 3.08, 0, 3.4, .09, 2.1, panel);
    for (const z of [-1.05, 1.05]) box(lander, x, 3.08, z, 3.42, .1, .046);
    for (const u of [1.3, 3, 4.7]) box(lander, side * u, 3.08, 0, .054, .103, 2.1);
    for (const z of [-.74, .74]) rod(lander, [0, 2.35, z], [x, 3.05, z], .05);
    box(lander, 0, 2.18, 1.68 * side, .96, .61, .115);
    for (let j = -1; j <= 1; j++) box(lander, 0, 2.18 + .135 * j, 1.745 * side, .72, .065, .034, dark);
    for (const sign of [-1, 1]) {
      const toe = foot(lander, side * 2.6, sign * 2.6, .48, .125, dark);
      const root = [side * 1.05, 2.58, sign * 1.05];
      const joint = root.map((n, i) => .24 * n + .76 * toe[i]);
      rod(lander, root, toe, .085);
      rod(lander, root, joint, .116, ivory, .65);
      rod(lander, joint, toe, .095, gold);
      rod(lander, [side * 1.64, 1.58, sign * .42], joint, .048);
      rod(lander, [side * .42, 1.58, sign * 1.64], joint, .048);
    }
  }
  cylinder(lander, 0, 3.43, 0, .58, .43, gold, 8);
  cylinder(lander, 0, 3.65, 0, .61, .085, dark, 8);
  rod(lander, [0, 3.2, 0], [0, 5.2, 0], .05);
  part(lander, new THREE.SphereGeometry(.12, 12, 8), light, 0, 5.25, 0);

  const beacon = station(TARGET);
  foot(beacon, 0, 0, .8, .5, gold, true);
  cylinder(beacon, 0, .484, 0, .584, .068, ivory, 8, .58);
  rod(beacon, [0, .4, 0], [0, 3.2, 0], .055);
  cylinder(beacon, 0, 1.5, 0, .091, .135, gold, 8);
  box(beacon, 0, 3.28, 0, .45, .30, .45, light, 1, .055);
  for (let i = 0; i < 3; i++) {
    const angle = i * Math.PI * 2 / 3;
    const toe = foot(beacon, Math.sin(angle) * 1.25, Math.cos(angle) * 1.25, .127, .06, ivory);
    rod(beacon, [0, 1.5, 0], toe, .035);
  }
  box(beacon, .58, 2.55, 0, 1.1, .6, .018);
  for (const y of [2.25, 2.85]) box(beacon, .58, y, 0, 1.12, .04, .04, ivory, .54);
  batchParts(lander);
  batchParts(beacon);
  return { rover, wheels, lander, beacon };
}
