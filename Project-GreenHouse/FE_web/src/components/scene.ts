// The 3D greenhouse: the instructor's model of the real Farm House board (Meshy AI, from Example/app/public/models),
// with our own light, water and status effects on top. Plain Three.js behind four calls: create, update, turn, dispose.
// Draws only when something moves. The file in public/models was rewritten without meshopt compression (and
// simplified to 70k triangles) because the web's CSP allows no WebAssembly; see Plan/ARCHITECTURE.md.
import {
  ACESFilmicToneMapping, AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, CircleGeometry, Color, CylinderGeometry, Group,
  HemisphereLight, LatheGeometry, LineCurve3, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PMREMGenerator, PointLight, Points,
  PointsMaterial, QuadraticBezierCurve3, Raycaster, Scene, SphereGeometry, Sprite, SpriteMaterial, TextureLoader, TorusGeometry, TubeGeometry, Vector2, Vector3,
  WebGLRenderer, type Material, type Object3D,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader, type GLTFParser } from "three/addons/loaders/GLTFLoader.js";

export interface SceneState { pumpPower: number; lightPower: number; isFaded: boolean; isOnline: boolean; hasAlert: boolean; isPumpFault: boolean }

// Where the parts of the real board sit on the model (model units: x right, y up, z towards the viewer).
// Measured by the instructor on the same model (Example/app/public/twin.js).
const SPOT = {
  pump: [0.43, -0.44, 0.40], plant: [0.14, -0.50, -0.12], nozzle: [0.14, 0.02, -0.12],
  hose: [[0.43, -0.40, 0.40], [0.36, -0.40, 0.20], [0.34, -0.32, -0.30], [0.30, -0.02, -0.30], [0.20, 0.08, -0.20], [0.14, 0.08, -0.12], [0.14, 0.04, -0.12]],
  ledR: [-0.42, -0.33, 0.60], ledG: [-0.34, -0.33, 0.60],
  strip: [[[-0.22, 0.45, -0.50], [0.62, 0.45, -0.50]], [[-0.22, 0.45, -0.14], [0.62, 0.45, -0.14]]],
} as const;
const V = (a: readonly number[]) => new Vector3(a[0], a[1], a[2]);
const CAMERA = new Vector3(1.7, 1.1, 2.1), TARGET = new Vector3(0, -0.05, 0);
const WATER = 0x1f6fd0, LAMP = 0xffd27a;
const DROPS = 140, POT_H = 0.13, POT_R = 0.085;

