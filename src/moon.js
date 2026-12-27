import * as THREE from 'three';
import { START, BASE, TARGET, ROCKS, WHEELS, heightAt, seededRandom, createState, createCollisionWorld, stepDrive } from './lunar-physics.js';
import { outdoorReflections, createRockGeometry, finishModel } from './lunar-visuals.js';
import { createEquipment } from './lunar-equipment.js';
import { createLandscape, styleRocks } from './lunar-landscape.js';
import { createTracks } from './lunar-tracks.js';
import { sites, siteRing, clearTerrain, createMap } from './lunar-navigation.js';
import { PROFILES, QualityBudget, pixelRatioFor } from './lunar-quality.js';
import { RockField } from './lunar-rocks.js';
import { DustField } from './lunar-dust.js';
import { buildHiddenSuit, SUIT_ROCK_INDEX } from './lunar-suit.js';
import { RoverView, rockShadowBatch } from './lunar-render.js';
import { buildBouquet } from './lunar-bouquet.js';

const $ = s => document.querySelector(s), canvas = $('#moon');
const desktop = matchMedia('(min-width: 820px) and (pointer: fine)');
let initialized = false;
function deviceCheck() {
  $('#desktop-only').hidden = desktop.matches;
  if (desktop.matches && !initialized) { initialized = true; init().catch(fail); }
}
desktop.addEventListener('change', deviceCheck); deviceCheck();
function fail(error) {
  console.error(error); $('#loading').hidden = false;
  $('#loading h2').textContent = 'Could not start the lunar scene';
  $('#load-progress').hidden = true;
  $('#load-copy').textContent = 'Use a desktop browser with WebGL 2 and hardware acceleration, then refresh.';
}

