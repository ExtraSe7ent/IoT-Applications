// The 3D greenhouse. Plain Three.js behind three calls: create, update, dispose. Draws only when something moved.
import {
  ACESFilmicToneMapping, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight, DoubleSide, Group, HemisphereLight,
  InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PCFSoftShadowMap, PerspectiveCamera, PlaneGeometry, PointLight, Points,
  PointsMaterial, Quaternion, SRGBColorSpace, Scene, Shape, ShapeGeometry, SphereGeometry, Vector2, Vector3, WebGLRenderer, type Material,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export interface SceneState { pumpPower: number; lightPower: number; isFaded: boolean; isOnline: boolean; hasAlert: boolean; lines: [string, string] }

const L = 4.4, W = 2.8, WALL = 1.5, RIDGE = 2.45;
const DROPS = 420;

export function createScene(canvas: HTMLCanvasElement, isCalm: boolean) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  const scene = new Scene();
  const camera = new PerspectiveCamera(34, 1, 0.1, 60);
  camera.position.set(5.6, 4.1, 6.6);
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enablePan: false, minDistance: 5, maxDistance: 14, minPolarAngle: 0.35, maxPolarAngle: 1.5, enableDamping: !isCalm });
  controls.target.set(0, 0.85, 0);
  // One finger scrolls the page on a phone; the model turns with sideways drags.
  canvas.style.touchAction = "pan-y";

  const sky = new HemisphereLight(0xeaf6ff, 0x6f7f63, 1.5);
  const sun = new DirectionalLight(0xfff4de, 2.6);
  sun.position.set(4, 7, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
  sun.shadow.bias = -0.0005;
  scene.add(sky, sun);

  const mat = (color: number, o: object = {}) => new MeshStandardMaterial({ color, roughness: 0.75, ...o });
  const frameMat = mat(0xf2f5f2, { roughness: 0.45 });
  const woodMat = mat(0xb98a5a);
  const soilMat = mat(0x4a3527, { roughness: 1 });
  const box = (w: number, h: number, d: number, m: Material, x: number, y: number, z: number, parent: Object3D = scene) => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const beam = (a: Vector3, b: Vector3, r = 0.028) => {
    const mesh = new Mesh(new CylinderGeometry(r, r, a.distanceTo(b), 8), frameMat);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
    mesh.castShadow = true;
    scene.add(mesh);
  };

  // Ground and base
  const ground = new Mesh(new CylinderGeometry(4.1, 4.1, 0.08, 72), mat(0xd3dfd6, { roughness: 1 }));
  ground.position.y = -0.14;
  ground.receiveShadow = true;
  scene.add(ground);
  box(L + 0.3, 0.12, W + 0.3, mat(0xc9cfc8), 0, -0.04, 0);
  box(L, 0.03, 0.62, mat(0xe6e2d8, { roughness: 1 }), 0, 0.03, 0);

  // Frame
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  for (let i = 0; i <= 4; i++) {
    const x = -L / 2 + (L / 4) * i;
    for (const z of [-W / 2, W / 2]) { beam(v(x, 0, z), v(x, WALL, z)); beam(v(x, WALL, z), v(x, RIDGE, 0)); }
  }
  for (const z of [-W / 2, W / 2]) { beam(v(-L / 2, WALL, z), v(L / 2, WALL, z)); beam(v(-L / 2, 0.02, z), v(L / 2, 0.02, z)); beam(v(-L / 2, WALL / 2, z), v(L / 2, WALL / 2, z), 0.016); }
  beam(v(-L / 2, RIDGE, 0), v(L / 2, RIDGE, 0), 0.036);
  for (const x of [-L / 2, L / 2]) { beam(v(x, WALL, -W / 2), v(x, WALL, W / 2)); beam(v(x, 0.02, -W / 2), v(x, 0.02, W / 2)); }
  for (const z of [-0.42, 0.42]) beam(v(L / 2, 0, z), v(L / 2, WALL, z));

  // Glass: one shared transparent material, drawn after everything solid
  const glass = new MeshStandardMaterial({ color: 0xbfe3e6, transparent: true, opacity: 0.17, roughness: 0.08, metalness: 0.1, side: DoubleSide, depthWrite: false });
  const pane = (w: number, h: number) => { const m = new Mesh(new PlaneGeometry(w, h), glass); m.renderOrder = 2; scene.add(m); return m; };
  const slope = Math.hypot(RIDGE - WALL, W / 2), tilt = Math.atan2(RIDGE - WALL, W / 2);
  for (const s of [-1, 1]) {
    pane(L, WALL).position.set(0, WALL / 2, (s * W) / 2);
    const roof = pane(L, slope);
    roof.position.set(0, (WALL + RIDGE) / 2, (s * W) / 4);
    roof.rotation.x = s * (Math.PI / 2 - tilt) * -1;
    const gable = new Shape([[-W / 2, 0], [W / 2, 0], [W / 2, WALL], [0, RIDGE], [-W / 2, WALL]].map(([a, b]) => new Vector2(a, b)));
    const end = new Mesh(new ShapeGeometry(gable), glass);
    end.rotation.y = Math.PI / 2; end.position.x = (s * L) / 2; end.renderOrder = 2;
    scene.add(end);
  }

  // Beds with plants: each plant is a rosette of leaves, all leaves in one draw call
  const leaf = new SphereGeometry(0.1, 10, 6).scale(0.55, 0.14, 1.25).translate(0, 0, 0.1);
  const spots: [number, number, number][] = [];
  for (const z of [-0.86, 0.86]) {
    box(L - 0.5, 0.26, 0.72, woodMat, 0, 0.15, z);
    box(L - 0.6, 0.04, 0.62, soilMat, 0, 0.28, z);
    for (let i = 0; i < 9; i++) for (const dz of [-0.16, 0.16]) spots.push([-1.72 + i * 0.43 + (dz > 0 ? 0.1 : -0.04), 0.31, z + dz]);
  }
  const LEAVES = 13;
  const leaves = new InstancedMesh(leaf, mat(0xffffff, { roughness: 0.6 }), spots.length * LEAVES);
  const m4 = new Matrix4(), q = new Quaternion(), tint = new Color();
  spots.forEach(([x, y, z], p) => {
    const size = 0.85 + ((p * 37) % 10) / 22;
    for (let k = 0; k < LEAVES; k++) {
      const ring = k < 7 ? 0 : k < 11 ? 1 : 2;
      const turn = (k * 2.4) + p;
      q.setFromAxisAngle(new Vector3(0, 1, 0), turn).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.25 - ring * 0.45));
      const s = size * (1.1 - ring * 0.2);
      m4.compose(v(x, y + ring * 0.035, z), q, v(s, s, s));
      leaves.setMatrixAt(p * LEAVES + k, m4);
      leaves.setColorAt(p * LEAVES + k, tint.setHSL(0.29 + ((p * 7 + k) % 6) / 110, 0.5, 0.25 + ring * 0.06));
    }
  });
  leaves.castShadow = leaves.receiveShadow = true;
  scene.add(leaves);

  // Ceiling light
  const lampMat = new MeshStandardMaterial({ color: 0xfafaf2, emissive: 0xffd27a, emissiveIntensity: 0 });
  box(L - 1, 0.035, 0.05, mat(0x53605a), 0, RIDGE - 0.3, 0);
  for (const z of [-0.075, 0.075]) {
    const tube = new Mesh(new CylinderGeometry(0.04, 0.04, L - 1.05, 14), lampMat);
    tube.rotation.z = Math.PI / 2;
    tube.position.set(0, RIDGE - 0.34, z);
    scene.add(tube);
  }
  const lampLights = [-1.1, 1.1].map((x) => { const p = new PointLight(0xffcf7d, 0, 5, 1.6); p.position.set(x, RIDGE - 0.42, 0); scene.add(p); return p; });

  // Pump, tank, pipe with nozzles, and the water itself
  const tank = new Mesh(new CylinderGeometry(0.27, 0.27, 0.55, 28), mat(0x2f6fb3, { roughness: 0.35 }));
  tank.position.set(-L / 2 - 0.62, 0.17, 0.75);
  tank.castShadow = true;
  scene.add(tank);
  const pumpMat = mat(0x3a4a44, { roughness: 0.4, emissive: 0x2a8cff, emissiveIntensity: 0 });
  box(0.3, 0.24, 0.24, pumpMat, -L / 2 - 0.62, 0.02, 0.2);
  const pipeMat = mat(0x7b8a92, { metalness: 0.4, roughness: 0.35 });
  const pipe = (a: Vector3, b: Vector3) => {
    const mesh = new Mesh(new CylinderGeometry(0.022, 0.022, a.distanceTo(b), 8), pipeMat);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
    scene.add(mesh);
  };
  const PIPE_Y = 1.42;
  pipe(v(-L / 2 - 0.62, 0.1, 0.2), v(-L / 2 - 0.62, PIPE_Y, 0.2)); pipe(v(-L / 2 - 0.62, PIPE_Y, 0.2), v(-L / 2 + 0.2, PIPE_Y, 0.2)); pipe(v(-L / 2 + 0.2, PIPE_Y, -0.86), v(-L / 2 + 0.2, PIPE_Y, 0.86));
  for (const z of [-0.86, 0.86]) pipe(v(-L / 2 + 0.2, PIPE_Y, z), v(L / 2 - 0.3, PIPE_Y, z));
  const drops = new Float32Array(DROPS * 3), speed = new Float32Array(DROPS * 3), age = new Float32Array(DROPS);
  const born = (i: number) => {
    const nozzle = i % 12;
    drops.set([-1.75 + (nozzle % 6) * 0.7, PIPE_Y - 0.03, nozzle < 6 ? -0.86 : 0.86], i * 3);
    speed.set([MathUtils.randFloatSpread(0.55), -0.25 - Math.random() * 0.3, MathUtils.randFloatSpread(0.55)], i * 3);
    age[i] = -Math.random() * 0.9;
  };
  for (let i = 0; i < DROPS; i++) {
    born(i);
    // Already falling at the start; for people who asked for no motion this still picture is all they see.
    const t = Math.random() * 0.55;
    for (let a = 0; a < 3; a++) drops[i * 3 + a]! += speed[i * 3 + a]! * t - (a === 1 ? 1.1 * t * t : 0);
    speed[i * 3 + 1]! -= 2.2 * t;
    age[i] = 0;
  }
  const dropGeometry = new BufferGeometry().setAttribute("position", new BufferAttribute(drops, 3));
  const water = new Points(dropGeometry, new PointsMaterial({ color: 0x2f86dc, size: 0.042, transparent: true, opacity: 0.8, depthWrite: false }));
  water.visible = false;
  water.frustumCulled = false;
  scene.add(water);

  // Control box: status LEDs and the display, as on the real board
  const cabinet = new Group();
  cabinet.position.set(L / 2 + 0.5, 0.62, 0.95);
  cabinet.rotation.y = 0.65;
  scene.add(cabinet);
  box(0.78, 0.6, 0.16, mat(0x26322d, { roughness: 0.5 }), 0, 0, 0, cabinet);
  box(0.06, 0.42, 0.06, mat(0x8d9993), 0, -0.48, 0, cabinet);
  const screenCanvas = document.createElement("canvas");
  Object.assign(screenCanvas, { width: 320, height: 128 });
  const screenTexture = new CanvasTexture(screenCanvas);
  screenTexture.colorSpace = SRGBColorSpace;
  const screen = new Mesh(new PlaneGeometry(0.62, 0.25), new MeshBasicMaterial({ map: screenTexture, toneMapped: false }));
  screen.position.set(0, 0.11, 0.085);
  cabinet.add(screen);
  const led = (x: number, color: number) => {
    const m = new MeshStandardMaterial({ color: 0x55605a, emissive: color, emissiveIntensity: 0 });
    const mesh = new Mesh(new SphereGeometry(0.038, 16, 12), m);
    mesh.position.set(x, -0.15, 0.085);
    cabinet.add(mesh);
    return m;
  };
  const green = led(-0.12, 0x22d070), red = led(0.12, 0xff3b30);

  let state: SceneState = { pumpPower: 0, lightPower: 0, isFaded: true, isOnline: false, hasAlert: false, lines: ["", ""] };
  let frame = 0, last = 0, isVisible = true, isDisposed = false;
  const isRunning = () => state.pumpPower > 0 && !state.isFaded && !isCalm;

  function draw(now: number) {
    frame = 0;
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (isRunning()) {
      for (let i = 0; i < DROPS; i++) {
        age[i]! += dt;
        if (age[i]! < 0) continue;
        speed[i * 3 + 1]! -= 2.2 * dt;
        for (let a = 0; a < 3; a++) drops[i * 3 + a]! += speed[i * 3 + a]! * dt;
        if (drops[i * 3 + 1]! < 0.32) born(i);
      }
      dropGeometry.attributes.position!.needsUpdate = true;
    }
    const isMoving = controls.update();
    renderer.render(scene, camera);
    if (isRunning() || isMoving) request();
  }
  function request() {
    if (frame || !isVisible || document.hidden || isDisposed) return;
    frame = requestAnimationFrame(draw);
  }
  controls.addEventListener("change", request);
  const onVisible = () => { last = performance.now(); request(); };
  document.addEventListener("visibilitychange", onVisible);
  const seen = new IntersectionObserver(([e]) => { isVisible = e!.isIntersecting; onVisible(); });
  seen.observe(canvas);
  const size = new ResizeObserver(([e]) => {
    const { width, height } = e!.contentRect;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = width / height < 1.15 ? 44 : 34;
    camera.updateProjectionMatrix();
    request();
  });
  size.observe(canvas.parentElement!);

  return {
    update(next: SceneState) {
      state = next;
      const light = next.isFaded ? 0 : next.lightPower / 100;
      lampMat.emissiveIntensity = light > 0 ? 1.2 + light * 2.2 : 0;
      for (const p of lampLights) p.intensity = light * 22;
      // The room dims a little when the lamp is on, so its light can be seen at all.
      sun.intensity = 2.6 - light * 1.9; sky.intensity = 1.5 - light * 0.9;
      const pump = next.isFaded ? 0 : next.pumpPower / 100;
      pumpMat.emissiveIntensity = pump * 0.9;
      water.visible = pump > 0;
      (water.material as PointsMaterial).opacity = 0.35 + pump * 0.5;
      green.emissiveIntensity = next.isOnline && !next.hasAlert ? 2.2 : 0;
      red.emissiveIntensity = next.hasAlert ? 2.2 : 0;
      const c = screenCanvas.getContext("2d")!;
      c.fillStyle = next.isFaded ? "#33403a" : "#0b5ed0"; c.fillRect(0, 0, 320, 128);
      c.fillStyle = next.isFaded ? "#9fb0a8" : "#ffffff"; c.font = "600 44px ui-monospace, Menlo, monospace"; c.textBaseline = "middle";
      c.fillText(next.lines[0], 22, 40); c.fillText(next.lines[1], 22, 92);
      screenTexture.needsUpdate = true;
      last = performance.now();
      request();
    },
    turn(dx: number) {
      const offset = camera.position.clone().sub(controls.target).applyAxisAngle(new Vector3(0, 1, 0), dx);
      camera.position.copy(controls.target).add(offset);
      request();
    },
    dispose() {
      isDisposed = true;
      cancelAnimationFrame(frame); seen.disconnect(); size.disconnect(); controls.dispose();
      document.removeEventListener("visibilitychange", onVisible);
      scene.traverse((o) => { if (o instanceof Mesh || o instanceof Points) { o.geometry.dispose(); (o.material as Material).dispose(); } });
      leaves.dispose(); screenTexture.dispose(); renderer.dispose();
    },
  };
}
