window.OL = window.OL || {};
OL.camera = (function () {
  'use strict';

  let renderer = null, raycaster = null, pointer = null;
  let halfW = 0, halfH = 0;
  let isDesignMode = null;
  let onDesignPointerDown = null, onDesignPointerMove = null, onDesignPointerUp = null;
  let syncFollowToggle = null;
  let panMinX = 0, panMaxX = 0, panMinZ = 0, panMaxZ = 0;

  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 200);
  // Isometric-ish orbit
  const orbit = { theta: Math.PI / 4, phi: 0.95, radius: 21, target: new THREE.Vector3(0, 0.8, 0) };

  function updateCamera() {
    const sp = Math.sin(orbit.phi), cp = Math.cos(orbit.phi);
    camera.position.set(
      orbit.target.x + orbit.radius * sp * Math.sin(orbit.theta),
      orbit.target.y + orbit.radius * cp,
      orbit.target.z + orbit.radius * sp * Math.cos(orbit.theta)
    );
    camera.lookAt(orbit.target);
  }
  updateCamera();

  // Fit a world-space box into ~fill of the viewport at a given camera pose.
  // Camera stays at that pose (theta/phi/target); we solve for the orbit.radius
  // that makes the box's projected bounding box span ~fill of the larger screen
  // axis (aspect handled exactly by projecting the corners), and recomputed on
  // resize. Guarantees ≤(1-fill) empty margin on the long axis.
  function fitRadius(theta, phi, targetXYZ, xs, zs, ys, fill, axis) {
    const tgt = new THREE.Vector3(targetXYZ[0], targetXYZ[1], targetXYZ[2]);
    const landscape = window.innerWidth >= window.innerHeight;
    const spanAt = R => {
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const px = Math.sin(theta), pz = Math.cos(theta);
      camera.position.set(tgt.x + R * sp * px, tgt.y + R * cp, tgt.z + R * sp * pz);
      camera.lookAt(tgt);
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();
      const v = new THREE.Vector3();
      let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, clipped = false, any = false;
      for (const y of ys) for (const x of xs) for (const z of zs) {
        v.set(x, y, z).project(camera);
        if (v.z <= 0 || v.z >= 1) { clipped = true; continue; }
        any = true;
        const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
        minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
        minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
      }
      if (clipped || !any) return 99;                       // too close → push out
      // The measured axis depends on the shot: 'long' fills the widest screen
      // axis (so overviews don't float in side margins); 'height' fits an
      // object fully by the vertical axis (top-down must show the whole floor).
      if (axis === 'height') return (maxY - minY) / window.innerHeight;
      if (axis === 'width')  return (maxX - minX) / window.innerWidth;
      return landscape ? (maxX - minX) / window.innerWidth : (maxY - minY) / window.innerHeight;
    };
    let lo = 0.2, hi = 60;
    // span decreases as R grows → bisection for span == fill, guaranteeing
    // ≤(1-fill) empty margin on the fitted axis (acceptance: ≤20% on the long).
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (spanAt(mid) > fill) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  function applyFraming() {
    const xsI = [-halfW - 0.4, halfW + 0.4];
    const zsI = [-halfH - 0.4, halfH + 0.4];
    const ysI = [0, 2.45];
    // Iso (1): the whole room — walls + furniture — spans ~80% of the long axis.
    CAM_PRESETS[1].radius = fitRadius(CAM_PRESETS[1].theta, CAM_PRESETS[1].phi, CAM_PRESETS[1].target, xsI, zsI, ysI, 0.80, 'long');
    // Top-down (2): the ENTIRE floor must fit (16x12 floor at near-vertical is
    // depth-inflated by perspective, so height is the binding axis). Fill ~80%
    // keeps the whole floor on screen (radius >= 24, per camera acceptance) with
    // clean side margins.
    CAM_PRESETS[2].radius = fitRadius(CAM_PRESETS[2].theta, CAM_PRESETS[2].phi, CAM_PRESETS[2].target, [-halfW, halfW], [-halfH, halfH], [0, 0.3], 0.80, 'height');
    // If the user is sitting on the default framing, snap the live orbit too.
    if (!followAgent && !camAnim) orbit.radius = CAM_PRESETS[1].radius;
  }

  // ---------- Camera controls (damped orbit + pan + zoom-to-cursor) ----------
  // The camera orbits a floor-locked target in spherical coords. Inputs write
  // into a residual "damp" accumulator (OrbitControls-style): each frame part
  // of the unspent motion is applied to the camera and the rest decays, so
  // drags feel smooth and glide a beat after release.
  let draggable = false;         // pointer is down on the canvas
  let dragMode = null;           // 'rotate' | 'pan'
  let lastX = 0, lastY = 0;
  const DAMP = 0.08;             // damping factor (surplus applied per frame)
  const damp = { theta: 0, phi: 0, tx: 0, tz: 0 };
  const MIN_POLAR = 0.15 * Math.PI, MAX_POLAR = 0.495 * Math.PI;
  const MIN_DIST = 4, MAX_DIST = 45;
  // Pan clamp: the target may roam the floor plane (GRID_W x GRID_H world,
  // i.e. ±halfW / ±halfH) plus a small margin past the walls — never further.
  const PAN_M = 1.0;
  function clampTarget(t) {
    t.x = Math.max(panMinX, Math.min(panMaxX, t.x));
    t.z = Math.max(panMinZ, Math.min(panMaxZ, t.z));
  }

  // Camera presets + smooth tween + optional agent follow.
  // 1 Iso (default framing), 2 Top-down, 3 Eye-level, 4 North wall.
  const CameraMode = Object.freeze({ ORBIT: 'orbit', FOLLOW: 'follow' });
  let followAgent = null;
  let currentPreset = 1;         // last preset applied
  let camFocused = false;        // Escape should restore the pre-focus preset
  let prevPreset = 1;
  const CAM_PRESETS = {
    1: { theta: Math.PI / 4, phi: 0.95, radius: 21, target: [0, 0.8, 0] },
    // 2 Top-down: real plan view. theta PI/4 (rotated diamond fills the frame;
    // theta 0 would shrink the fitted radius below the >= 24 acceptance).
    // phi is *steep on purpose* — it sits below the user-facing drag clamp
    // (MIN_POLAR) so the camera lands near-vertical, but applyDamping still
    // clamps any subsequent user drag, so nobody can push it under the floor.
    // radius is re-fit by applyFraming on boot/resize.
    2: { theta: Math.PI / 4, phi: 0.06, radius: 26, target: [0, 0.2, 0] },
    // Eye-level inside the enclosed room (was outside the open SE corner).
    3: { theta: -Math.PI / 4, phi: 1.45, radius: 7, target: [0, 1.0, 0] },
    4: { theta: Math.PI,     phi: 0.90, radius: 14, target: [0, 0.8, 0] },
  };
  let camAnim = null;            // { from, to, t, dur }
  const TAU = Math.PI * 2;
  function shortestAngle(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
  function cloneOrbit() { return { theta: orbit.theta, phi: orbit.phi, radius: orbit.radius, target: orbit.target.clone() }; }
  function tweenTo(preset, dur) {
    const from = cloneOrbit();
    const toT = new THREE.Vector3(preset.target[0], preset.target[1], preset.target[2]);
    toT.y = preset.target[1]; clampTarget(toT);
    // A preset/focus should land exactly, so flush any leftover damped motion
    // (residual drag inertia) before the tween starts. Radius is a degenerate
    // pose — never let a preset tween carry it inside geometry or past the far
    // clip (guard against a tween started from a clamped/inverted state).
    const toR = Math.max(MIN_DIST, Math.min(MAX_DIST, preset.radius));
    damp.theta = 0; damp.phi = 0; damp.tx = 0; damp.tz = 0;
    camAnim = {
      from,
      to: { theta: preset.theta, phi: preset.phi, radius: toR, target: toT },
      t: 0, dur: dur || 0.45,
    };
  }
  function setCameraPreset(n) {
    const p = CAM_PRESETS[n];
    if (!p) return;
    // Applying a preset cancels any in-flight focus — the user asked for a
    // named framing, so Escape should snap to THIS preset's predecessor rather
    // than resurrecting whatever focus was mid-flight.
    camFocused = false;
    breakFollow();
    currentPreset = n;
    prevPreset = n;
    tweenTo(p, 0.45);
  }
  // Focus the camera on an arbitrary world point (agent or furniture), dropping
  // to a gentle iso angle ~back units out. Remembers the preset for Escape.
  function focusObject(pos, back) {
    if (!pos) return;
    if (!camFocused) { prevPreset = currentPreset; camFocused = true; }
    breakFollow();
    tweenTo({ theta: orbit.theta, phi: 0.5, radius: back || 8, target: [pos.x, 0.8, pos.z] }, 0.45);
  }
  function focusAgent(agent, follow) {
    if (!agent) return;
    if (follow) followAgent = agent;
    syncFollowToggle();
    const p = agent.mesh.position;
    if (!camFocused) { prevPreset = currentPreset; camFocused = true; }
    tweenTo({ theta: orbit.theta, phi: 0.5, radius: 8.5, target: [p.x, 0.8, p.z] }, 0.45);
  }
  // User camera input means "let me look around": cancel any agent follow so
  // the orbit controls are actually free. Without this, the per-frame follow
  // re-seat in updateCameraAnim fights the drag and the camera feels locked to
  // the agent (ticket t_d4dfeb5d). Called from every user-driven camera path:
  // canvas drag (rotate/pan), wheel zoom, and the keyboard pan/rotate/zoom
  // keys. Selection paths (roster click, double-click, focus button, F key,
  // follow toggle) re-arm follow via focusAgent/toggle as before.
  function breakFollow() {
    if (!followAgent) return;
    followAgent = null;
    syncFollowToggle();
  }
  function setMode(mode, agent) {
    if (mode === CameraMode.FOLLOW) {
      if (!agent) return;
      followAgent = agent;
      syncFollowToggle();
    } else if (mode === CameraMode.ORBIT) {
      breakFollow();
    }
  }
  function updateCameraAnim(dt) {
    if (camAnim) {
      camAnim.t = Math.min(1, camAnim.t + dt / camAnim.dur);
      const k = camAnim.t < .5 ? 4 * camAnim.t * camAnim.t * camAnim.t : 1 - Math.pow(-2 * camAnim.t + 2, 3) / 2; // easeInOutCubic
      const f = camAnim.from, to = camAnim.to;
      orbit.theta = f.theta + shortestAngle(f.theta, to.theta) * k;
      orbit.phi = f.phi + (to.phi - f.phi) * k;
      orbit.radius = f.radius + (to.radius - f.radius) * k;
      const t = orbit.target;
      t.x = f.target.x + (to.target.x - f.target.x) * k;
      t.z = f.target.z + (to.target.z - f.target.z) * k;
      t.y = to.target.y;
      clampTarget(t);
      updateCamera();
      if (camAnim.t >= 1) camAnim = null;
    } else if (followAgent) {
      const p = followAgent.mesh.position;
      orbit.target.set(p.x, 0.8, p.z);
      updateCamera();
    }
  }
  // Apply the unspent damped motion and decay it (OrbitControls order: decay
  // first, then move). Called from the render loop so inertia feels smooth.
  function applyDamping() {
    if (!damp.theta && !damp.phi && !damp.tx && !damp.tz) return;
    const k = 1 - DAMP;
    damp.theta *= k; damp.phi *= k; damp.tx *= k; damp.tz *= k;
    orbit.theta = ((orbit.theta + damp.theta) % TAU + TAU) % TAU;
    orbit.phi = Math.max(MIN_POLAR, Math.min(MAX_POLAR, orbit.phi + damp.phi));
    orbit.target.x = Math.max(panMinX, Math.min(panMaxX, orbit.target.x + damp.tx));
    orbit.target.z = Math.max(panMinZ, Math.min(panMaxZ, orbit.target.z + damp.tz));
    updateCamera();
  }
  // World-space pan displacement for a screen-space drag of (dx, dy). Keeps the
  // target on the floor (drops the up-vector's Y component entirely).
  function applyPan(dx, dy) {
    const d = orbit.target.distanceTo(camera.position);
    const f = 2 * d * Math.tan(camera.fov * Math.PI / 360) * 1.4 / window.innerHeight;
    camera.updateMatrixWorld(true);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    damp.tx += (-dx * right.x + dy * up.x) * f;
    damp.tz += (-dx * right.z + dy * up.z) * f;
  }
  const zoomPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  // World point under the cursor on the horizontal plane through the target.
  function pointUnderCursor(e) {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    zoomPlane.constant = -orbit.target.y;
    const out = new THREE.Vector3();
    return raycaster.ray.intersectPlane(zoomPlane, out) ? out : null;
  }
  // Wheel: dolly towards the point under the cursor, radius clamped [4,45].
  function zoomAtPointer(e) {
    breakFollow(); // wheel zoom is user camera input — free the camera
    const R = orbit.radius;
    const newR = Math.max(MIN_DIST, Math.min(MAX_DIST, R * Math.pow(0.95, -e.deltaY * 0.05)));
    if (Math.abs(newR - R) < 0.0001) return;
    const targetY = orbit.target.y;
    const p = pointUnderCursor(e);
    if (p) {
      const C = camera.position.clone();
      const view = new THREE.Vector3().subVectors(C, orbit.target).normalize();
      const a = new THREE.Vector3().subVectors(p, C);
      const k = newR / R;
      // Move the camera along the ray C->p so the cursor point holds its pixel,
      // then re-seat the target on the view axis at the new distance. This
      // lerps the target towards the hit.
      const C2 = C.clone().addScaledVector(a, 1 - k);
      orbit.target.copy(C2).addScaledVector(view, -newR);
      orbit.target.y = targetY;
      clampTarget(orbit.target);
    }
    orbit.radius = newR;
    damp.tx = 0; damp.tz = 0;
    updateCamera();
  }
  // Discrete keyboard zoom (dolly along the view axis, radius damped then final).
  function zoomStep(dir) { // dir > 0 = zoom in
    breakFollow(); // keyboard zoom is user camera input — free the camera
    const newR = Math.max(MIN_DIST, Math.min(MAX_DIST, orbit.radius * (dir > 0 ? 0.85 : 1.17)));
    orbit.radius = newR;
    damp.tx = 0; damp.tz = 0;
    updateCamera();
  }
  // Discrete keyboard pan: move the target a fixed screen-pixel step in the
  // given direction (clamped to the room), immediately — not through the decay
  // accumulator (that would overshoot a one-shot by ~1/DAMP).
  const KEY_PAN_PX = 55;
  function keyPan(dx, dy) {
    breakFollow(); // keyboard pan is user camera input — free the camera
    const d = orbit.target.distanceTo(camera.position);
    const f = 2 * d * Math.tan(camera.fov * Math.PI / 360) * 1.4 / window.innerHeight * KEY_PAN_PX;
    camera.updateMatrixWorld(true);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    orbit.target.x = Math.max(panMinX, Math.min(panMaxX, orbit.target.x + (-dx * right.x + dy * up.x) * f));
    orbit.target.z = Math.max(panMinZ, Math.min(panMaxZ, orbit.target.z + (-dx * right.z + dy * up.z) * f));
    updateCamera();
  }
  // Discrete keyboard rotation (Q/E): snap 15° around the azimuth.
  function keyRot(dir) {
    breakFollow(); // keyboard rotate is user camera input — free the camera
    orbit.theta = ((orbit.theta + dir * Math.PI / 12) % TAU + TAU) % TAU;
    damp.theta = 0;
    updateCamera();
  }

  function init(deps) {
    renderer = deps.renderer;
    raycaster = deps.raycaster;
    pointer = deps.pointer;
    halfW = deps.gridW / 2;
    halfH = deps.gridH / 2;
    isDesignMode = deps.isDesignMode;
    onDesignPointerDown = deps.onDesignPointerDown;
    onDesignPointerMove = deps.onDesignPointerMove;
    onDesignPointerUp = deps.onDesignPointerUp;
    syncFollowToggle = deps.syncFollowToggle;
    panMinX = -halfW - PAN_M, panMaxX = halfW + PAN_M;
    panMinZ = -halfH - PAN_M, panMaxZ = halfH + PAN_M;
  renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());
  renderer.domElement.addEventListener('pointerdown', e => {
    if (isDesignMode()) { onDesignPointerDown(e); return; }
    draggable = true; lastX = e.clientX; lastY = e.clientY;
    const panReq = e.button === 2 || e.button === 1 || (e.button === 0 && (e.shiftKey || e.ctrlKey || e.metaKey));
    dragMode = panReq ? 'pan' : 'rotate';
  });
  window.addEventListener('pointermove', e => {
    if (isDesignMode()) { onDesignPointerMove(e); return; }
    if (!draggable) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    // Any real camera movement frees the camera: cancel agent follow first so
    // the per-frame follow re-seat doesn't fight this drag (t_d4dfeb5d).
    if (dx || dy) breakFollow();
    if (dragMode === 'pan') applyPan(dx, dy);
    else { damp.theta -= dx * 0.006; damp.phi -= dy * 0.005; }
    // motion is applied + smoothed by applyDamping() in the render loop
  });
  window.addEventListener('pointerup', e => {
    if (isDesignMode()) { onDesignPointerUp(e); return; }
    draggable = false; dragMode = null;
  });
  renderer.domElement.addEventListener('wheel', e => {
    e.preventDefault();
    zoomAtPointer(e);
  }, { passive: false });
  }

  function tick(dt) {
    updateCameraAnim(dt);
    if (!camAnim && !followAgent) applyDamping();
  }
  function camState() {
    return camAnim ? { t: +camAnim.t.toFixed(2), dur: camAnim.dur, to: [camAnim.to.target.x, camAnim.to.target.y, camAnim.to.target.z] } : null;
  }
  function setCamera(theta, phi, radius, target) {
    camAnim = null;
    breakFollow();
    damp.theta = 0; damp.phi = 0; damp.tx = 0; damp.tz = 0;
    orbit.theta = theta;
    orbit.phi = phi;
    orbit.radius = radius;
    if (Array.isArray(target) && target.length >= 3) orbit.target.set(target[0], target[1], target[2]);
    updateCamera();
  }

  return {
    camera,
    orbit,
    init,
    updateCamera,
    applyFraming,
    setCameraPreset,
    focusObject,
    focusAgent,
    zoomStep,
    keyPan,
    keyRot,
    breakFollow,
    setCamera,
    camState,
    tick,
    setFollow: function (agent) { setMode(agent ? CameraMode.FOLLOW : CameraMode.ORBIT, agent); },
    get follow() { return followAgent; },
    get mode() { return followAgent ? CameraMode.FOLLOW : CameraMode.ORBIT; },
    setMode,
    CameraMode,
    get camFocused() { return camFocused; },
    set camFocused(v) { camFocused = v; },
    get currentPreset() { return currentPreset; },
    get prevPreset() { return prevPreset; },
  };
})();