export function createScene(canvas: HTMLCanvasElement, isCalm: boolean, onLoaded: (error: unknown) => void) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = ACESFilmicToneMapping;
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const sky = new HemisphereLight(0xffffff, 0x8a9a90, 0.9);
  scene.add(sky);
  const camera = new PerspectiveCamera(40, 1, 0.01, 50);
  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enablePan: false, minDistance: 1.2, maxDistance: 6, minPolarAngle: 0.3, maxPolarAngle: 1.62, enableDamping: !isCalm });
  controls.target.copy(TARGET);
  // One finger scrolls the page on a phone; the model turns with sideways drags.
  canvas.style.touchAction = "pan-y";

  const floor = new Mesh(new CircleGeometry(2.4, 64), new MeshStandardMaterial({ color: 0xd3dfd6, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.67;
  scene.add(floor);
  const glow = (color: number) => new MeshBasicMaterial({ color, transparent: true, opacity: 0.9, toneMapped: false });

  // Ceiling light: two strips under the roof, as bright as its power
  const stripMat = glow(0x3a3a32);
  const lamps: PointLight[] = [];
  for (const [a, b] of SPOT.strip) {
    scene.add(new Mesh(new TubeGeometry(new LineCurve3(V(a), V(b)), 8, 0.012, 8), stripMat));
    for (const t of [0.2, 0.8]) { const l = new PointLight(LAMP, 0, 1.6); l.position.copy(V(a).lerp(V(b), t)); scene.add(l); lamps.push(l); }
  }

  // Status LEDs on the board: a glowing bead with a halo
  const halo = (() => {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d")!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.25, "rgba(255,255,255,.55)"); r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return new CanvasTexture(c);
  })();
  const led = (at: readonly number[], color: number) => {
    const bead = new Mesh(new SphereGeometry(0.026, 18, 12), glow(0x333333));
    const ring = new Sprite(new SpriteMaterial({ map: halo, color, blending: AdditiveBlending, depthWrite: false, transparent: true }));
    bead.position.copy(V(at)); ring.position.copy(bead.position); ring.scale.setScalar(0.18);
    scene.add(bead, ring);
    return (on: boolean) => { (bead.material as MeshBasicMaterial).color.set(on ? color : 0x333333); ring.visible = on; };
  };
  const setGreen = led(SPOT.ledG, 0x31e06a), setRed = led(SPOT.ledR, 0xff3b2f);

  // Pump: a ring that is grey when stopped, blue and breathing when running, red on a fault
  const pumpRing = new Mesh(new TorusGeometry(0.075, 0.009, 10, 48), glow(0x666666));
  pumpRing.position.copy(V(SPOT.pump)); pumpRing.rotation.x = Math.PI / 2;
  scene.add(pumpRing);

  // A pot under the nozzle, so the water has somewhere to go
  const plant = new Group();
  plant.position.copy(V(SPOT.plant)); plant.scale.setScalar(1.25);
  const profile = [[0, 0], [POT_R * 0.72, 0], [POT_R, POT_H], [POT_R * 1.1, POT_H], [POT_R * 1.1, POT_H + 0.016], [POT_R * 0.96, POT_H + 0.016]];
  plant.add(new Mesh(new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)), 40), new MeshStandardMaterial({ color: 0xb8643c, roughness: 0.85 })));
  const soilMat = new MeshStandardMaterial({ color: 0x6b4a30, roughness: 1 });
  const soil = new Mesh(new CircleGeometry(POT_R * 0.98, 32), soilMat);
  soil.rotation.x = -Math.PI / 2; soil.position.y = POT_H - 0.006;
  plant.add(soil);
  const leafMat = new MeshStandardMaterial({ color: 0x3f9e3a, roughness: 0.6 }), stemMat = new MeshStandardMaterial({ color: 0x55802c, roughness: 0.7 });
  const leafGeo = new SphereGeometry(1, 14, 8).scale(0.024, 0.004, 0.045).translate(0, 0, 0.042);
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4, h = 0.07 + (((i * 37) % 11) / 11) * 0.11, r = 0.015 + (((i * 53) % 7) / 7) * 0.045;
    const tip = new Vector3(Math.cos(a) * r, POT_H + h, Math.sin(a) * r);
    plant.add(new Mesh(new TubeGeometry(new QuadraticBezierCurve3(new Vector3(0, POT_H, 0), new Vector3(0, POT_H + h * 0.7, 0), tip), 10, 0.0035, 6), stemMat));
    const leaf = new Mesh(leafGeo, leafMat);
    leaf.position.copy(tip);
    leaf.lookAt(tip.clone().add(new Vector3(Math.cos(a), 0.5 + (i % 3) * 0.3, Math.sin(a))));
    plant.add(leaf);
  }
  scene.add(plant);

  // Hose from the pump to the nozzle, blue while water flows, and the spray itself
  const hoseMat = new MeshStandardMaterial({ color: 0xbfd6e6, roughness: 0.3, transparent: true, opacity: 0.6 });
  scene.add(new Mesh(new TubeGeometry(new CatmullRomCurve3(SPOT.hose.map(V)), 80, 0.007, 8), hoseMat));
  const nozzle = new Mesh(new CylinderGeometry(0.008, 0.02, 0.03, 16), new MeshStandardMaterial({ color: 0x8a9099, metalness: 0.6, roughness: 0.35 }));
  nozzle.position.copy(V(SPOT.nozzle));
  scene.add(nozzle);
  const dropGeo = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(DROPS * 3), 3));
  const water = new Points(dropGeo, new PointsMaterial({ color: 0x6fb8ff, size: 0.014, transparent: true, opacity: 0.85, depthWrite: false }));
  water.visible = false; water.frustumCulled = false;
  scene.add(water);
  // Fixed seeds: the same spray every time, and a still picture for people who asked for no motion.
  const seeds = Array.from({ length: DROPS }, (_, i) => [((i * 0.6180339) % 1), ((i * 2.399) % (2 * Math.PI)), Math.sqrt(((i * 0.7548776) % 1))] as const);
  const placeDrops = (t: number, speed: number) => {
    const a = dropGeo.attributes.position as BufferAttribute;
    const fall = SPOT.nozzle[1] - 0.015 - (plant.position.y + POT_H * plant.scale.y), spread = POT_R * plant.scale.x * 0.85;
    seeds.forEach(([s0, ang, rad], i) => {
      const f = (t * speed + s0) % 1;
      a.setXYZ(i, SPOT.nozzle[0] + Math.cos(ang) * rad * spread * f, SPOT.nozzle[1] - 0.015 - fall * f * f, SPOT.nozzle[2] + Math.sin(ang) * rad * spread * f);
    });
    a.needsUpdate = true;
  };

  let state: SceneState = { pumpPower: 0, lightPower: 0, isFaded: true, isOnline: false, hasAlert: false, isPumpFault: false };
  let frame = 0, isVisible = true, isDisposed = false, isPlaced = false;
  const start = performance.now();
  const isRunning = () => state.pumpPower > 0 && !state.isFaded && !isCalm;

  function draw(now: number) {
    frame = 0;
    const t = (now - start) / 1000;
    if (isRunning()) {
      placeDrops(t, 0.5 + state.pumpPower / 100);
      pumpRing.scale.setScalar(1 + 0.25 * Math.sin(t * 8));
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
  const onVisible = () => request();
  document.addEventListener("visibilitychange", onVisible);
  const seen = new IntersectionObserver(([e]) => { isVisible = e!.isIntersecting; onVisible(); });
  seen.observe(canvas);
  const size = new ResizeObserver(([e]) => {
    const { width, height } = e!.contentRect;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    // Step back on narrow screens so the whole board stays in view.
    if (!isPlaced) { camera.position.copy(CAMERA).multiplyScalar(Math.max(1, 1.05 / camera.aspect)); controls.update(); isPlaced = true; }
    request();
  });
  size.observe(canvas.parentElement!);

  // Textures through <img>, not fetch(): the CSP allows blob: images but not blob: fetches.
  const loader = new GLTFLoader().register((parser: GLTFParser) => {
    (parser as unknown as { textureLoader: TextureLoader }).textureLoader = new TextureLoader(parser.options.manager);
    return { name: "IMAGE_ELEMENT_TEXTURES" };
  });
  loader.load("/models/nhakinh.glb", (gltf) => {
    if (isDisposed) return;
    scene.add(gltf.scene);
    // Stand the pot on the model's own floor.
    const hit = new Raycaster(new Vector3(SPOT.plant[0], 0.2, SPOT.plant[2]), new Vector3(0, -1, 0)).intersectObject(gltf.scene, true)[0];
    if (hit) plant.position.y = hit.point.y;
    placeDrops(0.37, 1);
    onLoaded(null);
    request();
  }, undefined, (error) => onLoaded(error));

  return {
    update(next: SceneState) {
      state = next;
      const light = next.isFaded ? 0 : next.lightPower / 100;
      stripMat.color.set(light > 0 ? new Color(0x5a4a2a).lerp(new Color(0xfff4d0), 0.35 + light * 0.65) : 0x3a3a32);
      for (const l of lamps) l.intensity = light * 2.2;
      const pump = next.isFaded ? 0 : next.pumpPower / 100;
      water.visible = pump > 0;
      hoseMat.color.set(pump > 0 ? 0x4aa3ff : 0xbfd6e6);
      soilMat.color.set(pump > 0 ? 0x3a2415 : 0x6b4a30);
      (pumpRing.material as MeshBasicMaterial).color.set(next.isPumpFault ? 0xff4433 : pump > 0 ? WATER : 0x666666);
      if (pump === 0) pumpRing.scale.setScalar(1);
      setGreen(!next.isFaded && next.isOnline && !next.hasAlert);
      setRed(next.hasAlert);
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
      scene.traverse((o: Object3D) => {
        if (!(o instanceof Mesh || o instanceof Points || o instanceof Sprite)) return;
        o.geometry.dispose();
        for (const m of [o.material].flat() as Material[]) { for (const v of Object.values(m)) if (v && typeof v === "object" && "isTexture" in v) (v as { dispose: () => void }).dispose(); m.dispose(); }
      });
      halo.dispose(); pmrem.dispose(); scene.environment?.dispose(); renderer.dispose();
    },
  };
}