async function init() {
  // Yield between preparation stages so the loading indicator keeps painting.
  const paintLoading = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  await paintLoading();
  const budget = new QualityBudget();
  let qualityMode = 'auto', qualityFrames = [], qualityElapsed = 0, qualityWarmup = 3, qualityChanges = 0;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pixelRatioFor(PROFILES[budget.tier], innerWidth, innerHeight, devicePixelRatio));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.13;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x030609);
  const reflections = outdoorReflections(renderer); scene.environment = reflections.texture; scene.environmentIntensity = .5;
  const camera = new THREE.PerspectiveCamera(51, innerWidth / innerHeight, .15, 2000);
  const ambient = new THREE.HemisphereLight(0xd4dce6, 0x55595d, .70); scene.add(ambient);
  const sun = new THREE.DirectionalLight(0xfff5e8, 3.5);
  const sunOffset = new THREE.Vector3(-65, 42, -48);
  scene.add(sun, sun.target); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 180 });
  sun.shadow.bias = -.00025; sun.shadow.normalBias = .065;

  // Three normally resets these counters between shadows and the main pass.
  // Reset once per frame so totals include both passes.
  sun.shadow.autoUpdate = false;
  renderer.info.autoReset = false;
  let shadowFrames = 0, shadowCalls = 0, shadowTriangles = 0;
  function renderFrame() {
    if (renderer.shadowMap.enabled && sun.shadow.needsUpdate) {
      shadowBatch.refresh();
      shadowFrames++;
    }
    shadowCalls = shadowTriangles = 0;
    renderer.info.reset();
    renderer.render(scene, camera);
  }

  const rng = seededRandom(54321);
  const { surface, terrain, textures } = createLandscape(scene, renderer, rng);
  // The terrain is the first opaque draw of the main pass and casts no shadow.
  terrain.renderOrder = -1;
  terrain.onBeforeRender = () => {
    shadowCalls = renderer.info.render.calls;
    shadowTriangles = renderer.info.render.triangles;
  };
  await paintLoading();

  const rockGeo = createRockGeometry();
  const rockMaterial = new THREE.MeshStandardMaterial({ color: 0x85898d, roughness: 1, flatShading: true, normalMap: textures.normalMap, normalScale: new THREE.Vector2(.22, .22) });
  const rockMesh = new THREE.InstancedMesh(rockGeo, rockMaterial, ROCKS.length); rockMesh.castShadow = rockMesh.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const rockField = new RockField(ROCKS, heightAt);
  let world = createCollisionWorld(rockField);
  rockMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rockMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 270);
  function writeRock(id, slot = id) {
    const r = rockField.rocks[id]; dummy.position.set(r.x, r.y, r.z);
    dummy.scale.set(r.r, r.r * r.stretch * .7, r.r * .85); if (r.kind === 'large') dummy.rotation.set(r.rx, r.ry, r.rz);
    else dummy.quaternion.set(r.qx, r.qy, r.qz, r.qw);
    dummy.updateMatrix(); rockMesh.setMatrixAt(slot, dummy.matrix);
  }
  rockField.rocks.forEach(r => writeRock(r.id)); scene.add(rockMesh);
  const syncGround = styleRocks(rockMesh, rockField, terrain);
  const shadowBatch = rockShadowBatch(rockMesh, rockField.rocks, sun);
  const host = rockField.rocks[SUIT_ROCK_INDEX];
  let hiddenSuit, bouquet;
  // These models start over 130 m away. Build them incrementally after the
  // first paint, keeping incomplete meshes out of the scene and collision list.
  function* prepareModels() {
    const suit = yield* buildHiddenSuit(host, rockGeo, heightAt, START);
    const roses = yield* buildBouquet(suit, heightAt);
    const ready = createCollisionWorld(rockField, suit.colliders, roses.body);
    // Settle the distant bouquet once, without keeping the scene awake to
    // animate a sub-centimetre adjustment that cannot yet be seen.
    for (let i = 0; i < 270 && roses.body.active; i++) {
      if (i % 15 === 0) yield;
      roses.body.step(fixed, ready.collisionObjects, rockField);
    }
    roses.sync();
    suit.setDetail(budget.tier !== 0);
    suit.group.visible = roses.group.visible = false;
    scene.add(suit.group, roses.group);
    hiddenSuit = suit; bouquet = roses;
    world = ready;
  }
  const models = prepareModels();
  function buildNextStage() {
    if (bouquet) return;
    try {
      if (models.next().done) { if (bouquet.body.active) wake(); return; }
      if (window.requestIdleCallback) window.requestIdleCallback(buildNextStage, { timeout: 150 });
      else setTimeout(buildNextStage, 32);
    } catch (error) { fail(error); }
  }

  function syncRocks() {
    const dirty = rockField.takeDirty(); if (!dirty.length) return;
    syncGround(dirty);
    if (dirty.includes(SUIT_ROCK_INDEX)) hiddenSuit?.sync();
    for (const id of dirty) {
      const slot = shadowBatch.slots[id];
      writeRock(id, slot); rockMesh.instanceMatrix.addUpdateRange(slot * 16, 16);
    }
    rockMesh.instanceMatrix.needsUpdate = true;
    shadowBatch.invalidate();
    sun.shadow.needsUpdate = true;
  }
  const pebbleMaterial = new THREE.MeshStandardMaterial({ color: 0x777d80, roughness: 1, flatShading: true });
  const pebbles = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), pebbleMaterial, 950);
  // Restore the original sparse decorative grit, without added roadside clusters.
  for (let i = 0; i < 950; i++) { const x = (rng() - .5) * 300, z = (rng() - .5) * 300, r = .04 + rng() * .16; dummy.position.set(x, heightAt(x, z), z); dummy.scale.set(r, r * .55, r * .7); dummy.rotation.set(0, rng() * 6, 0); dummy.updateMatrix(); pebbles.setMatrixAt(i, dummy.matrix); } scene.add(pebbles);

  const { rover, wheels } = createEquipment({ scene, WHEELS, BASE, TARGET, heightAt });
  const tracks = createTracks(scene, heightAt);
  const rings = sites.map(siteRing);
  const disc = new THREE.Mesh(rings[0], new THREE.MeshBasicMaterial({
    color: 0xdceab0, transparent: true, opacity: .55, depthWrite: false, side: THREE.DoubleSide,
    forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -2
  }));
  scene.add(disc);

  // Low mode retains a cheap ground-contact cue when real-time shadows are disabled.
  const contactCanvas = document.createElement('canvas'); contactCanvas.width = contactCanvas.height = 64;
  const contactCtx = contactCanvas.getContext('2d'), contactGradient = contactCtx.createRadialGradient(32, 32, 5, 32, 32, 31);
  contactGradient.addColorStop(0, '#00000099'); contactGradient.addColorStop(1, '#00000000'); contactCtx.fillStyle = contactGradient; contactCtx.fillRect(0, 0, 64, 64);
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 4.7), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(contactCanvas), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })); scene.add(contact);

  const dustField = new DustField(heightAt, seededRandom(829));
  const dustPositions = new Float32Array(56 * 3), dustLooks = new Float32Array(56 * 2);
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3).setUsage(THREE.DynamicDrawUsage));
  dustGeometry.setAttribute('appearance', new THREE.BufferAttribute(dustLooks, 2).setUsage(THREE.DynamicDrawUsage));
  dustGeometry.setDrawRange(0, 0);
  const dustMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { viewportHeight: { value: 1 }, maxPointSize: { value: 18 } },
    vertexShader: `attribute vec2 appearance; uniform float viewportHeight; uniform float maxPointSize; varying float alpha;
      void main() { vec4 view = modelViewMatrix * vec4(position, 1.0); alpha = appearance.y;
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(appearance.x * viewportHeight * projectionMatrix[1][1] / max(.1, -2.0 * view.z), 1.0, maxPointSize); }`,
    fragmentShader: `varying float alpha;
      void main() { float radius = length(gl_PointCoord - .5) * 2.0;
        if (radius > 1.0) discard;
        gl_FragColor = vec4(.64, .63, .60, alpha * (1.0 - smoothstep(.12, 1.0, radius)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const dust = new THREE.Points(dustGeometry, dustMaterial); dust.frustumCulled = false; dust.visible = false; scene.add(dust);
  let dustCount = 0;
  function syncDust() {
    dustCount = 0;
    for (let i = 0; i < dustField.limit; i++) {
      const p = dustField.particles[i]; if (!p.life) continue;
      dustPositions[dustCount * 3] = p.x; dustPositions[dustCount * 3 + 1] = p.y; dustPositions[dustCount * 3 + 2] = p.z;
      dustLooks[dustCount * 2] = p.size;
      dustLooks[dustCount * 2 + 1] = .42 * Math.min(1, p.age * 25) * (1 - p.age / p.life);
      dustCount++;
    }
    dust.visible = dustCount > 0; dustGeometry.setDrawRange(0, dustCount);
    if (dustCount) { dustGeometry.attributes.position.needsUpdate = true; dustGeometry.attributes.appearance.needsUpdate = true; }
  }
  const coarseRocks = createRockGeometry(1);
  let currentTier = -1;
  function applyQuality() {
    const profile = PROFILES[budget.tier], low = budget.tier === 0;
    const ratio = pixelRatioFor(profile, innerWidth, innerHeight, devicePixelRatio, budget.scale);
    renderer.setDrawingBufferSize(innerWidth, innerHeight, ratio);
    dustMaterial.uniforms.viewportHeight.value = innerHeight * ratio;
    dustMaterial.uniforms.maxPointSize.value = 18 * ratio;
    rockField.setBudget(budget.scale < .7 ? 2 : profile.activeRocks); syncRocks();
    if (currentTier !== budget.tier) {
      hiddenSuit?.setDetail(!low);
      const changedShadows = renderer.shadowMap.enabled !== profile.shadows;
      renderer.shadowMap.enabled = profile.shadows;
      if (sun.shadow.mapSize.x !== profile.shadowSize) {
        sun.shadow.map?.dispose(); sun.shadow.map = null; sun.shadow.mapSize.set(profile.shadowSize, profile.shadowSize);
      }
      pebbles.count = profile.pebbles; rockMesh.geometry = low ? coarseRocks : rockGeo;
      dustField.setBudget(profile.dust); syncDust();
      contact.visible = low;
      // A tier change can happen with a parked rover, even without a new pose.
      updateRover();
      for (const material of [surface, rockMaterial]) material.normalMap = low ? null : textures.normalMap;
      if (changedShadows) scene.traverse(obj => { if (obj.material) obj.material.needsUpdate = true; });
      currentTier = budget.tier;
    }
    qualityFrames = []; qualityElapsed = 0; qualityWarmup = 2;
  }

  let state = createState(), paused = false, mission = 0, dockTime = 0, completionTime = 0;
  const motion = new RoverView(state), display = motion.display;
  const defaultView = { yaw: .30, pitch: .245, distance: 9.25 };
  let { yaw: cameraYaw, pitch: cameraPitch, distance: cameraDistance } = defaultView;
  let dragging = false, pointerX = 0, pointerY = 0, lastDrag = -Infinity;
  const keys = new Set(), clearKeys = () => keys.clear();
  const look = new THREE.Vector3(), desiredCamera = new THREE.Vector3(), camTarget = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), planeNormal = new THREE.Vector3(0, 0, 1);
  const local = new THREE.Vector3(), pivot = new THREE.Vector3(), link = new THREE.Vector3();
  const oldEye = new THREE.Vector3(), oldLook = new THREE.Vector3();
  const projected = new THREE.Vector3(), direction = new THREE.Vector3(), forward = new THREE.Vector3();
  const updateMap = createMap($('#map'));
  const fixed = 1 / 90;
  let previous = 0, pending = 0, quiet = 0, accumulator = 0, uiTimer = 0, nowSeconds = 0;
  let noticeTimer, photoMode = false, drivingView, panX = 0, panY = 0;
  const frames = [];

  // Only queue a frame for a visible scene. Skip the interval spent asleep when
  // accumulating physics time and collecting frame samples for auto quality.
  function wake() {
    quiet = 0;
    if (!pending && !paused && desktop.matches && !document.hidden) {
      previous = 0;
      pending = requestAnimationFrame(animate);
    }
  }
  function notice(text, duration = 4) {
    const el = $('#notice');
    if (el.textContent !== text) el.textContent = text;
    el.classList.add('visible');
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => el.classList.remove('visible'), duration * 1000);
  }
  function setPause(value) {
    paused = value; clearKeys(); dragging = false;
    $('#pause-screen').hidden = !paused; $('#pause').setAttribute('aria-label', paused ? 'Resume' : 'Pause');
    $('#pause path').setAttribute('d', paused ? 'M8 5l11 7-11 7z' : 'M8 5v14M16 5v14');
    if (pending) { cancelAnimationFrame(pending); pending = 0; }
    qualityFrames = []; qualityElapsed = 0; qualityWarmup = 2;
    if (canvas.dataset.telemetry) canvas.dataset.telemetry = JSON.stringify({ ...JSON.parse(canvas.dataset.telemetry), paused });
    if (!value) { canvas.focus({ preventScroll: true }); wake(); }
  }
  function reset() {
    const distance = state.distance;
    state = createState(); state.distance = distance;
    motion.reset(state); accumulator = 0;
    tracks.reset(); dustField.clear(); syncDust(); clearKeys();
    ({ yaw: cameraYaw, pitch: cameraPitch, distance: cameraDistance } = defaultView);
    dockTime = 0; lastDrag = -Infinity;
    canvas.focus({ preventScroll: true });
    updateCamera(1, true); updateRover(); wake(); notice('Back at the landing site');
  }
  function compose() {
    camera.setViewOffset(innerWidth, innerHeight, panX * innerWidth, panY * innerHeight, innerWidth, innerHeight);
  }
  function togglePhoto() {
    photoMode = !photoMode;
    document.body.classList.toggle('photo-mode', photoMode);
    clearKeys(); dragging = false;
    disc.visible = !photoMode && !!sites[mission];
    if (photoMode) {
      drivingView = { cameraYaw, cameraPitch, cameraDistance };
      panX = panY = 0;
    } else {
      ({ cameraYaw, cameraPitch, cameraDistance } = drivingView);
      camera.clearViewOffset();
      updateCamera(1, true);
    }
    canvas.focus({ preventScroll: true }); wake();
  }
  function savePhoto() {
    // Read the current frame immediately. No persistent back buffer while driving.
    renderFrame();
    canvas.toBlob(blob => {
      if (!blob) { if (photoMode) togglePhoto(); notice('Could not save the photo.'); return; }
      const link = document.createElement('a');
      link.download = 'Lunar-' + Date.now() + '.png';
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    }, 'image/png');
  }
  $('#quality').addEventListener('change', e => {
    qualityMode = e.target.value; budget.setMode(qualityMode); applyQuality();
    renderFrame(); wake();
  });
  $('#pause').onclick = () => setPause(!paused); $('#resume').onclick = () => setPause(false); $('#reset').onclick = reset;
  let helpWasPaused = false;
  $('#help').onclick = () => { helpWasPaused = paused; setPause(true); $('#help-dialog').showModal(); };
  $('#close-help').onclick = $('#help-drive').onclick = () => $('#help-dialog').close();
  $('#help-dialog').addEventListener('close', () => setPause(helpWasPaused));
  const drivingKeys = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyR']);
  addEventListener('keydown', e => {
    if ($('#help-dialog').open || !desktop.matches || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((!paused && e.code === 'KeyP') || (photoMode && e.code === 'Escape')) {
      e.preventDefault(); if (!e.repeat) togglePhoto(); return;
    }
    if (photoMode) {
      if (e.code === 'Enter') { e.preventDefault(); if (!e.repeat) savePhoto(); }
      return;
    }
    if (e.code === 'Escape') { e.preventDefault(); if (!e.repeat) setPause(!paused); return; }
    if (e.target instanceof HTMLButtonElement && (e.code === 'Space' || e.code === 'Enter')) return;
    if (!drivingKeys.has(e.code)) return;
    e.preventDefault();
    if (paused) return;
    $('#first-hint').classList.add('dismissed');
    if (e.code === 'KeyR') { if (!e.repeat) reset(); return; }
    if (!e.repeat) { keys.add(e.code); wake(); }
  });
  addEventListener('keyup', e => keys.delete(e.code));
  function suspend() {
    dragging = false; clearKeys();
    if (!photoMode) setPause(true);
  }
  addEventListener('blur', suspend);
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); else wake(); });
  desktop.addEventListener('change', () => { if (!desktop.matches) suspend(); else wake(); });
  canvas.addEventListener('pointerdown', e => {
    if (paused || e.button !== 0) return;
    dragging = true; pointerX = e.clientX; pointerY = e.clientY;
    canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true });
  });
  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dx = e.clientX - pointerX, dy = e.clientY - pointerY;
    if (photoMode && e.shiftKey) {
      panX = THREE.MathUtils.clamp(panX - dx / innerWidth, -.45, .45);
      panY = THREE.MathUtils.clamp(panY - dy / innerHeight, -.45, .45);
      compose();
    } else {
      cameraYaw -= dx * .005;
      cameraYaw = Math.atan2(Math.sin(cameraYaw), Math.cos(cameraYaw));
      cameraPitch = THREE.MathUtils.clamp(cameraPitch + dy * .004, photoMode ? .01 : .12, photoMode ? 1.4 : .9);
    }
    pointerX = e.clientX; pointerY = e.clientY; lastDrag = performance.now(); wake();
  });
  const endDrag = () => { dragging = false; lastDrag = performance.now(); };
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', e => {
    if (paused) return;
    e.preventDefault();
    cameraDistance = THREE.MathUtils.clamp(cameraDistance + e.deltaY * .012, photoMode ? 3.6 : 6, photoMode ? 28 : 23);
    wake();
  }, { passive: false });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); setPause(true); fail(new Error('WebGL context lost')); });
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  function updateCamera(dt, snap = false) {
    oldEye.copy(camera.position); oldLook.copy(look);
    if (!photoMode && !dragging && performance.now() - lastDrag > 2000 && Math.abs(state.speed) > .3) cameraYaw *= Math.exp(-dt * 1.5);
    camTarget.set(display.x, display.y + .65, display.z);
    const angle = display.yaw + cameraYaw;
    desiredCamera.set(display.x + Math.sin(angle) * cameraDistance * Math.cos(cameraPitch), display.y + .7 + Math.sin(cameraPitch) * cameraDistance, display.z + Math.cos(angle) * cameraDistance * Math.cos(cameraPitch));
    camera.position.lerp(desiredCamera, snap ? 1 : 1 - Math.exp(-dt * (photoMode ? 12 : 5)));
    look.lerp(camTarget, snap ? 1 : 1 - Math.exp(-dt * 8));
    clearTerrain(look, camera.position);
    camera.lookAt(look);
    return camera.position.distanceToSquared(oldEye) + look.distanceToSquared(oldLook) > 1e-9;
  }
  function updateRover() {
    rover.position.set(display.x, display.y, display.z); rover.rotation.set(display.pitch, display.yaw, display.roll, 'YXZ');
    if (contact.visible) {
      contact.position.set(display.x, heightAt(display.x, display.z) + .04, display.z);
      local.set(heightAt(display.x - .1, display.z) - heightAt(display.x + .1, display.z), .2,
        heightAt(display.x, display.z - .1) - heightAt(display.x, display.z + .1)).normalize();
      contact.quaternion.setFromUnitVectors(planeNormal, local); contact.rotateZ(display.yaw);
    }
    wheels.forEach((w, i) => {
      w.assembly.position.y = display.suspension[i];
      w.assembly.rotation.y = w.p.z < -.5 ? display.steer : w.p.z > .5 ? -display.steer * .45 : 0;
      w.wheel.rotation.x = -display.wheelAngle;
      pivot.set(Math.sign(w.p.x) * .62, -.13, w.p.z - .22);
      link.subVectors(w.assembly.position, pivot);
      w.arm.position.copy(pivot).lerp(w.assembly.position, .5);
      w.arm.scale.y = link.length() / Math.hypot(w.p.x - pivot.x, -.47, .22);
      w.arm.quaternion.setFromUnitVectors(up, link.normalize());
    });
    sun.shadow.needsUpdate = true;
    sun.target.position.set(display.x, 0, display.z); sun.position.copy(sun.target.position).add(sunOffset);
  }

  function missionTick(dt) {
    let site = sites[mission];
    let distance = site && Math.hypot(state.x - site.x, state.z - site.z);
    const inside = site && distance < site.radius;
    dockTime = inside && Math.abs(state.speed) < .45 ? dockTime + dt : 0;
    if (dockTime > 1.3) {
      site = sites[++mission]; dockTime = 0;
      disc.visible = !!site;
      if (site) {
        disc.geometry = rings[mission];
        distance = Math.hypot(state.x - site.x, state.z - site.z);
        $('#mission-title').textContent = 'Lander'; notice('Survey complete. Return to the lander.');
      } else {
        completionTime = nowSeconds; $('#mission-title').textContent = 'Free roam';
        $('#destination-distance').hidden = true; notice('Exploration complete', 3);
      }
      uiTimer = 1;
    } else if (state.boundary) notice('Edge of the area. Turn back.', 1);
    else if (state.collision) notice('Reverse and go around.', 1);
    else if (inside && !dockTime) notice('Hold Space to stop.', 1);

    const beacon = $('#beacon');
    if (!site) { beacon.hidden = true; return; }
    const m = String(Math.round(distance));
    if ($('#distance').textContent !== m) $('#distance').textContent = m;
    disc.material.opacity = .55 + .3 * dockTime;
    projected.set(site.x, heightAt(site.x, site.z) + (mission ? 6.1 : 4.3), site.z);
    forward.copy(projected).sub(camera.position);
    const inFront = forward.dot(camera.getWorldDirection(direction)) > 0;
    projected.project(camera);
    beacon.hidden = !inFront || Math.abs(projected.x) > .94 || Math.abs(projected.y) > .80;
    if (!beacon.hidden) {
      beacon.style.left = ((projected.x * .5 + .5) * innerWidth) + 'px';
      beacon.style.top = ((-projected.y * .5 + .5) * innerHeight) + 'px';
    }
  }
  function resize() {
    if (!desktop.matches || !innerHeight) return;
    camera.aspect = innerWidth / innerHeight;
    if (photoMode) compose(); else camera.updateProjectionMatrix();
    applyQuality();
    if (paused) renderFrame(); else wake();
  }
  function simulate(dt) {
    if (!bouquet && Math.hypot(state.x - host.x, state.z - host.z) < 85) {
      // Works even when idle callbacks have been starved. Finish well before
      // the visibility or contact boundaries, also after a restored position.
      finishModel(models);
    }
    accumulator += dt;
    const input = {
      forward: keys.has('KeyW') || keys.has('ArrowUp'), reverse: keys.has('KeyS') || keys.has('ArrowDown'),
      left: keys.has('KeyA') || keys.has('ArrowLeft'), right: keys.has('KeyD') || keys.has('ArrowRight'), brake: keys.has('Space')
    };
    let bouquetMoved = false;
    while (accumulator >= fixed) {
      stepDrive(state, input, fixed, world.collisionObjects, world.contactResolver);
      motion.capture(state);
      rockField.step(fixed, state);
      if (bouquet && (bouquet.body.active || rockField.movingCount)) {
        const wasMoving = bouquet.body.active;
        bouquet.body.step(fixed, world.collisionObjects, rockField);
        bouquetMoved ||= wasMoving || bouquet.body.active;
      }
      dustField.step(fixed, state);
      tracks.markTracks(state);
      accumulator -= fixed;
    }
    syncDust(); syncRocks();
    if (bouquet) {
      const suitVisible = Math.hypot(state.x - hiddenSuit.group.position.x, state.z - hiddenSuit.group.position.z) < 70;
      const rosesVisible = Math.hypot(state.x - bouquet.body.position.x, state.z - bouquet.body.position.z) < 55;
      if (suitVisible !== hiddenSuit.group.visible || rosesVisible !== bouquet.group.visible ||
          (rosesVisible && bouquetMoved)) sun.shadow.needsUpdate = true;
      hiddenSuit.group.visible = suitVisible;
      if (rosesVisible && (bouquetMoved || !bouquet.group.visible)) bouquet.sync();
      bouquet.group.visible = rosesVisible;
    }
    if (motion.sample(accumulator / fixed)) updateRover();
  }
  function measure(rawDt) {
    if (rawDt <= 0) return;
    rawDt = Math.min(.5, rawDt);
    frames.push(rawDt * 1000);
    if (frames.length > 240) frames.shift();
    if (qualityMode !== 'auto') return;
    if (qualityWarmup > 0) { qualityWarmup -= rawDt; return; }
    qualityFrames.push(rawDt * 1000); qualityElapsed += rawDt;
    if (qualityElapsed >= 2) {
      if (budget.observe(qualityFrames)) { qualityChanges++; applyQuality(); }
      qualityFrames = []; qualityElapsed = 0;
    }
  }
  function updateUI(idle) {
    if (!photoMode) {
      $('#speed').textContent = (Math.abs(state.speed) * 3.6).toFixed(1);
      updateMap(state, mission);
    }
    const sorted = [...frames].sort((a, b) => a - b);
    canvas.dataset.telemetry = JSON.stringify({
      ready: true, paused, idle, photoMode, mission, x: +state.x.toFixed(2), z: +state.z.toFixed(2),
      speed: +state.speed.toFixed(2), distance: +state.distance.toFixed(2), pitch: +state.pitch.toFixed(3),
      roll: +state.roll.toFixed(3), cameraYaw: +cameraYaw.toFixed(3), cameraDistance, trackCount: tracks.mesh.count,
      fps: frames.length ? Math.round(1000 * frames.length / frames.reduce((a, b) => a + b, 0)) : 0,
      p95Ms: +(sorted[Math.floor(sorted.length * .95)] || 0).toFixed(1), samples: frames.length,
      shadowFrames, shadowCalls, shadowTriangles, shadowRocks: renderer.shadowMap.enabled ? shadowBatch.count : 0,
      drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, frame: renderer.info.render.frame,
      completionTime, qualityMode, quality: PROFILES[budget.tier].name, pixelRatio: +renderer.getPixelRatio().toFixed(2),
      shadows: renderer.shadowMap.enabled, qualityChanges, activeRocks: rockField.active.size, landingRocks: rockField.landing.size, rockLimit: rockField.limit,
      rockHits: rockField.hits, peakRocks: rockField.peak, dustParticles: dustCount, dustLimit: dustField.limit
    });
  }
  function animate(t) {
    pending = 0;
    if (paused || document.hidden || !desktop.matches) return;
    const rawDt = previous ? (t - previous) / 1000 : 0;
    const dt = Math.min(.08, rawDt); previous = t;
    if (!photoMode) {
      measure(rawDt);
      nowSeconds += dt;
      simulate(dt);
    }
    const movingCamera = updateCamera(dt);
    if (!photoMode) missionTick(dt);
    renderFrame();

    // Give suspension, landing detection, dust and collisions time to finish.
    const moving = !photoMode && (keys.size || state.speed || Math.abs(state.vy) > .001 ||
      dustCount || rockField.movingCount || bouquet?.body.active || dockTime);
    quiet = movingCamera || moving ? 0 : quiet + dt;
    const idle = quiet > (photoMode ? .12 : .85);
    uiTimer += dt;
    if (!rawDt || uiTimer >= .15 || idle) { updateUI(idle); uiTimer = 0; }
    if (!idle) pending = requestAnimationFrame(animate);
  }
  await paintLoading();
  updateCamera(1, true);
  addEventListener('resize', resize); resize();
  $('#loading').hidden = true; canvas.focus({ preventScroll: true });
  requestAnimationFrame(() => setTimeout(buildNextStage, 0));
  setTimeout(() => $('#first-hint').classList.add('dismissed'), 8000);
}
