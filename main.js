import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const $ = (id) => document.getElementById(id);
const V3 = THREE.Vector3;
const DEBUG = /debug/.test(location.hash);
const BUILD = '20261211-1805';
const tickers = [];
const colliders = []; // solid things for the walk-around mode: {x, z, r}

// ---------- seeded random ----------
let seed = 20261217;
function rnd() { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const rr = (a, b) => a + (b - a) * rnd();
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const damp = (k, dt) => 1 - Math.exp(-k * dt);

// ---------- renderer ----------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  $('err').style.display = 'grid'; throw e;
}
let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.localClippingEnabled = true; // used to take the slice out of the cake
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.05, 200);
camera.position.set(3, 1.6, 6);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.4;
scene.fog = new THREE.Fog(0x4a3f63, 14, 58);

// ---------- canvas textures ----------
function canvasTex(size, draw, repeat = 1) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); draw(g, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.anisotropy = 4;
  return t;
}
function speckle(g, s, base, cols, n, rmax) {
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  for (let i = 0; i < n; i++) { g.fillStyle = cols[(rnd() * cols.length) | 0]; g.globalAlpha = rr(0.25, 0.8); const r = rr(0.5, rmax); g.beginPath(); g.arc(rnd() * s, rnd() * s, r, 0, 7); g.fill(); }
  g.globalAlpha = 1;
}
const grassTex = canvasTex(256, (g, s) => speckle(g, s, '#6e8d45', ['#5d7d39', '#7f9f52', '#4f6e30', '#8aa85b', '#6a7f3f'], 2600, 2.2), 46);
const stoneTex = canvasTex(128, (g, s) => speckle(g, s, '#8f8c86', ['#7a7771', '#a19e97', '#6d6a64', '#868e7a'], 900, 2.5));
const gravelTex = canvasTex(256, (g, s) => {
  speckle(g, s, '#d9d4c9', ['#c9c3b6', '#e6e1d7', '#bfb8aa', '#cfc9bd'], 3500, 1.6);
  g.strokeStyle = 'rgba(150,142,128,.35)'; g.lineWidth = 2;
  for (let y = 6; y < s; y += 12) { g.beginPath(); for (let x = 0; x <= s; x += 8) g.lineTo(x, y + Math.sin(x * 0.05) * 1.5); g.stroke(); }
}, 6);
function radialTex(inner, outer, size = 64) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, inner); gr.addColorStop(1, outer); g.fillStyle = gr; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const softTex = radialTex('rgba(255,255,255,1)', 'rgba(255,255,255,0)');
const glowTex = radialTex('rgba(255,200,120,1)', 'rgba(255,140,40,0)');
const rippleTex = (() => {
  const s = 256, c = document.createElement('canvas'); c.width = c.height = s; const g = c.getContext('2d');
  const img = g.createImageData(s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const a = Math.sin((x / s) * Math.PI * 8 + Math.sin((y / s) * Math.PI * 6) * 1.5);
    const b = Math.sin((y / s) * Math.PI * 10 + Math.cos((x / s) * Math.PI * 4) * 1.2);
    const i = (y * s + x) * 4; img.data[i] = 128 + a * 50; img.data[i + 1] = 128 + b * 50; img.data[i + 2] = 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 3); return t;
})();

// ---------- evening sky ----------
const skyU = { sunDir: { value: new V3(-0.55, 0.035, -0.83).normalize() }, flash: { value: new THREE.Color(0, 0, 0) } };
{
  const sky = new THREE.Mesh(new THREE.SphereGeometry(150, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
    vertexShader: 'varying vec3 vD; void main(){ vD=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 vD; uniform vec3 sunDir; uniform vec3 flash;
      float h21(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      void main(){ vec3 d=normalize(vD); float h=clamp(d.y,-0.2,1.0);
        vec3 hor=vec3(1.0,0.52,0.28), low=vec3(0.78,0.36,0.42), mid=vec3(0.30,0.20,0.42), top=vec3(0.04,0.05,0.16);
        vec3 c=mix(hor,low,smoothstep(0.0,0.05,h)); c=mix(c,mid,smoothstep(0.04,0.16,h)); c=mix(c,top,smoothstep(0.13,0.5,h));
        float s=max(dot(d,sunDir),0.0); c+=vec3(1.0,0.55,0.25)*pow(s,40.0)*0.7+vec3(1.0,0.5,0.3)*pow(s,5.0)*0.18;
        vec2 g=floor(vec2(atan(d.z,d.x)*180.0, asin(d.y)*180.0)); float st=step(0.9965,h21(g))*smoothstep(0.15,0.45,h);
        c+=vec3(0.9,0.92,1.0)*st*(0.55+0.45*h21(g+3.1));
        c+=flash*smoothstep(-0.05,0.5,h);
        gl_FragColor=vec4(c,1.0); }`
  }));
  sky.renderOrder = -1; scene.add(sky);
}

// ---------- lights ----------
scene.add(new THREE.HemisphereLight(0x8a86c8, 0x3a2c2a, 0.9));
const sun = new THREE.DirectionalLight(0xffb98a, 1.35);
sun.position.set(-5.5, 5.0, 7.5); sun.target.position.set(-3, 0, 0);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -9, right: 6, top: 6, bottom: -5, near: 1, far: 30 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);
// warm glow on the cake area (like lantern light)
const fill = new THREE.PointLight(0xffb070, 1.6, 4.5, 1.6); fill.position.set(0.7, 1.25, 1.3); scene.add(fill);

// ---------- ground ----------
{
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const court = new THREE.Mesh(new THREE.CircleGeometry(2.6, 64), new THREE.MeshStandardMaterial({ map: gravelTex, roughness: 0.95 }));
  court.visible = false; // he stands on plain grass
}
// stepping-stone path along z = 0, built from the entry gate to the exit gate once the start point is known
function buildPath(xa, xb) {
  const sg = new THREE.CylinderGeometry(0.24, 0.26, 0.018, 10, 1);
  const p = sg.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), k = 1 + (Math.sin(Math.atan2(z, x) * 3) * 0.08); p.setX(i, x * k); p.setZ(i, z * k * 0.82); }
  sg.computeVertexNormals();
  const n = Math.max(2, Math.round((xb - xa) / 0.47) + 1), step = (xb - xa) / (n - 1);
  const stones = new THREE.InstancedMesh(sg, new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.92 }), n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();
  for (let i = 0; i < n; i++) {
    const s = rr(0.85, 1.1); q.setFromAxisAngle(new V3(0, 1, 0), rr(0, 6.28));
    m.compose(new V3(xa + i * step, 0.006, rr(-0.06, 0.06)), q, new V3(s, 1, s)); stones.setMatrixAt(i, m);
  }
  stones.receiveShadow = true; scene.add(stones);
}

// ---------- sakura trees (one draw call for wood, one for blossoms) ----------
const woodGeoms = [], bloomM = [], bloomC = [];
function makeTree(base, height, lean, palette, bloomScale = 1, depthMax = 4) {
  colliders.push({ x: base.x + lean.x * 0.4, z: base.z + lean.z * 0.4, r: 0.28 });
  const up = new V3(0, 1, 0);
  function branch(start, dir, len, rad, depth) {
    const end = start.clone().addScaledVector(dir, len);
    const g = new THREE.CylinderGeometry(rad * 0.7, rad, len, 7, 1);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
    g.translate((start.x + end.x) / 2, (start.y + end.y) / 2, (start.z + end.z) / 2);
    woodGeoms.push(g);
    if (depth === 0) {
      const k = Math.round(rr(9, 15));
      for (let i = 0; i < k; i++) {
        const p = end.clone().add(new V3(rr(-1, 1), rr(-0.5, 0.8), rr(-1, 1)).multiplyScalar(0.32 * bloomScale));
        const s = rr(0.09, 0.2) * bloomScale;
        bloomM.push(new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(rr(0, 6), rr(0, 6), rr(0, 6))), new V3(s, s * rr(0.8, 1.1), s)));
        bloomC.push(new THREE.Color(palette[(rnd() * palette.length) | 0]));
      }
      return;
    }
    const kids = depth > 2 ? 2 + (rnd() < 0.5 ? 1 : 0) : 2 + (rnd() < 0.7 ? 1 : 0);
    for (let i = 0; i < kids; i++) {
      const ax = new V3(rr(-1, 1), 0, rr(-1, 1)).normalize();
      const nd = dir.clone().applyAxisAngle(ax, rr(0.45, 0.95));
      nd.y = nd.y * 0.75 + 0.18; nd.normalize();
      branch(end, nd, len * rr(0.64, 0.78), rad * 0.62, depth - 1);
    }
  }
  const d0 = new V3(lean.x, 1, lean.z).normalize();
  branch(base.clone(), d0, height * 0.42, height * 0.055, depthMax);
}
const PINKS = [0xf9c9d8, 0xf5afc6, 0xfde4ec, 0xf7bcd0, 0xf2a3bd, 0xffeef3];
const REDS = [0xc8361f, 0xd9502a, 0xe2702f, 0xb52a1c];
[[-2.3, -3.2, 4.4, [0.35, 0, 0.15]], [3.1, -2.8, 3.9, [-0.25, 0, 0.1]], [-7.6, -3.2, 4.1, [0.1, 0, 0.2]], [-11.2, 1.6, 3.7, [0.2, 0, -0.1]],
 [6.35, 0.9, 3.3, [-0.2, 0, 0]], [-8.2, 8.2, 3.4, [0.1, 0, -0.2]], [4.2, 8.4, 3.1, [-0.1, 0, -0.2]], [-13.5, -4.5, 4.2, [0.2, 0, 0.1]]]
  .forEach(([x, z, h, l]) => makeTree(new V3(x, 0, z), h, new V3(l[0], 0, l[2]), PINKS));
makeTree(new V3(-9.6, 0, -1.4), 2.4, new V3(0.1, 0, 0.1), REDS, 0.8, 3);
makeTree(new V3(4.3, 0, -1.3), 2.2, new V3(-0.1, 0, 0.1), REDS, 0.8, 3);
{
  const wood = new THREE.Mesh(mergeGeometries(woodGeoms), new THREE.MeshStandardMaterial({ color: 0x3e2c25, roughness: 0.9 }));
  wood.castShadow = true; wood.receiveShadow = true; scene.add(wood);
  const bl = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.75, emissive: 0x3a0f1e, emissiveIntensity: 0.35 }), bloomM.length);
  bloomM.forEach((mm, i) => { bl.setMatrixAt(i, mm); bl.setColorAt(i, bloomC[i]); });
  bl.castShadow = true; scene.add(bl);
}

// ---------- koi pond, bridge, rocks ----------
const koi = [];
// the arched bridge spans the pond along x and reaches past the rim on both sides, so it can be walked across
const BRIDGE = { x: -5.0, z: -2.3, L: 4.7, H: 0.42, half: 0.22 };
function bridgeY(x) { const t = (x - (BRIDGE.x - BRIDGE.L / 2)) / BRIDGE.L; return t <= 0 || t >= 1 ? 0 : 0.085 + Math.sin(Math.PI * t) * BRIDGE.H; }
{
  const P = new V3(-5.0, 0, -2.3);
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(1.35, 48), new THREE.MeshStandardMaterial({ color: 0x1f3a37, roughness: 1 }));
  bottom.rotation.x = -Math.PI / 2; bottom.scale.set(1.45, 1, 1); bottom.position.set(P.x, -0.14, P.z); scene.add(bottom);
  const rim = new THREE.Mesh(new THREE.RingGeometry(1.3, 1.45, 48, 1), new THREE.MeshStandardMaterial({ color: 0x4d4a42, roughness: 1 }));
  rim.rotation.x = -Math.PI / 2; rim.scale.set(1.45, 1, 1); rim.position.set(P.x, 0.006, P.z); scene.add(rim);
  const water = new THREE.Mesh(new THREE.CircleGeometry(1.32, 48), new THREE.MeshPhysicalMaterial({ color: 0x2f7d86, roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.78, normalMap: rippleTex, normalScale: new THREE.Vector2(0.25, 0.25), envMapIntensity: 1.2 }));
  water.rotation.x = -Math.PI / 2; water.scale.set(1.45, 1, 1); water.position.set(P.x, 0.01, P.z); scene.add(water);
  water.userData.tick = (t) => { rippleTex.offset.set(t * 0.02, t * 0.013); };
  tickers.push(water.userData.tick);
  const rockG = new THREE.DodecahedronGeometry(1, 0), rockM = new THREE.MeshStandardMaterial({ color: 0x77776d, roughness: 0.95, flatShading: true });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * 6.283 + rr(-0.1, 0.1), r = rr(0.14, 0.3);
    if (i === 0 || i === 8) continue; // keep the bridge ends clear
    const rk = new THREE.Mesh(rockG, rockM); rk.scale.set(r * rr(1, 1.5), r * rr(0.5, 0.8), r);
    rk.position.set(P.x + Math.cos(a) * 1.42 * 1.45, r * 0.25, P.z + Math.sin(a) * 1.42); rk.rotation.y = rr(0, 6);
    rk.castShadow = rk.receiveShadow = true; scene.add(rk);
  }
  const cols = [[0xff7a1a, 0xffffff], [0xffffff, 0xe8381c], [0xff9a2e, 0xff9a2e], [0xf2f2f2, 0x222222], [0xff6a10, 0xffffff]];
  cols.forEach(([a, b], i) => {
    const f = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.16, 4, 10), new THREE.MeshStandardMaterial({ color: a, roughness: 0.5 }));
    body.rotation.z = Math.PI / 2; body.scale.set(1, 1, 0.75); f.add(body);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.09, 4), new THREE.MeshStandardMaterial({ color: b, roughness: 0.5 }));
    tail.rotation.z = Math.PI / 2; tail.scale.set(1, 1, 0.3); tail.position.x = -0.14; f.add(tail);
    f.position.y = -0.06; scene.add(f);
    koi.push({ f, tail, ph: i * 1.3, rx: rr(0.5, 1.4), rz: rr(0.35, 0.9), sp: rr(0.25, 0.45) * (i % 2 ? 1 : -1), c: P });
  });
  // red arched bridge over the pond
  const red = new THREE.MeshStandardMaterial({ color: 0xb22a1f, roughness: 0.45 });
  const L = BRIDGE.L, N = 20, br = new THREE.Group();
  for (let i = 0; i < N; i++) {
    const t = (i + 0.5) / N, x = -L / 2 + t * L, y = 0.06 + Math.sin(Math.PI * t) * 0.42;
    const pl = new THREE.Mesh(new THREE.BoxGeometry(L / N + 0.01, 0.05, 0.78), red);
    pl.position.set(x, y, 0); pl.rotation.z = -Math.cos(Math.PI * t) * 0.42 * Math.PI / L * 1.2; pl.castShadow = pl.receiveShadow = true; br.add(pl);
  }
  for (const side of [-0.37, 0.37]) {
    const pts = []; for (let i = 0; i <= 24; i++) { const t = i / 24; pts.push(new V3(-L / 2 + t * L, 0.42 + Math.sin(Math.PI * t) * 0.42, side)); }
    const rail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.025, 8), red); rail.castShadow = true; br.add(rail);
    for (let i = 0; i <= 6; i++) {
      const t = i / 6, x = -L / 2 + t * L, y0 = 0.06 + Math.sin(Math.PI * t) * 0.42;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 8), red); post.position.set(x, y0 + 0.2, side); post.castShadow = true; br.add(post);
      if (i === 0 || i === 6) { const cap = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), new THREE.MeshStandardMaterial({ color: 0xc9a14a, metalness: 0.8, roughness: 0.3 })); cap.position.set(x, y0 + 0.43, side); br.add(cap); }
    }
  }
  br.position.set(P.x, 0, P.z); scene.add(br);
}

// ---------- stone lanterns ----------
function lantern(x, z, s = 1) {
  colliders.push({ x, z, r: 0.3 * s });
  const st = new THREE.MeshStandardMaterial({ color: 0x8e8b84, roughness: 0.95 }), g = new THREE.Group();
  const parts = [[new THREE.CylinderGeometry(0.2, 0.24, 0.12, 6), 0.06], [new THREE.CylinderGeometry(0.06, 0.075, 0.5, 8), 0.37], [new THREE.CylinderGeometry(0.22, 0.17, 0.08, 6), 0.66], [new THREE.CylinderGeometry(0.15, 0.15, 0.22, 6), 0.81], [new THREE.ConeGeometry(0.33, 0.2, 6), 1.02], [new THREE.SphereGeometry(0.05, 10, 8), 1.15]];
  parts.forEach(([geo, y]) => { const m = new THREE.Mesh(geo, st); m.position.y = y; m.castShadow = m.receiveShadow = true; g.add(m); });
  const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.12, 6), new THREE.MeshStandardMaterial({ color: 0xffd39a, emissive: 0xffa24a, emissiveIntensity: 2.2 }));
  glow.position.y = 0.81; g.add(glow);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5, toneMapped: false }));
  halo.scale.set(0.7, 0.7, 1); halo.position.y = 0.81; g.add(halo);
  g.position.set(x, 0, z); g.scale.setScalar(s); scene.add(g);
}
lantern(-2.1, -1.35, 0.9); lantern(1.95, -1.45, 0.9); lantern(-7.0, -0.9); lantern(-3.2, -3.4, 0.8);

// ---------- bamboo fence + groves + hills ----------
{
  const n = 140, pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, 1.35, 8), new THREE.MeshStandardMaterial({ color: 0xb79c5e, roughness: 0.8 }), n);
  const m = new THREE.Matrix4();
  for (let i = 0; i < n; i++) { m.makeTranslation(-16 + i * 0.17, 0.675, -5.6 + Math.sin(i * 0.3) * 0.03); pole.setMatrixAt(i, m); }
  pole.castShadow = true; scene.add(pole);
  // fence the other three sides too: left, right and front, with a gap-free run of poles and two ties
  const runs = [[new V3(-14.6, 0, -5.6), new V3(-14.6, 0, 7.1)], [new V3(7.6, 0, -5.6), new V3(7.6, 0, 7.1)], [new V3(-14.6, 0, 7.1), new V3(7.6, 0, 7.1)]];
  const total = runs.reduce((s, [a, b]) => s + Math.ceil(a.distanceTo(b) / 0.17), 0);
  const pole2 = new THREE.InstancedMesh(pole.geometry, pole.material, total); let k = 0;
  const tieM = new THREE.MeshStandardMaterial({ color: 0x4a3b2a });
  for (const [a, b] of runs) {
    const L = a.distanceTo(b), n2 = Math.ceil(L / 0.17), dir = b.clone().sub(a).normalize(), side = new V3(-dir.z, 0, dir.x);
    for (let i = 0; i < n2; i++) { const p = a.clone().addScaledVector(dir, i * 0.17).addScaledVector(side, Math.sin(i * 0.3) * 0.03); m.makeTranslation(p.x, 0.675, p.z); pole2.setMatrixAt(k++, m); }
    for (const y of [0.45, 1.05]) { const tie = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, L, 6), tieM); tie.position.copy(a.clone().lerp(b, 0.5)).addScaledVector(side, 0.07); tie.position.y = y;
      tie.quaternion.setFromUnitVectors(new V3(0, 1, 0), dir); scene.add(tie); }
  }
  pole2.castShadow = true; pole2.receiveShadow = true; scene.add(pole2);
  for (const y of [0.45, 1.05]) { const tie = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 24, 6), new THREE.MeshStandardMaterial({ color: 0x4a3b2a })); tie.rotation.z = Math.PI / 2; tie.position.set(-4.2, y, -5.53); scene.add(tie); }
  const sN = 60, stalk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.045, 0.05, 1, 8), new THREE.MeshStandardMaterial({ color: 0x6e8f3a, roughness: 0.6 }), sN);
  const leafM = [], q = new THREE.Quaternion();
  for (let i = 0; i < sN; i++) {
    const gx = [-12.5, -1.5, 6.5][i % 3] + rr(-1.4, 1.4), gz = -6.4 + rr(-0.6, 0.6), h = rr(4.5, 7.5);
    q.setFromEuler(new THREE.Euler(rr(-0.06, 0.06), 0, rr(-0.06, 0.06)));
    m.compose(new V3(gx, h / 2, gz), q, new V3(1, h, 1)); stalk.setMatrixAt(i, m);
    for (let k = 0; k < 5; k++) leafM.push(new THREE.Matrix4().compose(new V3(gx + rr(-0.6, 0.6), h * rr(0.6, 1.02), gz + rr(-0.6, 0.6)), q, new V3(rr(0.25, 0.45), rr(0.15, 0.3), rr(0.25, 0.45))));
  }
  scene.add(stalk);
  const leaves = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x7fa04a, roughness: 0.8, flatShading: true }), leafM.length);
  leafM.forEach((mm, i) => leaves.setMatrixAt(i, mm)); scene.add(leaves);
  // Mount Fuji far behind the garden: the classic concave cone with a flat crater top and a snow cap streaked down its gullies
  {
    const R = 78, H = 34, SEG = 160, RINGS = 46, pos = [], col = [], idx = [];
    const body = new THREE.Color(0x4c4d82), base = new THREE.Color(0x35345e), snow = new THREE.Color(0xfbe3ec), snowShade = new THREE.Color(0xa9a6d0);
    for (let i = 0; i <= RINGS; i++) {
      const h = i / RINGS;
      for (let j = 0; j <= SEG; j++) {
        const a = (j / SEG) * Math.PI * 2;
        const gully = Math.sin(a * 23) * 0.5 + Math.sin(a * 41 + 1.3) * 0.3 + Math.sin(a * 7 + 0.4) * 0.2; // ridges and gullies down the slopes
        const r = (0.055 + 0.945 * Math.pow(1 - h, 1.75)) * R * (1 + gully * 0.018 * (1 - h) * Math.min(1, h * 4));
        const y = h * H + (h > 0.985 ? -0.6 : 0);
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
        const line = 0.64 - 0.13 * (0.5 + 0.5 * gully) - 0.04 * Math.sin(a * 3); // snow reaches further down the gullies
        const side = Math.max(0, Math.sin(a + 0.9)); // the side facing away from the sunset is in shade
        const c = h > line ? snow.clone().lerp(snowShade, side * 0.55) : base.clone().lerp(body, Math.min(1, h * 2.2)).multiplyScalar(1 - side * 0.25);
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < RINGS; i++) for (let j = 0; j < SEG; j++) { const p = i * (SEG + 1) + j, q = p + SEG + 1; idx.push(p, q, p + 1, p + 1, q, q + 1); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const fuji = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
    fuji.position.set(22, -4, -118); scene.add(fuji);
  }
}

// ---------- falling petals ----------
const PET = 420;
// a real sakura petal: rounded, narrow at the base, with the little notch at the tip, slightly cupped
const petalGeo = (() => {
  const s = new THREE.Shape(), L = 0.026, W = 0.0115;
  s.moveTo(0, 0);
  s.bezierCurveTo(W * 0.55, L * 0.12, W * 1.05, L * 0.45, W * 0.9, L * 0.8);
  s.quadraticCurveTo(W * 0.62, L * 1.0, W * 0.22, L * 0.96);
  s.lineTo(0, L * 0.84);
  s.lineTo(-W * 0.22, L * 0.96);
  s.quadraticCurveTo(-W * 0.62, L * 1.0, -W * 0.9, L * 0.8);
  s.bezierCurveTo(-W * 1.05, L * 0.45, -W * 0.55, L * 0.12, 0, 0);
  const g = new THREE.ShapeGeometry(s, 8), p = g.attributes.position, col = [];
  const base = new THREE.Color(0xf08aa8), tip = new THREE.Color(0xfff0f4), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setZ(i, (x / W) * (x / W) * 0.0035 + (y / L) * 0.002); // cupped and gently curled
    c.copy(base).lerp(tip, Math.min(1, Math.pow(y / L, 0.7))); col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.translate(0, -L * 0.45, 0); g.computeVertexNormals(); return g;
})();
const petals = new THREE.InstancedMesh(petalGeo, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6, emissive: 0x3a1020, emissiveIntensity: 0.35 }), PET);
const pState = [];
const focus = new V3(-2, 0, 0);
function spawnPetal(p, anywhere) {
  p.x = focus.x + rr(-5, 5); p.z = focus.z + rr(-4, 4); p.y = anywhere ? rr(0, 4.5) : rr(3.5, 5);
  p.vy = rr(0.25, 0.45); p.ph = rr(0, 6); p.rx = rr(0, 6); p.ry = rr(0, 6); p.sp = rr(1, 3);
}
for (let i = 0; i < PET; i++) { const p = {}; spawnPetal(p, true); pState.push(p); }
petals.frustumCulled = false; scene.add(petals);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new V3(1, 1, 1), _p = new V3();
function tickPetals(dt, t) {
  for (let i = 0; i < PET; i++) {
    const p = pState[i];
    p.y -= p.vy * dt; p.x += (Math.sin(t * 0.9 + p.ph) * 0.25 + 0.12) * dt; p.z += Math.cos(t * 0.7 + p.ph) * 0.15 * dt;
    p.rx += p.sp * dt; p.ry += p.sp * 0.7 * dt;
    if (p.y < 0.01 || Math.abs(p.x - focus.x) > 7) spawnPetal(p, false);
    _e.set(p.rx, p.ry, 0); _q.setFromEuler(_e); _p.set(p.x, p.y, p.z); _m.compose(_p, _q, _s); petals.setMatrixAt(i, _m);
  }
  petals.instanceMatrix.needsUpdate = true;
}

// ---------- torii gates + hanging paper lanterns ----------
const lanternSwing = [];
function torii(x) {
  const g = new THREE.Group(), W = 1.3, H = 1.78;
  colliders.push({ x, z: -W / 2, r: 0.12 }, { x, z: W / 2, r: 0.12 });
  const red = new THREE.MeshStandardMaterial({ color: 0xd23a1e, roughness: 0.5 });
  const blk = new THREE.MeshStandardMaterial({ color: 0x1b1515, roughness: 0.6 });
  for (const z of [-W / 2, W / 2]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.052, H, 16), red); p.position.set(0, H / 2, z); g.add(p);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.068, 0.12, 16), blk); base.position.set(0, 0.06, z); g.add(base);
  }
  const nuki = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, W + 0.36), red); nuki.position.y = 1.43; g.add(nuki);
  const strut = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.09), red); strut.position.y = 1.57; g.add(strut);
  const bend = (geo, k) => { const a = geo.attributes.position, L = (W + 0.8) / 2; for (let i = 0; i < a.count; i++) { const z = a.getZ(i) / L; a.setY(i, a.getY(i) + k * Math.pow(Math.abs(z), 3)); } geo.computeVertexNormals(); return geo; };
  const shimaki = new THREE.Mesh(bend(new THREE.BoxGeometry(0.085, 0.07, W + 0.66, 1, 1, 24), 0.06), red); shimaki.position.y = 1.71; g.add(shimaki);
  const kasagi = new THREE.Mesh(bend(new THREE.BoxGeometry(0.11, 0.065, W + 0.8, 1, 1, 24), 0.1), blk); kasagi.position.y = 1.775; g.add(kasagi);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  g.position.set(x, 0, 0); scene.add(g);
}
const ribTex = (() => {
  const c = document.createElement('canvas'); c.width = 32; c.height = 128; const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, '#f6c79a'); gr.addColorStop(0.5, '#fff1d6'); gr.addColorStop(1, '#f6c79a');
  g.fillStyle = gr; g.fillRect(0, 0, 32, 128); g.fillStyle = 'rgba(120,50,20,.35)';
  for (let y = 4; y < 128; y += 9) g.fillRect(0, y, 32, 1.5);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const paperMat = new THREE.MeshStandardMaterial({ color: 0xff6a3a, map: ribTex, emissive: 0xff5a24, emissiveMap: ribTex, emissiveIntensity: 1.25, roughness: 0.85 });
const capMat = new THREE.MeshStandardMaterial({ color: 0x161212, roughness: 0.6 });
const lanternGeo = (() => { const pts = []; for (let i = 0; i <= 16; i++) { const h = i / 16; pts.push(new THREE.Vector2(0.026 + 0.044 * Math.sin(Math.PI * h), h * 0.17 - 0.085)); } return new THREE.LatheGeometry(pts, 20); })();
function chochin(at) {
  colliders.push({ x: at.x, z: at.z, r: 0.09 });
  const pivot = new THREE.Group(); pivot.position.copy(at);
  const str = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.06, 4), capMat); str.position.y = -0.03; pivot.add(str);
  const body = new THREE.Group(); body.position.y = -0.06 - 0.1; pivot.add(body);
  body.add(new THREE.Mesh(lanternGeo, paperMat));
  for (const y of [-0.088, 0.088]) { const cp = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.016, 16), capMat); cp.position.y = y; body.add(cp); }
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55, toneMapped: false }));
  halo.scale.set(0.55, 0.55, 1); body.add(halo);
  scene.add(pivot); lanternSwing.push({ pivot, ph: rr(0, 6.28), a: rr(0.05, 0.09) });
}
function buildShrineWalk(xa, xb) {
  torii(xa); torii(xb);
  const hy = 1.38, sag = 0.3, zW = 0.69, wireMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.7 });
  for (const z of [-zW, zW]) {
    const at = (t) => new V3(xa + (xb - xa) * t, hy - sag * 4 * t * (1 - t), z);
    const pts = []; for (let i = 0; i <= 40; i++) pts.push(at(i / 40));
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.0035, 5), wireMat));
    const N = 9; for (let i = 0; i < N; i++) chochin(at((i + 1) / (N + 1)));
  }
  [0.22, 0.5, 0.78].forEach((t) => { const L = new THREE.PointLight(0xff8a4a, 1.3, 3.2, 1.6); L.position.set(xa + (xb - xa) * t, 1.05, 0); scene.add(L); });
}
tickers.push((t) => { for (const l of lanternSwing) { l.pivot.rotation.x = Math.sin(t * 1.1 + l.ph) * l.a; l.pivot.rotation.z = Math.sin(t * 0.7 + l.ph * 1.7) * l.a * 0.4; } });

// ---------- fireworks ----------
const FWN = 3200;
const fw = { pos: new Float32Array(FWN * 3), col: new Float32Array(FWN * 3), a: new Float32Array(FWN), sz: new Float32Array(FWN), vel: new Float32Array(FWN * 3), life: new Float32Array(FWN), max: new Float32Array(FWN), kind: new Uint8Array(FWN), head: 0, rockets: [], timer: 1.0 };
const fwGeo = new THREE.BufferGeometry();
fwGeo.setAttribute('position', new THREE.BufferAttribute(fw.pos, 3).setUsage(THREE.DynamicDrawUsage));
fwGeo.setAttribute('color', new THREE.BufferAttribute(fw.col, 3).setUsage(THREE.DynamicDrawUsage));
fwGeo.setAttribute('aA', new THREE.BufferAttribute(fw.a, 1).setUsage(THREE.DynamicDrawUsage));
fwGeo.setAttribute('aS', new THREE.BufferAttribute(fw.sz, 1).setUsage(THREE.DynamicDrawUsage));
const fwU = { uScale: { value: 1000 } };
const fwPts = new THREE.Points(fwGeo, new THREE.ShaderMaterial({
  uniforms: fwU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true, fog: false, toneMapped: false,
  vertexShader: 'attribute float aA; attribute float aS; uniform float uScale; varying vec3 vC; varying float vA; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=max(1.0,aS*uScale/max(0.1,-mv.z)); gl_Position=projectionMatrix*mv; vC=color; vA=aA; }',
  fragmentShader: 'varying vec3 vC; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard; float core=smoothstep(0.45,0.0,d); gl_FragColor=vec4(vC*(1.0+core*1.6), vA*smoothstep(1.0,0.15,d)); }'
}));
fwPts.frustumCulled = false; scene.add(fwPts);
const FWCOL = [[1, 0.78, 0.35], [1, 0.42, 0.62], [0.45, 0.7, 1], [0.95, 0.95, 1], [0.5, 1, 0.55], [1, 0.35, 0.25], [0.8, 0.5, 1]];
function fwSpark(p, v, c, life, size, kind = 0) {
  const i = fw.head; fw.head = (fw.head + 1) % FWN;
  fw.pos.set(p, i * 3); fw.vel.set(v, i * 3); fw.col.set(c, i * 3); fw.life[i] = fw.max[i] = life; fw.sz[i] = size; fw.kind[i] = kind; fw.a[i] = 1;
}
function fwBurst(c, big = 1) {
  const c1 = FWCOL[(rnd() * FWCOL.length) | 0], c2 = rnd() < 0.4 ? FWCOL[(rnd() * FWCOL.length) | 0] : c1;
  const n = Math.round(rr(170, 230) * big), sp = rr(11, 15) * Math.sqrt(big);
  for (let k = 0; k < n; k++) {
    const u = rr(-1, 1), th = rr(0, 6.283), r = Math.sqrt(1 - u * u), s = sp * rr(0.85, 1.05);
    fwSpark([c.x, c.y, c.z], [r * Math.cos(th) * s, u * s, r * Math.sin(th) * s], k % 3 ? c1 : c2, rr(1.8, 2.6), rr(1.1, 1.5), 1);
  }
  skyU.flash.value.r += c1[0] * 0.06 * big; skyU.flash.value.g += c1[1] * 0.06 * big; skyU.flash.value.b += c1[2] * 0.06 * big;
}
function fwLaunch(delay = 0, big = 1) {
  const x = camera.position.x + rr(-22, 22), z = rr(-58, -78), y = rr(17, 27);
  fw.rockets.push({ t: -delay, dur: rr(0.9, 1.3), from: new V3(x + rr(-2, 2), 0, z), to: new V3(x, y, z), big });
}
function fwVolley(n, big = 1.2) { for (let i = 0; i < n; i++) fwLaunch(i * 0.18 + rr(0, 0.1), big); }
function tickFireworks(dt) {
  fw.timer -= dt; if (fw.timer <= 0) { fwLaunch(); fw.timer = rr(0.55, 1.3); }
  for (let i = fw.rockets.length - 1; i >= 0; i--) {
    const r = fw.rockets[i]; r.t += dt; if (r.t < 0) continue;
    const k = Math.min(1, r.t / r.dur), e = 1 - (1 - k) * (1 - k), p = r.from.clone().lerp(r.to, e);
    fwSpark([p.x, p.y, p.z], [rr(-0.3, 0.3), -0.5, rr(-0.3, 0.3)], [1, 0.8, 0.5], 0.5, 0.7);
    if (k >= 1) { fwBurst(r.to, r.big); fw.rockets.splice(i, 1); }
  }
  const dr = Math.exp(-1.25 * dt);
  for (let i = 0; i < FWN; i++) {
    if (fw.life[i] <= 0) { fw.a[i] = 0; continue; }
    fw.life[i] -= dt; const j = i * 3;
    if (fw.kind[i]) { fw.vel[j] *= dr; fw.vel[j + 1] = fw.vel[j + 1] * dr - 2.4 * dt; fw.vel[j + 2] *= dr; }
    fw.pos[j] += fw.vel[j] * dt; fw.pos[j + 1] += fw.vel[j + 1] * dt; fw.pos[j + 2] += fw.vel[j + 2] * dt;
    const k = 1 - Math.max(0, fw.life[i]) / fw.max[i];
    fw.a[i] = Math.pow(1 - k, 1.4) * (k > 0.6 && fw.kind[i] ? 0.6 + 0.4 * Math.sin(i * 7.3 + k * 60) : 1);
  }
  skyU.flash.value.multiplyScalar(Math.exp(-3 * dt));
  for (const n of ['position', 'aA']) fwGeo.attributes[n].needsUpdate = true;
  fwGeo.attributes.color.needsUpdate = true; fwGeo.attributes.aS.needsUpdate = true;
}
function fwScale() { fwU.uScale.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)); }
fwScale();

// ---------- shared effects ----------
const loader = new GLTFLoader();
const prog = { dai: 0, arch: 1974227 };
function updateProg() { $('prog').style.width = Math.round((prog.dai + prog.arch) * 50) + '%'; }
const EXPECT = { dai: 2367875, arch: 1974227 };
async function load(url, key) {
  // models ship base64-encoded inside a JS file (the host serves no .glb); fetch as text for progress, then decode
  const r = await fetch(url); if (!r.ok) throw new Error('load ' + url);
  const total = +r.headers.get('content-length') || EXPECT[key];
  let txt = '';
  if (r.body && r.body.getReader) {
    const rd = r.body.getReader(), dec = new TextDecoder(); let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; got += value.length; txt += dec.decode(value, { stream: true }); prog[key] = Math.min(1, got / total); updateProg(); }
    txt += dec.decode();
  } else { txt = await r.text(); }
  prog[key] = 1; updateProg();
  const b64 = txt.slice(txt.indexOf('"') + 1, txt.lastIndexOf('"')), bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Promise((res, rej) => loader.parse(u8.buffer, '', res, rej));
}

// candle flames
const CANDLE_TOP_Y = 0.447, CAKE_C = new V3(0, 0.41, 0.24);
const flames = [];
const flameGeo = (() => { const pts = []; for (let i = 0; i <= 12; i++) { const h = i / 12; pts.push(new THREE.Vector2(0.011 * Math.sin(Math.PI * Math.pow(h, 0.65)) * (1 - 0.25 * h), h * 0.045)); } return new THREE.LatheGeometry(pts, 14); })();
const flameOuter = new THREE.MeshBasicMaterial({ color: 0xff2a0a, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false });
const flameMid = new THREE.MeshBasicMaterial({ color: 0xff8410, transparent: true, opacity: 0.97, depthWrite: false, toneMapped: false });
const flameInner = new THREE.MeshBasicMaterial({ color: 0xfff060, transparent: true, opacity: 1, depthWrite: false, toneMapped: false });
for (let i = 0; i < 5; i++) {
  const a = THREE.MathUtils.degToRad(90 + 72 * i);
  const pos = new V3(0.036 * Math.cos(a), CANDLE_TOP_Y, 0.24 - 0.036 * Math.sin(a));
  const g = new THREE.Group(); g.position.copy(pos);
  const o = new THREE.Mesh(flameGeo, flameOuter), inn = new THREE.Mesh(flameGeo, flameInner);
  const mid = new THREE.Mesh(flameGeo, flameMid); mid.scale.set(0.74, 0.8, 0.74); mid.position.y = 0.001; mid.renderOrder = 1;
  inn.scale.set(0.5, 0.6, 0.5); inn.position.y = 0.002; inn.renderOrder = 2; g.add(o, mid, inn);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.8, toneMapped: false }));
  halo.scale.set(0.075, 0.075, 1); halo.position.y = 0.022; g.add(halo);
  scene.add(g);
  flames.push({ g, halo, pos, ph: rr(0, 6), life: 1, out: false, away: new V3(0, 0, 1) });
}
const CL = 0.55; const candleLight = new THREE.PointLight(0xffa551, CL, 0.55, 2); candleLight.position.set(0, 0.47, 0.25); scene.add(candleLight);

// sprite pools
function pool(n, mat) { const arr = []; for (let i = 0; i < n; i++) { const s = new THREE.Sprite(mat.clone()); s.visible = false; scene.add(s); arr.push({ s, life: 0 }); } return arr; }
const breath = pool(120, new THREE.SpriteMaterial({ map: softTex, color: 0xa9d6ff, transparent: true, depthWrite: false, opacity: 0 }));
const smoke = pool(50, new THREE.SpriteMaterial({ map: softTex, color: 0xb8b4b0, transparent: true, depthWrite: false, opacity: 0 }));
const spark = pool(60, new THREE.SpriteMaterial({ map: glowTex, color: 0xfff2c4, transparent: true, depthWrite: false, opacity: 0, blending: THREE.AdditiveBlending, toneMapped: false }));
function take(arr) { for (const p of arr) if (p.life <= 0) return p; return null; }

// confetti
const CF = 520;
const confetti = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.016, 0.026), new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.45, metalness: 0.35 }), CF);
const cState = [];
const CCOL = [0x1f4fd1, 0x0e2a6b, 0x7fb2ee, 0xffffff, 0xd7dde6, 0xe0b04c, 0xf6a6c1];
for (let i = 0; i < CF; i++) { cState.push({ live: false, p: new V3(0, -5, 0), v: new V3(), r: new THREE.Euler(), w: new V3(), ph: rr(0, 6) }); confetti.setColorAt(i, new THREE.Color(CCOL[i % CCOL.length])); }
confetti.frustumCulled = false; scene.add(confetti);
let cHead = 0;
function burst(origin, n, power = 1) {
  for (let k = 0; k < n; k++) {
    const c = cState[cHead]; cHead = (cHead + 1) % CF;
    c.live = true; c.p.copy(origin).add(new V3(rr(-0.15, 0.15), rr(0, 0.1), rr(-0.15, 0.15)));
    const a = rr(0, 6.283), sp = rr(0.4, 1.4) * power;
    c.v.set(Math.cos(a) * sp, rr(1.6, 3.0) * power, Math.sin(a) * sp * 0.8 + 0.2);
    c.r.set(rr(0, 6), rr(0, 6), rr(0, 6)); c.w.set(rr(-9, 9), rr(-9, 9), rr(-9, 9));
  }
}
function tickConfetti(dt, t) {
  for (let i = 0; i < CF; i++) {
    const c = cState[i];
    if (c.live) {
      c.v.y -= 3.2 * dt; if (c.v.y < -0.55) c.v.y = -0.55;
      c.v.x *= 1 - 1.4 * dt; c.v.z *= 1 - 1.4 * dt;
      c.p.addScaledVector(c.v, dt); c.p.x += Math.sin(t * 3 + c.ph) * 0.12 * dt;
      if (c.p.y <= 0.006) { c.p.y = 0.006; c.v.set(0, 0, 0); c.w.set(0, 0, 0); c.r.x = -Math.PI / 2; }
      c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt;
    }
    _q.setFromEuler(c.r); _m.compose(c.p, _q, _s); confetti.setMatrixAt(i, _m);
  }
  confetti.instanceMatrix.needsUpdate = true;
}
function clearConfetti() { for (const c of cState) { c.live = false; c.p.set(0, -5, 0); } }

// knife
const knife = new THREE.Group();
{
  const steel = new THREE.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 1, roughness: 0.18 });
  const bg = new THREE.BoxGeometry(0.003, 0.075, 0.017); const bp = bg.attributes.position;
  for (let i = 0; i < bp.count; i++) { const y = bp.getY(i) + 0.0375; const k = 1 - 0.75 * Math.pow(y / 0.075, 2); if (bp.getZ(i) > 0) bp.setZ(i, bp.getZ(i) * k); }
  bg.translate(0, 0.0375 + 0.02, 0); bg.computeVertexNormals();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.04, 12), new THREE.MeshStandardMaterial({ color: 0x1f4fd1, roughness: 0.4 }));
  const blade = new THREE.Mesh(bg, steel); const tip = new THREE.Object3D(); tip.position.set(0, 0.093, 0);
  knife.add(handle, blade, tip); knife.userData.tip = tip; knife.visible = false;
}
// cut lines on the cake top
const cutMat = new THREE.MeshStandardMaterial({ color: 0xcfc3b4, roughness: 0.8 });
const cuts = [0, 1].map(() => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.0035, 0.004, 0.07), cutMat); m.geometry.translate(0, 0, 0.035); m.visible = false; scene.add(m); return m; });

// ---------- the cake slice ----------
// The wedge sits on his right between two candles (candles are at 18, 90, 162, 234, 306 degrees).
// Angles are measured on the cake top: direction (cos a, 0, -sin a) from the centre.
const SL = { a1: THREE.MathUtils.degToRad(177), a2: THREE.MathUtils.degToRad(219), R: 0.07, y0: 0.34, y1: 0.408, out: 0.042 };
const sliceDir = (a) => new V3(Math.cos(a), 0, -Math.sin(a));
const cakeMats = [];
const spongeTex = (() => {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128; const g = c.getContext('2d');
  // v=0 bottom .. v=1 top: fondant skin, sponge, cream, sponge, cream, sponge, fondant top
  const bands = [[0, 0.05, '#fbf7f2'], [0.05, 0.3, '#f2d49b'], [0.3, 0.38, '#fffaf0'], [0.38, 0.62, '#f2d49b'], [0.62, 0.7, '#fffaf0'], [0.7, 0.93, '#f2d49b'], [0.93, 1, '#fbf7f2']];
  for (const [a, b, col] of bands) { g.fillStyle = col; g.fillRect(0, (1 - b) * 128, 128, (b - a) * 128 + 1); }
  for (let i = 0; i < 700; i++) { const y = rnd(); const inSponge = bands.some(([a, b, col]) => col === '#f2d49b' && y > a + 0.02 && y < b - 0.02); if (!inSponge) continue;
    g.fillStyle = rnd() < 0.5 ? 'rgba(200,150,80,.45)' : 'rgba(255,240,200,.6)'; g.beginPath(); g.arc(rnd() * 128, (1 - y) * 128, rr(0.6, 1.6), 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const spongeMat = new THREE.MeshStandardMaterial({ map: spongeTex, roughness: 0.9, side: THREE.DoubleSide });
function cutFace(a) { // vertical face from the centre to the rim along angle a
  const d = sliceDir(a), g = new THREE.BufferGeometry(), R = SL.R;
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, SL.y0, 0, d.x * R, SL.y0, d.z * R, d.x * R, SL.y1, d.z * R, 0, SL.y1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); g.setIndex([0, 1, 2, 0, 2, 3]); g.computeVertexNormals(); return g;
}
const sliceGroup = new THREE.Group(); sliceGroup.position.set(CAKE_C.x, 0, CAKE_C.z); sliceGroup.visible = false; scene.add(sliceGroup);
const gapFaces = new THREE.Group(); gapFaces.position.copy(sliceGroup.position); gapFaces.visible = false; scene.add(gapFaces);
gapFaces.add(new THREE.Mesh(cutFace(SL.a1), spongeMat), new THREE.Mesh(cutFace(SL.a2), spongeMat));
let wedge = null;
function buildWedge() { // called once the cake's own materials are known, so the slice matches the cake exactly
  const byName = (n) => cakeMats.find((mm) => mm.name === n);
  const fond = byName('Cake_Fondant'), drip = byName('Cake_BlueDrip'), pearl = byName('Cake_Pearl');
  const w = new THREE.Group(), th = SL.a2 - SL.a1, start = Math.PI / 2 + SL.a1; // CylinderGeometry measures from +z toward +x
  const side = new THREE.Mesh(new THREE.CylinderGeometry(SL.R, SL.R, SL.y1 - SL.y0, 24, 1, false, start, th), fond.clone()); side.position.y = (SL.y0 + SL.y1) / 2;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0745, 0.0745, 0.016, 24, 1, true, start, th), drip.clone()); band.position.y = 0.399;
  const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.004, 24, 1, false, start, th), drip.clone()); lip.position.y = 0.408;
  w.add(side, band, lip);
  for (let i = 0; i < 5; i++) { const a = SL.a1 + (th * (i + 0.5)) / 5, d = sliceDir(a); const p = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 12, 8), pearl.clone()); p.position.set(d.x * 0.0755, 0.346, d.z * 0.0755); w.add(p); }
  w.add(new THREE.Mesh(cutFace(SL.a1), spongeMat), new THREE.Mesh(cutFace(SL.a2), spongeMat));
  w.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (o.material !== spongeMat) o.material.clippingPlanes = []; } });
  sliceGroup.add(w); wedge = w;
}
// two planes through the cake's centre: the cake is hidden only where it is behind both, which is exactly the wedge
const slicePlanes = (() => {
  const C = new V3(CAKE_C.x, 0, CAKE_C.z), t = (a) => new V3(-Math.sin(a), 0, -Math.cos(a));
  const n1 = t(SL.a1).negate(), n2 = t(SL.a2);
  return [new THREE.Plane(n1, -n1.dot(C)), new THREE.Plane(n2, -n2.dot(C))];
})();
function setSliced(on) {
  for (const mm of cakeMats) { mm.clippingPlanes = on ? slicePlanes : []; mm.clipIntersection = true; mm.needsUpdate = true; }
  sliceGroup.visible = gapFaces.visible = on; sliceGroup.position.set(CAKE_C.x, 0, CAKE_C.z);
}

// ---------- music box ----------
const music = {
  ctx: null, master: null, on: true, timer: null,
  start() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 0.22;
    const rev = ctx.createConvolver(), len = ctx.sampleRate * 2.2, buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
    rev.buffer = buf; const wet = ctx.createGain(); wet.gain.value = 0.32;
    this.master.connect(ctx.destination); this.master.connect(rev); rev.connect(wet); wet.connect(ctx.destination);
    this.loop(ctx.currentTime + 0.15);
  },
  note(f, t, g = 1) {
    const ctx = this.ctx, out = ctx.createGain(); out.connect(this.master);
    out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(0.5 * g, t + 0.006); out.gain.exponentialRampToValueAtTime(0.0008, t + 1.8);
    [[1, 1, 'sine'], [2, 0.28, 'sine'], [3, 0.08, 'triangle'], [4.02, 0.05, 'sine']].forEach(([mul, amp, type], k) => {
      const o = ctx.createOscillator(), a = ctx.createGain(); o.type = type; o.frequency.value = f * mul;
      a.gain.value = amp; if (k === 3) { a.gain.setValueAtTime(amp, t); a.gain.exponentialRampToValueAtTime(0.0001, t + 0.18); }
      o.connect(a); a.connect(out); o.start(t); o.stop(t + 1.9);
    });
  },
  loop(t0) {
    const N = { C5: 523.25, D5: 587.33, E5: 659.25, Fs5: 739.99, G5: 783.99, A5: 880, B5: 987.77, C6: 1046.5, D6: 1174.66 };
    const B = { G3: 196, D3: 146.83, C4: 261.63, G4: 392, B3: 246.94, D4: 293.66, Fs4: 369.99, E4: 329.63 };
    const mel = [['D5', .75], ['D5', .25], ['E5', 1], ['D5', 1], ['G5', 1], ['Fs5', 2], ['D5', .75], ['D5', .25], ['E5', 1], ['D5', 1], ['A5', 1], ['G5', 2],
      ['D5', .75], ['D5', .25], ['D6', 1], ['B5', 1], ['G5', 1], ['Fs5', 1], ['E5', 2], ['C6', .75], ['C6', .25], ['B5', 1], ['G5', 1], ['A5', 1], ['G5', 3]];
    const beat = 60 / 88; let t = t0;
    for (const [n, d] of mel) { this.note(N[n], t, 0.9); t += d * beat; }
    const bass = [['G3', 'B3'], ['D3', 'Fs4'], ['D3', 'Fs4'], ['G3', 'B3'], ['G3', 'D4'], ['C4', 'E4'], ['G3', 'D4'], ['D3', 'Fs4']];
    bass.forEach(([a, b], i) => { const bt = t0 + (1 + 3 * i) * beat; this.note(B[a], bt, 0.35); this.note(B[b], bt + beat, 0.18); this.note(B[b], bt + 2 * beat, 0.15); });
    this.note(B.G3, t0 + 25 * beat, 0.35);
    const next = t + 3 * beat;
    this.timer = setTimeout(() => this.loop(next), Math.max(0, (next - this.ctx.currentTime - 0.5) * 1000));
  },
  duck(on) { if (!this.ctx || !this.on) return; this.master.gain.setTargetAtTime(on ? 0.06 : 0.22, this.ctx.currentTime, 0.25); },
  blip(f, t, d = 0.09) { // little robot beeps for Beep
    const ctx = this.ctx; if (!ctx) return; const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * 1.25, t + d);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06, t + 0.01); g.gain.linearRampToValueAtTime(0, t + d); o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + d + 0.02);
  },
  toggle() {
    this.on = !this.on; if (!this.ctx) return;
    this.master.gain.setTargetAtTime(this.on ? 0.22 : 0, this.ctx.currentTime, 0.1);
    if (this.on && this.ctx.state === 'suspended') this.ctx.resume();
  }
};

// ---------- character + arch ----------
let dai, model, mixer, actions = {}, morphMeshes = [], headBone, mouthLocal, handBone, walkSpeed = 0.55, runSpeed = 1.4;
const FLIP_MOVE = 0.9, FLIP_END = -1.3, WALK_T = 3.6, RUN_T = 2.3, XF = 0.35;
let x0 = -8;

function measureSpeed(clip, fallback) {
  const m = new THREE.AnimationMixer(model), a = m.clipAction(clip); a.play();
  const toe = model.getObjectByName('mixamorigLeftToeBase'); if (!toe) return fallback;
  const S = 80, pts = [];
  for (let i = 0; i <= S; i++) { const t = (clip.duration * i) / S; m.setTime(t); model.updateMatrixWorld(true); const p = toe.getWorldPosition(new V3()); pts.push([t, p.y, p.z]); }
  a.stop(); m.uncacheRoot(model);
  const minY = Math.min(...pts.map((p) => p[1])), sp = [];
  for (let i = 1; i < pts.length; i++) if (pts[i][1] < minY + 0.012 && pts[i - 1][1] < minY + 0.012) { const v = -(pts[i][2] - pts[i - 1][2]) / (pts[i][0] - pts[i - 1][0]); if (v > 0.05) sp.push(v); }
  if (sp.length < 3) return fallback;
  sp.sort((a, b) => a - b); return sp[(sp.length / 2) | 0];
}
function speedAt(t) { // root speed during walk/run phase, matches crossfades
  if (t < WALK_T) return walkSpeed;
  if (t < WALK_T + XF) return THREE.MathUtils.lerp(walkSpeed, runSpeed, (t - WALK_T) / XF);
  if (t < WALK_T + RUN_T) return runSpeed;
  return 0;
}
function travelUntil(T) { let d = 0; const dt = 1 / 240; for (let t = 0; t < T; t += dt) d += speedAt(t) * dt; return d; }

function computeKnifeMount() {
  // knife placement copied exactly from Kishan's Knife_Guide in Blender (relative to the right-hand bone)
  const L = new THREE.Matrix4().compose(new V3(0.00615, 0.05897, 0.02001), new THREE.Quaternion(-0.06567, 0.47895, -0.02837, 0.87492), new V3(1, 1, 1));
  knife.matrixAutoUpdate = false; knife.matrix.copy(L); handBone.add(knife);
}

async function init() {
  if (!renderer.getContext()) { $('err').style.display = 'grid'; return; }
  const [g1, g2] = await Promise.all([load('dai_glb.js?v=' + BUILD, 'dai'), load('arch_glb.js?v=' + BUILD, 'arch')]);
  const arch = g2.scene;
  const silver = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.75, roughness: 0.16, envMapIntensity: 2.2, emissive: 0xc9d2de, emissiveIntensity: 0.62 });
  const texts = [];
  arch.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    if (/BirthdayText/i.test(o.name) || (o.parent && /BirthdayText/i.test(o.parent.name))) texts.push(o);
    if (/^Cake_(Fondant|BlueDrip|Pearl)$/.test(o.material.name)) { o.material = o.material.clone(); o.material.name = o.material.name; cakeMats.push(o.material); }
    if (/ArchPanel/i.test(o.name) || (o.parent && /ArchPanel/i.test(o.parent.name))) { o.material = o.material.clone(); o.material.color.set(0x1440a6); o.material.roughness = 0.85; o.material.envMapIntensity = 0.2; }
  });
  texts.forEach((o) => {
    o.material = silver; o.scale.multiplyScalar(1.08); o.position.y -= 0.015;
    const sh = new THREE.Mesh(o.geometry, new THREE.MeshBasicMaterial({ color: 0x07153d, transparent: true, opacity: 0.6, depthWrite: false }));
    sh.position.copy(o.position).add(new V3(0.007, -0.009, -0.003)); sh.quaternion.copy(o.quaternion); sh.scale.copy(o.scale);
    sh.renderOrder = -0.5; o.parent.add(sh);
  });
  scene.add(arch);
  buildWedge();
  { const bb = new THREE.Box3(); arch.updateMatrixWorld(true);
    arch.traverse((o) => { if (!o.isMesh) return; let p = o, stand = false; while (p) { if (/CakeStand/i.test(p.name)) stand = true; p = p.parent; } if (!stand) bb.expandByObject(o); });
    archBox = { x0: bb.min.x - 0.15, x1: bb.max.x + 0.15, z0: bb.min.z - 0.15, z1: bb.max.z + 0.1 }; }
  colliders.push({ x: 0, z: 0.24, r: 0.12 }, daiCol);
  model = g1.scene;
  model.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; if (o.morphTargetDictionary) morphMeshes.push(o); }
  });
  headBone = model.getObjectByName('mixamorigHead'); handBone = model.getObjectByName('mixamorigRightHand');
  model.updateMatrixWorld(true);
  mouthLocal = headBone.worldToLocal(new V3(0, 0.645, 0.163));
  dai = new THREE.Group(); dai.add(model); scene.add(dai);
  mixer = new THREE.AnimationMixer(model);
  for (const c of g1.animations) actions[c.name] = mixer.clipAction(c);
  for (const n of ['flip', 'blow', 'cut_cake', 'eat']) { if (actions[n]) { actions[n].setLoop(THREE.LoopOnce, 1); actions[n].clampWhenFinished = true; } }
  walkSpeed = measureSpeed(actions.walk.getClip(), 0.55);
  runSpeed = measureSpeed(actions.run.getClip(), 1.4);
  computeKnifeMount();
  x0 = FLIP_END - FLIP_MOVE - travelUntil(WALK_T + RUN_T + 0.5);
  const gateIn = x0 - 0.75, gateOut = -1.25; // his flip lands right at the end of this gate (FLIP_END)
  buildPath(gateIn - 0.35, gateOut - 0.3); buildShrineWalk(gateIn, gateOut); buildBBQ(); buildStalls(); buildFlowers();
  resetShow();
  { const bb = new THREE.Box3().setFromObject(dai); loadPets(bb.max.y - bb.min.y); loadSellers(bb.max.y - bb.min.y); } loadBeepVoice(); loadFountain();
  $('loadtxt').textContent = 'Ready';
  $('go').disabled = false;
  if (DEBUG) window.__dbg = { x0, ex, pets, sellers, STALLS, colliders, eat, getDai: () => dai, getHand: () => handBone, getHead: () => headBone, getArch: () => archBox, startExplore, setMorph, setPhase, phase: () => phase, scene, camera, renderer, frame, actions, walkSpeed, runSpeed };
}

// ---------- walk-around: steer Dai in third person ----------
let archBox = null;
const daiCol = { x: 0, z: 0, r: 0.15 }; // Dai is solid for the pets (and the pets for him)
const POND = { x: -5.0, z: -2.3, rx: 1.45 * 1.5, rz: 1.5 };
const ME = 0.15; // Dai's body radius for bumping into things
const ex = { yaw: 0, pitch: 0.32, dist: 2.3, keys: new Set(), joy: { x: 0, y: 0 }, drag: null, mode: 'idle', face: 0, lastDrag: -10 };
function resolveWalk(p, rad = ME, self = daiCol) {
  p.x = Math.min(7, Math.max(-14, p.x)); p.z = Math.min(6.5, Math.max(-5.2, p.z));
  for (let k = 0; k < 2; k++) {
    for (const c of colliders) { if (c === self) continue; const dx = p.x - c.x, dz = p.z - c.z, r = c.r + rad, d = Math.hypot(dx, dz); if (d < r && d > 1e-5) { p.x = c.x + dx / d * r; p.z = c.z + dz / d * r; } }
    const onBridge = Math.abs(p.x - BRIDGE.x) < BRIDGE.L / 2 && Math.abs(p.z - BRIDGE.z) < BRIDGE.half + 0.12;
    if (onBridge) { p.z = Math.min(BRIDGE.z + BRIDGE.half, Math.max(BRIDGE.z - BRIDGE.half, p.z)); continue; } // the rails keep him on the deck
    { const nx = (p.x - POND.x) / (POND.rx + rad), nz = (p.z - POND.z) / (POND.rz + rad), d = Math.hypot(nx, nz); if (d < 1 && d > 1e-5) { p.x = POND.x + nx / d * (POND.rx + rad); p.z = POND.z + nz / d * (POND.rz + rad); } }
    if (archBox && p.x > archBox.x0 && p.x < archBox.x1 && p.z > archBox.z0 && p.z < archBox.z1) {
      const opts = [[p.x - archBox.x0, 'x0'], [archBox.x1 - p.x, 'x1'], [p.z - archBox.z0, 'z0'], [archBox.z1 - p.z, 'z1']].sort((a, b) => a[0] - b[0]);
      const s = opts[0][1]; if (s === 'x0') p.x = archBox.x0; else if (s === 'x1') p.x = archBox.x1; else if (s === 'z0') p.z = archBox.z0; else p.z = archBox.z1;
    }
  }
}
function exAnim(mode) {
  if (ex.mode === mode) return; ex.mode = mode;
  play(mode === 'run' ? 'run' : mode === 'walk' ? 'walk' : 'stand_idle', 0.3);
}
function startExplore() {
  phase = 'explore'; knife.visible = false;
  const d = new V3(camera.position.x - dai.position.x, 0, camera.position.z - dai.position.z);
  ex.yaw = Math.atan2(d.x, d.z); ex.face = dai.rotation.y; ex.mode = 'idle';
  $('joy').classList.remove('off'); $('explore').classList.add('on'); $('explore').querySelector('.lb').textContent = 'Done'; $('exhint').classList.remove('off');
  $('exhint').textContent = matchMedia('(pointer: fine)').matches ? 'W A S D to walk · Shift runs · drag to look' : 'Joystick walks · push far to run';
  setTimeout(() => $('exhint').classList.add('off'), 4000);
}
function stopExplore() {
  $('joy').classList.add('off'); $('explore').classList.remove('on'); $('explore').querySelector('.lb').textContent = 'Walk around'; $('exhint').classList.add('off');
  ex.keys.clear(); ex.joy.x = ex.joy.y = 0; showMenu(null);
  if (eat.food) { scene.remove(eat.food); eat.food = null; } eat.on = false; eat.yum = false; setMouth(0); sellers.forEach((sl) => (sl.serveT = -1)); eat.puffed = eat.waved = false;
  if (phase === 'explore') {
    // back to his spot by the cake, facing the camera
    dai.position.set(0, 0, 0); dai.rotation.set(0, 0, 0); ex.mode = 'idle'; play('stand_idle', 0.4);
    phase = 'cut'; pt = 10;
  }
}
function tickExplore(dt) {
  if (eat.on) { tickEat(dt); const p = dai.position, tgt = new V3(p.x, 0.55, p.z), cp = Math.cos(ex.pitch), dist = camera.aspect < 0.85 ? 3.5 : 2.6;
    camGoalPos.set(tgt.x + Math.sin(ex.yaw) * dist * cp, Math.max(0.25, tgt.y + Math.sin(ex.pitch) * dist), tgt.z + Math.cos(ex.yaw) * dist * cp); camGoalLook.copy(tgt);
    camPos.lerp(camGoalPos, damp(6, dt)); camLook.lerp(camGoalLook, damp(8, dt)); return; }
  tickEat(dt);
  let f = ex.joy.y, s = ex.joy.x;
  if (ex.keys.has('w') || ex.keys.has('arrowup')) f += 1;
  if (ex.keys.has('s') || ex.keys.has('arrowdown')) f -= 1;
  if (ex.keys.has('d') || ex.keys.has('arrowright')) s += 1;
  if (ex.keys.has('a') || ex.keys.has('arrowleft')) s -= 1;
  const mag = Math.min(1, Math.hypot(f, s));
  const run = (Math.hypot(ex.joy.x, ex.joy.y) > 0.88) || (ex.keys.has('shift') && mag > 0.1);
  const mode = mag < 0.15 ? 'idle' : run ? 'run' : 'walk';
  exAnim(mode);
  showMenu(mode === 'idle' ? nearestShop() : null);
  const p = dai.position;
  if (mode !== 'idle') {
    // forward = away from the camera
    const fx = -Math.sin(ex.yaw), fz = -Math.cos(ex.yaw);
    let mx = fx * f - fz * s, mz = fz * f + fx * s;
    const l = Math.hypot(mx, mz); mx /= l; mz /= l;
    const target = Math.atan2(mx, mz);
    let dA = target - ex.face; dA = Math.atan2(Math.sin(dA), Math.cos(dA)); ex.face += dA * damp(10, dt);
    dai.rotation.y = ex.face;
    const sp = mode === 'run' ? runSpeed : walkSpeed;
    p.x += mx * sp * dt; p.z += mz * sp * dt;
    resolveWalk(p);
    p.y += ((Math.abs(p.z - BRIDGE.z) <= BRIDGE.half + 0.001 ? bridgeY(p.x) : 0) - p.y) * damp(18, dt);
    // camera slowly swings behind him while he moves
    const behind = Math.atan2(-mx, -mz); let dY = behind - ex.yaw; dY = Math.atan2(Math.sin(dY), Math.cos(dY));
    // only drift back behind him when you haven't swiped for a while, so a swipe while walking/running sticks
    if (!ex.drag && elapsed - ex.lastDrag > 2.5) ex.yaw += dY * damp(0.5, dt) * Math.min(1, mag);
  }
  const tgt = new V3(p.x, 0.55, p.z);
  const cp = Math.cos(ex.pitch);
  const dist = camera.aspect < 0.85 ? 3.5 : 2.6;
  camGoalPos.set(tgt.x + Math.sin(ex.yaw) * dist * cp, Math.max(0.25, tgt.y + Math.sin(ex.pitch) * dist), tgt.z + Math.cos(ex.yaw) * dist * cp);
  camGoalLook.copy(tgt);
  { // never let the camera go outside the fence: pull it in towards him instead
    const lim = (v, lo, hi) => Math.min(hi, Math.max(lo, v)); let k = 1;
    const dx = camGoalPos.x - tgt.x, dz = camGoalPos.z - tgt.z;
    if (camGoalPos.x > 7.35) k = Math.min(k, (7.35 - tgt.x) / dx); if (camGoalPos.x < -14.35) k = Math.min(k, (-14.35 - tgt.x) / dx);
    if (camGoalPos.z > 6.85) k = Math.min(k, (6.85 - tgt.z) / dz); if (camGoalPos.z < -5.35) k = Math.min(k, (-5.35 - tgt.z) / dz);
    k = lim(k, 0.25, 1); camGoalPos.set(tgt.x + dx * k, camGoalPos.y, tgt.z + dz * k);
  }
  camPos.lerp(camGoalPos, damp(6, dt)); camLook.lerp(camGoalLook, damp(8, dt));
}

// ---------- barbecue: charcoal grill with glowing coals, flames, sausages and wings ----------
const BBQ = { x: 2.3, z: 0.9, yaw: -0.55 };
const bbqFx = { flames: [], coals: null, light: null, smoke: [], t: 0, sparkT: 0 };
function buildBBQ() {
  const g = new THREE.Group(); g.position.set(BBQ.x, 0, BBQ.z); g.rotation.y = BBQ.yaw; scene.add(g);
  const metal = new THREE.MeshStandardMaterial({ color: 0x1d1d20, roughness: 0.45, metalness: 0.6 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x9a9ca2, roughness: 0.3, metalness: 0.9 });
  // a fire pit on the ground: a ring of stones, a mound of glowing coals, and a grate resting on the stones
  const W = 0.44, D = 0.34, y0 = 0.0, H = 0.15, PR = 0.25;
  const rockM = new THREE.MeshStandardMaterial({ color: 0x77726c, roughness: 0.95 });
  for (let i = 0; i < 13; i++) { const a = (i / 13) * Math.PI * 2 + rr(-0.08, 0.08), r = new THREE.Mesh(new THREE.DodecahedronGeometry(0.06, 0), rockM);
    r.position.set(Math.cos(a) * (PR + 0.04), 0.045, Math.sin(a) * (PR + 0.04)); r.scale.set(rr(0.9, 1.25), rr(1.0, 1.35), rr(0.8, 1.1)); r.rotation.set(rr(0, 3), rr(0, 3), rr(0, 3)); r.castShadow = r.receiveShadow = true; g.add(r); }
  const ash = new THREE.Mesh(new THREE.CircleGeometry(PR + 0.02, 32), new THREE.MeshStandardMaterial({ color: 0x3a3330, roughness: 1 })); ash.rotation.x = -Math.PI / 2; ash.position.y = 0.004; g.add(ash);
  // ember bed: dark ash with a faint red heat in the middle
  const bedTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); const gr = x.createRadialGradient(64, 64, 4, 64, 64, 64);
    gr.addColorStop(0, '#7a1c06'); gr.addColorStop(0.55, '#3a0e04'); gr.addColorStop(1, '#120806'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 400; i++) { x.fillStyle = `rgba(${150 + rnd() * 80},${40 + rnd() * 40},10,${rnd() * 0.5})`; x.fillRect(rnd() * 128, rnd() * 128, 1.5, 1.5); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const bed = new THREE.Mesh(new THREE.CircleGeometry(PR - 0.02, 32), new THREE.MeshBasicMaterial({ map: bedTex, toneMapped: false })); bed.rotation.x = -Math.PI / 2; bed.position.y = 0.008; g.add(bed);
  // realistic charcoal: irregular cracked lumps; ash-white on top, glowing only through cracks and edges
  const crackTex = (() => { // cells of dark charcoal with glowing cracks between them (like real embers)
    const N = 128, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d'), img = x.createImageData(N, N), pts = [];
    for (let i = 0; i < 16; i++) pts.push([rnd() * N, rnd() * N, rnd()]);
    for (let y = 0; y < N; y++) for (let xx = 0; xx < N; xx++) {
      let d1 = 1e9, d2 = 1e9, hot = 0;
      for (const [px, py, h] of pts) for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) { const d = Math.hypot(xx - px - ox, y - py - oy); if (d < d1) { d2 = d1; d1 = d; hot = h; } else if (d < d2) d2 = d; }
      const edge = Math.max(0, 1 - (d2 - d1) / 3.2), inner = hot > 0.7 ? 0.35 * Math.max(0, 1 - d1 / 22) : 0, v = Math.min(1, edge + inner), i4 = (y * N + xx) * 4;
      img.data[i4] = 255 * v; img.data[i4 + 1] = (38 + 70 * edge) * v; img.data[i4 + 2] = 18 * v; img.data[i4 + 3] = 255;
    }
    x.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 1); return t; })();
  const coalGeo = () => { const geo = new THREE.IcosahedronGeometry(0.026, 1), p = geo.attributes.position, col = [];
    for (let i = 0; i < p.count; i++) { const v = new V3().fromBufferAttribute(p, i), k = 0.72 + rnd() * 0.42; v.multiplyScalar(k); v.y *= 0.72; p.setXYZ(i, v.x, v.y, v.z); }
    geo.computeVertexNormals(); const n = geo.attributes.normal;
    for (let i = 0; i < p.count; i++) { const up = Math.max(0, n.getY(i)), ash = up > 0.7 && rnd() < 0.35 ? 0.2 + rnd() * 0.1 : 0.035 + rnd() * 0.03; col.push(ash, ash * 0.96, ash * 0.93); }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); return geo; };
  const geos = [coalGeo(), coalGeo(), coalGeo(), coalGeo()];
  const emberMats = [0, 1, 2].map((i) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.15, emissive: 0xffffff, emissiveMap: crackTex, emissiveIntensity: 1 }));
  bbqFx.embers = emberMats.map((mm, i) => ({ m: mm, ph: rr(0, 6.28), sp: rr(0.5, 1.2), base: [2.4, 1.5, 0.6][i] }));
  const buckets = new Map();
  for (let i = 0; i < 95; i++) {
    const a = rr(0, 6.283), rad = Math.sqrt(rnd()) * (PR - 0.035), heat = rad < PR * 0.45 ? 0 : rad < PR * 0.75 ? 1 : 2; // hottest in the middle
    const hgt = 0.016 + (1 - rad / PR) * 0.034 + rr(0, 0.012), s = rr(0.65, 1.35), gi = (rnd() * 4) | 0, key = gi + ':' + heat;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(new THREE.Matrix4().compose(new V3(Math.cos(a) * rad, hgt, Math.sin(a) * rad), new THREE.Quaternion().setFromEuler(new THREE.Euler(rr(-0.4, 0.4), rr(0, 6.28), rr(-0.4, 0.4))), new V3(s * rr(0.8, 1.2), s, s * rr(0.8, 1.2))));
  }
  for (const [key, list] of buckets) { const [gi, heat] = key.split(':').map(Number); const im = new THREE.InstancedMesh(geos[gi], emberMats[heat], list.length); list.forEach((mx, i) => im.setMatrixAt(i, mx)); im.receiveShadow = true; im.castShadow = true; g.add(im); }
  const coalMat = emberMats[0];
  bbqFx.coals = coalMat;
  // flames between the coals
  for (let i = 0; i < 0; i++) { // no open flames over the food: the coals do the cooking
    const f = new THREE.Group(), fa = rr(0, 6.283), fr = Math.sqrt(rnd()) * (PR - 0.07); f.position.set(Math.cos(fa) * fr, 0.045, Math.sin(fa) * fr);
    const o = new THREE.Mesh(flameGeo, flameOuter), mi = new THREE.Mesh(flameGeo, flameMid), inn = new THREE.Mesh(flameGeo, flameInner);
    mi.scale.set(0.74, 0.8, 0.74); inn.scale.set(0.5, 0.6, 0.5); mi.renderOrder = 1; inn.renderOrder = 2; f.add(o, mi, inn);
    const sc = rr(1.8, 3.0); f.scale.setScalar(sc); g.add(f); bbqFx.flames.push({ f, sc, ph: rr(0, 6.28), sp: rr(9, 15) });
  }
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7, toneMapped: false }));
  halo.scale.set(0.75, 0.32, 1); halo.position.y = 0.05; g.add(halo); bbqFx.halo = halo;
  // grate
  for (let i = 0; i < 13; i++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, W + 0.12, 6), steel); b.rotation.z = Math.PI / 2; b.position.set(0, y0 + H, -D / 2 + 0.02 + i * (D - 0.04) / 12); g.add(b); }
  for (const z of [-D / 2, D / 2]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, W + 0.12, 6), steel); b.rotation.z = Math.PI / 2; b.position.set(0, y0 + H, z); g.add(b); }
  for (const x of [-(W + 0.12) / 2, (W + 0.12) / 2]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, D, 6), steel); b.rotation.x = Math.PI / 2; b.position.set(x, y0 + H, 0); g.add(b); }
  // sausages with grill marks
  const markTex = (() => { const c = document.createElement('canvas'); c.width = 64; c.height = 16; const x = c.getContext('2d'); x.fillStyle = '#b5532c'; x.fillRect(0, 0, 64, 16); x.fillStyle = '#4a1e0e'; for (let i = 6; i < 64; i += 12) x.fillRect(i, 0, 3, 16); const tx = new THREE.CanvasTexture(x.canvas); tx.colorSpace = THREE.SRGBColorSpace; return tx; })();
  const sausM = new THREE.MeshStandardMaterial({ map: markTex, roughness: 0.4 });
  for (let i = 0; i < 4; i++) { const s = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.09, 4, 10), sausM); s.rotation.set(0, rr(-0.15, 0.15), Math.PI / 2); s.position.set(-0.13 + rr(-0.01, 0.01), y0 + H + 0.016, -0.1 + i * 0.045); s.castShadow = true; g.add(s); }
  // glazed chicken wings: a drumette and a flat
  const wingM = new THREE.MeshStandardMaterial({ color: 0xa8501c, roughness: 0.3, metalness: 0.05 });
  for (let i = 0; i < 4; i++) {
    const w = new THREE.Group(); w.position.set(0.1 + (i % 2) * 0.08, y0 + H + 0.018, -0.07 + Math.floor(i / 2) * 0.11); w.rotation.y = rr(-0.6, 0.6);
    const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.035, 4, 10), wingM); a.rotation.z = Math.PI / 2; a.position.x = -0.022; a.scale.set(1, 1, 0.8);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 8), wingM); b.scale.set(1.3, 0.55, 0.85); b.position.x = 0.025; b.rotation.y = 0.4;
    a.castShadow = b.castShadow = true; w.add(a, b); g.add(w);
  }
  // smoke
  for (let i = 0; i < 16; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTex, color: 0xb8b4b0, transparent: true, depthWrite: false, opacity: 0 })); scene.add(s); bbqFx.smoke.push({ s, life: rr(0, 1) }); }
  bbqFx.light = new THREE.PointLight(0xff7a2a, 1.4, 3, 1.6); bbqFx.light.position.set(BBQ.x, 0.45, BBQ.z); scene.add(bbqFx.light);
  bbqFx.top = new V3(BBQ.x, y0 + H + 0.03, BBQ.z);
  colliders.push({ x: BBQ.x, z: BBQ.z, r: 0.36 });
  let last = 0;
  tickers.push((now) => {
    const dt = Math.min(0.05, now - last); last = now;
    for (const fl of bbqFx.flames) { const k = 0.75 + 0.25 * Math.sin(now * fl.sp + fl.ph) + 0.12 * Math.sin(now * 23 + fl.ph * 3); fl.f.scale.set(fl.sc * (0.9 + 0.1 * k), fl.sc * k, fl.sc * (0.9 + 0.1 * k)); fl.f.rotation.z = Math.sin(now * 3 + fl.ph) * 0.15; }
    const glow = 0.75 + 0.2 * Math.sin(now * 2.1) + 0.1 * Math.sin(now * 7.3);
    for (const e of bbqFx.embers) e.m.emissiveIntensity = e.base * (0.72 + 0.2 * Math.sin(now * e.sp + e.ph) + 0.08 * Math.sin(now * 3.7 * e.sp + e.ph * 2)); bbqFx.light.intensity = 0.7 + 0.35 * glow; bbqFx.halo.material.opacity = 0.22 + 0.12 * glow;
    for (const p of bbqFx.smoke) {
      p.life += dt / 3.2; if (p.life >= 1) { p.life = 0; p.off = new V3(rr(-0.15, 0.15), 0, rr(-0.1, 0.1)); }
      const o = p.off || new V3(); const k = p.life;
      p.s.position.set(bbqFx.top.x + o.x + k * 0.35 + Math.sin(now + k * 5) * 0.04, bbqFx.top.y + k * 1.1, bbqFx.top.z + o.z - k * 0.15);
      p.s.scale.setScalar(0.08 + k * 0.45); p.s.material.opacity = Math.sin(Math.PI * k) * 0.22;
    }
    bbqFx.sparkT -= dt; if (bbqFx.sparkT <= 0) { bbqFx.sparkT = rr(0.6, 1.6); sparkle(bbqFx.top.clone().add(new V3(rr(-0.15, 0.15), 0, rr(-0.1, 0.1))), 3, 0.02); }
  });
}

// ---------- festival food stalls (yatai), food you can eat in walk mode ----------
const FOOD_LOCAL = new V3(0.001, 0.064, 0.028); // where food sits in his right hand (from the Blender eat animation)
const mat = (c, r = 0.5, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...extra });
const stickM = mat(0xd8b88a, 0.8);
function stick(len = 0.085) { const s = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, len, 6), stickM); s.position.y = -len / 2 + 0.012; return s; }
const FOODS = {
  salmon: () => { const g = new THREE.Group(); const r = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.016, 0.02), mat(0xfbfaf4, 0.9)); const f = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.006, 0.024), mat(0xff8a5c, 0.35)); f.position.y = 0.011; g.add(r, f); return g; },
  tuna: () => { const g = FOODS.salmon(); g.children[1].material = mat(0xc8243a, 0.35); return g; },
  maki: () => { const g = new THREE.Group(); const n = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.022, 16), mat(0x1f3324, 0.8)); const r = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.0135, 0.0225, 16), mat(0xfbfaf4, 0.9)); const c = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.023, 10), mat(0xff7a59, 0.4)); g.add(n, r, c); return g; },
  ringo: () => { const g = new THREE.Group(); const a = new THREE.Mesh(new THREE.SphereGeometry(0.022, 20, 14), mat(0xd3121c, 0.08, { metalness: 0.1 })); a.position.y = 0.022; g.add(a, stick()); return g; },
  ichigo: () => { const g = new THREE.Group(); for (let i = 0; i < 3; i++) { const s = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.02, 12), mat(0xe0213a, 0.1)); s.rotation.x = Math.PI; s.position.y = 0.012 + i * 0.021; g.add(s); } g.add(stick(0.12)); return g; },
  budo: () => { const g = new THREE.Group(); for (let i = 0; i < 3; i++) { const s = new THREE.Mesh(new THREE.SphereGeometry(0.011, 12, 10), mat(0x6b2a8a, 0.1)); s.position.y = 0.012 + i * 0.021; g.add(s); } g.add(stick(0.12)); return g; },
  momo: (c = 0xf6f1e6) => { const g = new THREE.Group(); const b = new THREE.Mesh(new THREE.SphereGeometry(0.02, 18, 12), mat(c, 0.7)); b.scale.set(1, 0.75, 1); const t = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.012, 10), mat(c, 0.7)); t.position.y = 0.017; g.add(b, t); return g; },
  momoF: () => FOODS.momo(0xd99a44), momoC: () => { const g = FOODS.momo(); const s = new THREE.Mesh(new THREE.SphereGeometry(0.021, 16, 10, 0, 6.3, 0, 1.2), mat(0xc0281a, 0.3)); s.scale.set(1, 0.78, 1); g.add(s); return g; },
  tako: (sauce = 0x5a2a12) => { const g = new THREE.Group(); for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.012, 14, 10), mat(0xc9853e, 0.6)); b.position.y = 0.012 + i * 0.023; const s = new THREE.Mesh(new THREE.SphereGeometry(0.0123, 14, 8, 0, 6.3, 0, 1.0), mat(sauce, 0.25)); s.position.copy(b.position); g.add(b, s); } g.add(stick(0.12)); return g; },
  takoC: () => FOODS.tako(0xf2d16b), takoS: () => FOODS.tako(0xb3200f),
  taiyaki: (c = 0xc98a3e) => { const sh = new THREE.Shape(); sh.moveTo(-0.03, 0); sh.quadraticCurveTo(-0.01, 0.018, 0.018, 0.008); sh.lineTo(0.032, 0.016); sh.lineTo(0.028, 0); sh.lineTo(0.032, -0.016); sh.lineTo(0.018, -0.008); sh.quadraticCurveTo(-0.01, -0.018, -0.03, 0);
    const m2 = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2 }), mat(c, 0.6)); m2.geometry.center(); m2.rotation.z = Math.PI / 2; const g = new THREE.Group(); g.add(m2); return g; },
  taiyakiC: () => FOODS.taiyaki(0xd9a24e), taiyakiK: () => FOODS.taiyaki(0x8a5428),
  dango: (cols = [0xf7a1c4, 0xfaf6ee, 0x9ccc65]) => { const g = new THREE.Group(); cols.forEach((c, i) => { const b = new THREE.Mesh(new THREE.SphereGeometry(0.012, 14, 10), mat(c, 0.6)); b.position.y = 0.012 + i * 0.023; g.add(b); }); g.add(stick(0.12)); return g; },
  dangoM: () => FOODS.dango([0xb9792e, 0xb9792e, 0xb9792e]), dangoA: () => FOODS.dango([0x4a2121, 0x4a2121, 0x4a2121]),
  sausage: () => { const g = new THREE.Group(); const s = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.05, 4, 10), mat(0xa84a26, 0.4)); s.position.y = 0.03; g.add(s, stick(0.09)); return g; },
  wing: () => { const g = new THREE.Group(); const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, 0.03, 4, 10), mat(0xa8501c, 0.3)); const b = new THREE.Mesh(new THREE.SphereGeometry(0.019, 12, 8), mat(0xa8501c, 0.3)); b.scale.set(0.6, 1.2, 0.8); b.position.y = 0.035; g.add(a, b); return g; },
};
const STALLS = [
  { id: 'sushi', jp: '寿司', en: 'Sushi-ya', col: '#d8322b', x: 3.6, z: -1.9, menu: [['🍣', 'Salmon nigiri', 'salmon'], ['🍣', 'Tuna nigiri', 'tuna'], ['🍙', 'Maki roll', 'maki']] },
  { id: 'ringo', jp: 'りんご飴', en: 'Ringo-ame', col: '#ff4f86', x: 4.3, z: -0.7, menu: [['🍎', 'Ringo-ame', 'ringo'], ['🍓', 'Ichigo-ame', 'ichigo'], ['🍇', 'Budō-ame', 'budo']] },
  { id: 'momo', jp: 'モモ', en: 'Momo', col: '#ff9f1c', x: 4.6, z: 0.6, menu: [['🥟', 'Steamed momo', 'momo'], ['🥟', 'Fried momo', 'momoF'], ['🌶️', 'Chilli momo', 'momoC']] },
  { id: 'tako', jp: 'たこ焼き', en: 'Takoyaki', col: '#2f7de1', x: 4.5, z: 1.9, menu: [['🐙', 'Classic takoyaki', 'tako'], ['🧀', 'Cheese takoyaki', 'takoC'], ['🌶️', 'Spicy takoyaki', 'takoS']] },
  { id: 'taiyaki', jp: 'たい焼き', en: 'Taiyaki', col: '#2fa866', x: 4.1, z: 3.15, menu: [['🐟', 'Red bean taiyaki', 'taiyaki'], ['🍮', 'Custard taiyaki', 'taiyakiC'], ['🍫', 'Chocolate taiyaki', 'taiyakiK']] },
  { id: 'dango', jp: '団子', en: 'Dango', col: '#9b5de5', x: 3.4, z: 4.25, menu: [['🍡', 'Hanami dango', 'dango'], ['🍡', 'Mitarashi dango', 'dangoM'], ['🍡', 'Anko dango', 'dangoA']] },
];
const BBQ_MENU = { id: 'bbq', jp: 'バーベキュー', en: 'Barbecue', menu: [['🌭', 'Grilled sausage', 'sausage'], ['🍗', 'Chicken wing', 'wing']] };
const PLAZA = new V3(1.7, 0, 1.0); // the stalls face this open space (the barbecue is here)
function stripeTex(col) { const c = document.createElement('canvas'); c.width = 128; c.height = 16; const g = c.getContext('2d');
  for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#fffaf2' : col; g.fillRect(i * 16, 0, 16, 16); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
function signTex(s) { const c = document.createElement('canvas'); c.width = 512; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#fff8ec'; g.fillRect(0, 0, 512, 128); g.strokeStyle = s.col; g.lineWidth = 10; g.strokeRect(5, 5, 502, 118);
  g.fillStyle = s.col; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 58px "Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif'; g.fillText(s.jp, 256, 52);
  g.fillStyle = '#3a2a22'; g.font = 'bold 30px Inter, system-ui, sans-serif'; g.fillText(s.en, 256, 103);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
function buildStalls() {
  const wood = mat(0x8b5a2b, 0.8), top = mat(0xd7b07a, 0.7), postM = mat(0x6b4426, 0.7);
  for (const s of STALLS) {
    const g = new THREE.Group(); g.position.set(s.x, 0, s.z); g.rotation.y = Math.atan2(PLAZA.x - s.x, PLAZA.z - s.z); scene.add(g);
    const box = (w, h, d, x, y, z, m2) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m2); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; g.add(b); return b; };
    box(0.92, 0.44, 0.4, 0, 0.22, 0.02, wood);
    box(0.92, 0.3, 0.012, 0, 0.24, 0.226, mat(s.col, 0.6));
    box(0.98, 0.03, 0.46, 0, 0.455, 0.02, top);
    for (const [px, pz] of [[-0.46, -0.24], [0.46, -0.24], [-0.46, 0.28], [0.46, 0.28]]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.2, 8), postM); p.position.set(px, 0.6, pz); p.castShadow = true; g.add(p); }
    const tex = stripeTex(s.col); tex.wrapS = THREE.RepeatWrapping; tex.repeat.set(1.2, 1);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.02, 0.78), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 })); roof.position.set(0, 1.2, 0.04); roof.rotation.x = 0.2; roof.castShadow = true; g.add(roof);
    const val = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.1, 0.012), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 })); val.position.set(0, 1.08, 0.43); g.add(val);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.195), new THREE.MeshStandardMaterial({ map: signTex(s), roughness: 0.6, emissive: 0xffffff, emissiveMap: signTex(s), emissiveIntensity: 0.35 })); sign.position.set(0, 0.92, 0.3); g.add(sign);
    // food on display along the counter
    s.menu.slice(0, 2).forEach(([, , key], i) => { const f = FOODS[key](); f.scale.setScalar(1.5); f.position.set(-0.34 + i * 0.16, 0.5, 0.12); g.add(f); });
    // cooking station on the counter, and the shopkeeper behind it
    const st = STATIONS[s.id](g); st.group.position.set(0.2, 0.47, 0.0); g.add(st.group); s.station = st;
    s.back = g.localToWorld(new V3(-0.02, 0, -0.36)); s.out = g.localToWorld(new V3(-0.02, 0, -0.72)); s.yawOut = g.rotation.y; // where the seller stands, facing the customer
    g.updateMatrixWorld(true);
    chochin(g.localToWorld(new V3(0.5, 1.1, 0.3)));
    s.front = g.localToWorld(new V3(0, 0, 0.62)); s.yawIn = g.rotation.y + Math.PI; // facing the counter
    colliders.push({ x: s.x, z: s.z, r: 0.42 }, { ...g.localToWorld(new V3(-0.32, 0, 0)), r: 0.25 }, { ...g.localToWorld(new V3(0.32, 0, 0)), r: 0.25 });
  }
  colliders.forEach((c) => { if (c.y !== undefined) delete c.y; });
}
// ---------- shopkeepers and cooking stations ----------
const steamPool = Array.from({ length: 48 }, () => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTex, color: 0xf4f1ee, transparent: true, depthWrite: false, opacity: 0 })); s.visible = false; scene.add(s); return { s, life: 0, v: new V3() }; });
let steamHead = 0; const steamSrc = [];
function puff(at, n = 1, big = 1) { for (let i = 0; i < n; i++) { const p = steamPool[steamHead++ % steamPool.length]; p.life = 1; p.big = big; p.s.visible = true; p.s.position.copy(at).add(new V3(rr(-0.03, 0.03), 0, rr(-0.03, 0.03))); p.v.set(rr(-0.02, 0.02), rr(0.12, 0.2) * big, rr(-0.02, 0.02)); } }
tickers.push((() => { let last = 0; return (now) => { const dt = Math.min(0.05, now - last); last = now;
  for (const s of steamSrc) { s.t -= dt; if (s.t <= 0) { s.t = rr(0.18, 0.4) / s.rate; s.obj.updateMatrixWorld(); puff(s.obj.getWorldPosition(new V3()), 1, s.big); } }
  for (const p of steamPool) { if (p.life <= 0) continue; p.life -= dt / 1.8; p.s.position.addScaledVector(p.v, dt); p.s.position.x += Math.sin(now * 2 + p.life * 6) * 0.0015;
    p.s.scale.setScalar((0.05 + (1 - p.life) * 0.16) * p.big); p.s.material.opacity = Math.sin(Math.PI * Math.max(0, p.life)) * 0.35; if (p.life <= 0) p.s.visible = false; } }; })());
function makeVendor(style) {
  const root = new THREE.Group(), skin = mat(0xf0c8a0, 0.7), shirt = mat(style.shirt, 0.8), apron = mat(style.apron, 0.85), dark = mat(0x22180f, 0.6);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.2, 6, 14), shirt); body.position.y = 0.5; root.add(body);
  const ap = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.24, 0.012), apron); ap.position.set(0, 0.45, 0.102); root.add(ap);
  const head = new THREE.Group(); head.position.y = 0.78; root.add(head);
  head.add(new THREE.Mesh(new THREE.SphereGeometry(0.095, 20, 16), skin));
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.099, 20, 12, 0, Math.PI * 2, 0, 1.25), mat(style.hair || 0x2a1d16, 0.8)); hair.rotation.x = -0.35; hair.position.y = 0.006; head.add(hair);
  for (const sx of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 8), dark); e.position.set(sx * 0.034, 0.012, 0.086); head.add(e);
    const ck = new THREE.Mesh(new THREE.CircleGeometry(0.014, 12), new THREE.MeshBasicMaterial({ color: 0xf29a9a, transparent: true, opacity: 0.6 })); ck.position.set(sx * 0.055, -0.016, 0.083); ck.rotation.y = sx * 0.55; head.add(ck); }
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0045, 6, 14, Math.PI), dark); smile.rotation.z = Math.PI; smile.position.set(0, -0.022, 0.088); head.add(smile);
  if (style.hat === 'hachimaki') { const h = new THREE.Mesh(new THREE.TorusGeometry(0.094, 0.012, 8, 28), mat(style.hatCol || 0xffffff, 0.8)); h.rotation.x = Math.PI / 2 + 0.25; h.position.y = 0.035; head.add(h);
    const k = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), mat(style.hatCol || 0xffffff, 0.8)); k.position.set(0, 0.03, -0.095); head.add(k); }
  if (style.hat === 'topi') { // Nepali dhaka topi for the momo seller
    const tc = document.createElement('canvas'); tc.width = 128; tc.height = 32; const tg = tc.getContext('2d'); tg.fillStyle = '#8b1a2b'; tg.fillRect(0, 0, 128, 32);
    for (let i = 0; i < 60; i++) { tg.fillStyle = ['#f2c14e', '#2e86ab', '#ffffff', '#3aa655', '#e4572e'][i % 5]; tg.fillRect(rnd() * 128, rnd() * 32, 4, 3); }
    const tt = new THREE.CanvasTexture(tc); tt.colorSpace = THREE.SRGBColorSpace;
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.096, 0.075, 20), new THREE.MeshStandardMaterial({ map: tt, roughness: 0.8 })); t.position.set(0, 0.07, -0.005); t.rotation.x = -0.12; head.add(t); }
  if (style.hat === 'cap') { const c = new THREE.Mesh(new THREE.SphereGeometry(0.1, 18, 10, 0, Math.PI * 2, 0, 1.3), mat(style.hatCol, 0.7)); c.position.y = 0.012; head.add(c);
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.008, 18, 1, false, -Math.PI / 2, Math.PI), mat(style.hatCol, 0.7)); b.position.set(0, 0.035, 0.07); head.add(b); }
  if (style.hat === 'bandana') { const c = new THREE.Mesh(new THREE.SphereGeometry(0.101, 18, 10, 0, Math.PI * 2, 0, 1.2), mat(style.hatCol, 0.8)); c.rotation.x = -0.25; c.position.y = 0.012; head.add(c); }
  const arm = (side) => { const pv = new THREE.Group(); pv.position.set(side * 0.13, 0.62, 0); const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.14, 4, 10), shirt); a.position.y = -0.09;
    const h = new THREE.Mesh(new THREE.SphereGeometry(0.033, 12, 10), skin); h.position.y = -0.19; pv.add(a, h); root.add(pv); return { pv, hand: h }; };
  const L = arm(1), R = arm(-1);
  root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { root, head, armL: L.pv, armR: R.pv, handR: R.hand, handL: L.hand, ph: rr(0, 6.28), serveT: -1 };
}
const STATIONS = {
  momo: (g) => { const st = new THREE.Group(); const steel = mat(0xb8bcc2, 0.3, { metalness: 0.8 }), bam = mat(0xd8b072, 0.8), ring = mat(0xa77d45, 0.8);
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.085, 0.06, 22), steel); pot.position.y = 0.03; st.add(pot);
    for (let i = 0; i < 2; i++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.092, 0.045, 22), bam); b.position.y = 0.085 + i * 0.048; st.add(b); const r = new THREE.Mesh(new THREE.TorusGeometry(0.093, 0.004, 6, 22), ring); r.rotation.x = Math.PI / 2; r.position.y = b.position.y + 0.018; st.add(r); }
    const lid = new THREE.Group(); lid.position.set(0.09, 0.155, 0); const ld = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.093, 0.04, 22), bam); ld.position.set(-0.09, 0.02, 0); lid.add(ld); st.add(lid);
    const vent = new THREE.Object3D(); vent.position.set(0, 0.2, 0); st.add(vent); steamSrc.push({ obj: vent, t: 0, rate: 1.6, big: 1 });
    return { group: st, lid, pick: new V3(0, 0.16, 0) }; },
  sushi: (g) => { const st = new THREE.Group(); const brd = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.018, 0.15), mat(0xd9a86a, 0.7)); brd.position.y = 0.009; st.add(brd);
    const fish = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.034, 0.05), mat(0xff8a5c, 0.35)); fish.position.set(-0.05, 0.035, 0.02); st.add(fish);
    for (let i = 0; i < 4; i++) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.035, 0.051), mat(0xffffff, 0.5)); w.position.set(-0.095 + i * 0.03, 0.0352, 0.02); w.rotation.y = 0.3; st.add(w); }
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.002, 0.024), mat(0xdfe3e8, 0.15, { metalness: 0.9 })); blade.position.set(0.07, 0.02, 0.045); blade.rotation.y = -0.4; st.add(blade);
    const hnd = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.012, 0.014), mat(0x3a2414, 0.7)); hnd.position.set(0.13, 0.022, 0.07); hnd.rotation.y = -0.4; st.add(hnd);
    const mat2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.006, 0.08), new THREE.MeshStandardMaterial({ map: stripeTex('#a8844f'), roughness: 0.8 })); mat2.position.set(0.06, 0.021, -0.035); st.add(mat2);
    const rice = new THREE.Mesh(new THREE.SphereGeometry(0.03, 14, 10), mat(0xfbfaf4, 0.9)); rice.scale.set(1.2, 0.35, 0.8); rice.position.set(0.06, 0.028, -0.035); st.add(rice);
    return { group: st, pick: new V3(-0.05, 0.06, 0.02) }; },
  ringo: (g) => { const st = new THREE.Group(); const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.07, 20), mat(0x3a3a3e, 0.4, { metalness: 0.6 })); pot.position.set(-0.07, 0.035, 0); st.add(pot);
    const syr = new THREE.Mesh(new THREE.CircleGeometry(0.055, 20), mat(0xb3000f, 0.05, { metalness: 0.1 })); syr.rotation.x = -Math.PI / 2; syr.position.set(-0.07, 0.066, 0); st.add(syr);
    const rack = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.03, 0.05), mat(0x9c6b3a, 0.8)); rack.position.set(0.07, 0.015, 0); st.add(rack);
    for (let i = 0; i < 3; i++) { const a = FOODS.ringo(); a.position.set(0.035 + i * 0.035, 0.1, 0); st.add(a); }
    const vent = new THREE.Object3D(); vent.position.set(-0.07, 0.08, 0); st.add(vent); steamSrc.push({ obj: vent, t: 0, rate: 0.5, big: 0.6 });
    return { group: st, pick: new V3(0.07, 0.12, 0) }; },
  tako: (g) => { const st = new THREE.Group(); const pan = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.16), mat(0x2b2b2d, 0.6, { metalness: 0.5 })); pan.position.y = 0.015; st.add(pan);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.017, 12, 10), mat(0xc9853e, 0.6)); b.position.set(-0.09 + c * 0.045, 0.03, -0.045 + r * 0.045); st.add(b); }
    const vent = new THREE.Object3D(); vent.position.set(0, 0.06, 0); st.add(vent); steamSrc.push({ obj: vent, t: 0, rate: 1.2, big: 0.8 });
    return { group: st, pick: new V3(0, 0.05, 0) }; },
  taiyaki: (g) => { const st = new THREE.Group(); const iron = mat(0x2b2b2d, 0.6, { metalness: 0.5 });
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.014, 0.1), iron); a.position.y = 0.007; st.add(a);
    const top = new THREE.Group(); top.position.set(0, 0.014, -0.05); const b = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.014, 0.1), iron); b.position.set(0, 0, -0.05); top.add(b); top.rotation.x = -1.0; st.add(top);
    const f = FOODS.taiyaki(); f.rotation.x = -Math.PI / 2; f.position.set(0, 0.02, 0); f.scale.setScalar(1.2); st.add(f);
    const vent = new THREE.Object3D(); vent.position.set(0, 0.05, 0); st.add(vent); steamSrc.push({ obj: vent, t: 0, rate: 0.7, big: 0.7 });
    return { group: st, pick: new V3(0, 0.04, 0) }; },
  dango: (g) => { const st = new THREE.Group(); const gr = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.1), mat(0x2b2b2d, 0.6, { metalness: 0.4 })); gr.position.y = 0.02; st.add(gr);
    const glow = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.004, 0.08), new THREE.MeshBasicMaterial({ color: 0xc8360a, toneMapped: false })); glow.position.y = 0.041; st.add(glow);
    for (let i = 0; i < 3; i++) { const d = FOODS[['dango', 'dangoM', 'dangoA'][i]](); d.rotation.z = Math.PI / 2; d.position.set(0.0, 0.055, -0.03 + i * 0.03); st.add(d); }
    const vent = new THREE.Object3D(); vent.position.set(0, 0.07, 0); st.add(vent); steamSrc.push({ obj: vent, t: 0, rate: 0.6, big: 0.6 });
    return { group: st, pick: new V3(0, 0.07, 0) }; },
};
const VENDOR_STYLE = {
  sushi: { shirt: 0xffffff, apron: 0x1f3b73, hat: 'hachimaki', hatCol: 0xffffff },
  ringo: { shirt: 0xffd6e2, apron: 0xff4f86, hat: 'bandana', hatCol: 0xff4f86, hair: 0x5a3420 },
  momo: { shirt: 0xf5ecd8, apron: 0xff9f1c, hat: 'topi' },
  tako: { shirt: 0xe9f1ff, apron: 0x2f7de1, hat: 'hachimaki', hatCol: 0xd8322b },
  taiyaki: { shirt: 0xf3fff2, apron: 0x2fa866, hat: 'cap', hatCol: 0x2fa866 },
  dango: { shirt: 0xf3eaff, apron: 0x9b5de5, hat: 'bandana', hatCol: 0x9b5de5, hair: 0x3b2618 },
};
tickers.push((now) => {
  for (const s of STALLS) { const v = s.vendor; if (!v) continue; const T = v.serveT; // (code-made vendors are no longer used)
    v.root.position.y = Math.sin(now * 1.6 + v.ph) * 0.006; v.head.rotation.z = Math.sin(now * 0.9 + v.ph) * 0.06;
    if (T < 0) { // cooking at the station with the left hand, right hand resting
      v.root.rotation.y += (0.35 - v.root.rotation.y) * 0.1; v.armL.rotation.set(-1.0 + Math.sin(now * 3.2 + v.ph) * 0.18, 0, 0.25 + Math.sin(now * 2.1) * 0.08); v.armR.rotation.set(-0.15, 0, -0.12);
    } else if (T < 0.45) { const k = T / 0.45; v.root.rotation.y += (0.55 - v.root.rotation.y) * 0.25; v.armR.rotation.set(-0.15 - 1.0 * k, 0, -0.12 + 0.6 * k); v.armL.rotation.set(-0.6, 0, 0.2); }
    else if (T < 1.0) { const k = Math.min(1, (T - 0.45) / 0.4); v.root.rotation.y += (0 - v.root.rotation.y) * 0.25; v.armR.rotation.set(-1.15 - 0.35 * k, 0, 0.48 - 0.48 * k); }
    else { v.armR.rotation.set(-1.5 + Math.min(1, (T - 1.0) / 0.5) * 1.35, 0, 0); }
  }
});
// ---------- sellers: Dai Leo and Didi Asha from FUN LINGO each run three stalls ----------
const SELLERS = [{ name: 'Dai Leo', file: 'teacher', stalls: [0, 1, 2] }, { name: 'Didi Asha', file: 'didi_asha', stalls: [3, 4, 5] }];
const sellers = [];
function sPlay(sl, name, fade = 0.3, once = false) { const a = sl.actions[name]; if (!a) return; if (sl.cur === name && !once) return;
  if (once) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; } a.reset().fadeIn(fade).play(); if (sl.cur && sl.cur !== name && sl.actions[sl.cur]) sl.actions[sl.cur].fadeOut(fade); sl.cur = name; }
function sellerGoTo(sl, si) { // walk out the back of the stall, along the row behind the stalls, and in behind the next one (never through them)
  if (sl.target === si && sl.state === 'move') return; if (sl.at === si && sl.state !== 'move') return;
  const from = sl.state === 'move' ? sl.lastOut : sl.at, path = [];
  if (sl.state !== 'move') path.push(STALLS[from].out.clone());
  const step = si > from ? 1 : -1; for (let i = from + step; i !== si + step; i += step) path.push(STALLS[i].out.clone());
  path.push(STALLS[si].back.clone());
  sl.lastOut = from; sl.path = path; sl.target = si; sl.state = 'move'; sPlay(sl, 'walk', 0.3);
}
async function loadSellers(daiH) {
  try {
    const r = await fetch('sellers_glb.js?v=' + BUILD); if (!r.ok) return;
    const txt = await r.text(), data = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
    for (const S of SELLERS) {
      const bin = atob(data[S.file]), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const gl = await new Promise((res, rej) => loader.parse(u8.buffer, '', res, rej)); const mdl = gl.scene;
      mdl.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
      const bb = new THREE.Box3().setFromObject(mdl), s = (daiH * 1.12) / Math.max(0.01, bb.max.y - bb.min.y); mdl.scale.setScalar(s); mdl.position.y = -bb.min.y * s;
      const root = new THREE.Group(); root.add(mdl); scene.add(root);
      const mixer = new THREE.AnimationMixer(mdl), actions = {}; for (const c of gl.animations) actions[c.name] = mixer.clipAction(c);
      const sl = { ...S, root, mixer, actions, cur: null, hands: [mdl.getObjectByName('mixamorigRightHand'), mdl.getObjectByName('mixamorigLeftHand')].filter(Boolean), at: S.stalls[0], target: S.stalls[0], state: 'tend', wait: rr(8, 14), serveT: -1, yaw: 0, greeted: null };
      const st = STALLS[sl.at]; root.position.copy(st.back); sl.yaw = st.yawOut; root.rotation.y = sl.yaw; sPlay(sl, 'idle', 0);
      for (const i of S.stalls) STALLS[i].seller = sl; sellers.push(sl);
      await new Promise((res) => setTimeout(res, 0));
    }
  } catch (e) { console.warn('sellers', e); }
}
function sellerHand(sl) { // the hand that is raised (they hand food over with a wave)
  let best = null, y = -1e9; for (const h of sl.hands) { h.updateWorldMatrix(true, false); const p = h.getWorldPosition(new V3()); if (p.y > y) { y = p.y; best = p; } } return best || sl.root.position.clone().add(new V3(0, 0.5, 0));
}
function tickSellers(dt) {
  for (const sl of sellers) {
    sl.mixer.update(dt); const r = sl.root;
    if (sl.state === 'move') {
      const goal = sl.path[0], d = new V3(goal.x - r.position.x, 0, goal.z - r.position.z), L = d.length();
      if (L < 0.05) { sl.path.shift(); const idx = STALLS.findIndex((s) => s.out.distanceTo(goal) < 0.01); if (idx >= 0) sl.lastOut = idx;
        if (!sl.path.length) { sl.at = sl.target; sl.state = 'tend'; sl.wait = rr(10, 16); sPlay(sl, 'idle', 0.35); } }
      else { const w = Math.atan2(d.x, d.z); sl.yaw += Math.atan2(Math.sin(w - sl.yaw), Math.cos(w - sl.yaw)) * damp(8, dt); r.rotation.y = sl.yaw; const sp = Math.min(L, 0.62 * dt); r.position.addScaledVector(d.normalize(), sp); }
    } else {
      const st = STALLS[sl.at]; let want = st.yawOut;
      if (sl.serveT >= 0 && sl.serveT < 0.45) want = st.yawOut + 0.6; // turn to the cooking station
      sl.yaw += Math.atan2(Math.sin(want - sl.yaw), Math.cos(want - sl.yaw)) * damp(6, dt); r.rotation.y = sl.yaw;
      if (sl.state === 'tend' && sl.serveT < 0) {
        // greet a customer with a bow (Dai Leo does a namaste at the momo stall)
        const cust = phase === 'explore' && Math.hypot(dai.position.x - st.front.x, dai.position.z - st.front.z) < 0.6;
        if (cust && sl.greeted !== sl.at) { sl.greeted = sl.at; sPlay(sl, STALLS[sl.at].id === 'momo' && sl.actions.namaste ? 'namaste' : 'bow', 0.3, true); setTimeout(() => { if (sl.serveT < 0 && sl.state === 'tend') sPlay(sl, 'idle', 0.4); }, 2400); }
        if (!cust && sl.greeted === sl.at && Math.hypot(dai.position.x - st.front.x, dai.position.z - st.front.z) > 1.2) sl.greeted = null;
        sl.wait -= dt; if (sl.wait <= 0 && !cust) { const others = sl.stalls.filter((i) => i !== sl.at); sellerGoTo(sl, others[(rnd() * others.length) | 0]); }
      }
    }
  }
}

// ---- eating ----
const eat = { on: false, t: 0, food: null, bites: 0, near: null, bubble: null };
const yumTex = (() => { const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(8, 8, 240, 92, 40); g.fill(); g.beginPath(); g.moveTo(110, 96); g.lineTo(128, 124); g.lineTo(146, 96); g.fill();
  g.fillStyle = '#d8322b'; g.font = 'bold 52px Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('Yum! 😋', 128, 56);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
eat.bubble = new THREE.Sprite(new THREE.SpriteMaterial({ map: yumTex, transparent: true, depthWrite: false, depthTest: false })); eat.bubble.scale.set(0.26, 0.13, 1); eat.bubble.visible = false; eat.bubble.renderOrder = 10; scene.add(eat.bubble);
function nearestShop() {
  const p = dai.position; let best = null, bd = 0.42;
  for (const s of STALLS) { const d = Math.hypot(p.x - s.front.x, p.z - s.front.z); if (d < bd) { bd = d; best = s; } }
  if (!best && Math.hypot(p.x - BBQ.x, p.z - BBQ.z) < 0.85) best = BBQ_MENU;
  return best;
}
function showMenu(s) {
  const el = $('menu');
  if (!s) { el.classList.add('off'); eat.near = null; return; }
  if (eat.near === s) return; eat.near = s; eat.lastShop = s;
  if (s.seller) sellerGoTo(s.seller, STALLS.indexOf(s));
  el.querySelector('h3').textContent = s.en + '  ' + s.jp;
  const list = el.querySelector('.items'); list.innerHTML = '';
  for (const [emo, name, key] of s.menu) { const b = document.createElement('button'); b.innerHTML = `<span class="e">${emo}</span><span>${name}</span>`; b.addEventListener('click', (e) => { e.stopPropagation(); startEat(key); }); list.appendChild(b); }
  el.classList.remove('off');
}
function startEat(key) {
  if (eat.on || !FOODS[key]) return;
  $('menu').classList.add('off'); eat.near = null;
  eat.src = eat.lastShop; eat.on = true; eat.t = 0; eat.bites = 0; eat.stage = 'serve'; eat.food = FOODS[key](); eat.food.userData.s = 1.5; eat.food.scale.setScalar(1.5); eat.food.visible = false; eat.food.traverse((o) => { if (o.isMesh) o.castShadow = true; }); scene.add(eat.food);
  ex.mode = 'eat'; if (eat.src && eat.src.seller) sellerGoTo(eat.src.seller, STALLS.indexOf(eat.src));
}
function serveTick(dt) { // the seller comes to this stall if needed, takes the food from the station and hands it over (barbecue: straight off the grill)
  const s = eat.src, sl = s && s.seller, T = eat.t;
  handBone.updateWorldMatrix(true, false); const hand = handBone.localToWorld(FOOD_LOCAL.clone());
  if (sl) {
    if (sl.state === 'move' || sl.at !== STALLS.indexOf(s)) { eat.t = 0; eat.food.visible = false; return false; } // wait for the seller to walk over
    sl.serveT = T;
    s.station.group.updateMatrixWorld(); const pick = s.station.group.localToWorld(s.station.pick.clone());
    if (s.station.lid) { const k = T > 0.25 && T < 1.0 ? Math.sin(Math.PI * (T - 0.25) / 0.75) : 0; s.station.lid.rotation.z = k * 0.9; }
    if (T > 0.3 && !eat.puffed) { eat.puffed = true; puff(pick.clone().add(new V3(0, 0.04, 0)), s.station.lid ? 7 : 3, s.station.lid ? 1.3 : 0.7); }
    if (T > 0.45 && !eat.waved) { eat.waved = true; sPlay(sl, 'wave_goodbye', 0.25, true); }
    if (T < 0.42) { eat.food.visible = false; return false; }
    eat.food.visible = true; const vh = sellerHand(sl);
    if (T < 1.05) { eat.food.position.copy(pick).lerp(vh, Math.min(1, (T - 0.42) / 0.35)); eat.food.rotation.set(0, ex.face, 0); return false; }
    const k = Math.min(1, (T - 1.05) / 0.45), e = k * k * (3 - 2 * k); eat.food.position.copy(vh).lerp(hand, e); eat.food.position.y += Math.sin(Math.PI * e) * 0.05;
    if (k >= 1) { sl.serveT = -1; eat.puffed = false; eat.waved = false; setTimeout(() => { if (sl.serveT < 0 && sl.state === 'tend') sPlay(sl, 'idle', 0.4); }, 900); return true; } return false;
  }
  const grill = bbqFx.top.clone(); eat.food.visible = true;
  if (T < 0.35) { eat.food.position.copy(grill).add(new V3(0, T * 0.15, 0)); return false; }
  const k = Math.min(1, (T - 0.35) / 0.5), e = k * k * (3 - 2 * k); eat.food.position.copy(grill).lerp(hand, e); eat.food.position.y += Math.sin(Math.PI * e) * 0.12; sparkle(eat.food.position.clone(), 1, 0.01);
  return k >= 1;
}
function tickEat(dt) {
  if (!eat.on) { if (eat.bubbleT > 0) { eat.bubbleT -= dt; eat.bubble.material.opacity = Math.min(1, eat.bubbleT * 2); eat.bubble.position.set(dai.position.x, 0.98, dai.position.z); if (eat.bubbleT <= 0) eat.bubble.visible = false; } return; }
  eat.t += dt;
  if (eat.stage === 'serve') { if (serveTick(dt)) { eat.stage = 'eat'; eat.t = 0; eat.yaw = Math.atan2(camera.position.x - dai.position.x, camera.position.z - dai.position.z); play('eat', 0.25); } return; }
  const t = eat.t;
  let dA = Math.atan2(Math.sin(eat.yaw - ex.face), Math.cos(eat.yaw - ex.face)); ex.face += dA * damp(6, dt); dai.rotation.y = ex.face;
  // the food rides in his right hand
  handBone.updateWorldMatrix(true, false);
  eat.food.position.copy(handBone.localToWorld(FOOD_LOCAL.clone())); eat.food.rotation.set(0, ex.face, 0);
  // three bites at frames 13, 26, 39 of the clip
  const BITES = [0.5, 1.04, 1.58];
  let mo = 0; for (const b of BITES) { const d = t - b; if (d > -0.22 && d < 0.18) mo = Math.max(mo, d < 0 ? 1 + d / 0.22 : 1 - d / 0.18); }
  setMouth(Math.max(0, mo) * 0.85);
  while (eat.bites < 3 && t > BITES[eat.bites]) { eat.bites++; eat.food.scale.setScalar(1.5 * (1 - eat.bites / 3)); sparkle(eat.food.position.clone(), 5, 0.015); }
  if (eat.bites >= 3) eat.food.visible = false;
  if (t > 1.75 && !eat.yum) { eat.yum = true; eat.bubble.visible = true; eat.bubbleT = 1.6; }
  if (eat.yum) { eat.bubble.position.set(dai.position.x, 0.98, dai.position.z); }
  if (t > 3.9) { scene.remove(eat.food); eat.food = null; eat.on = false; eat.yum = false; setMouth(0); ex.mode = 'idle'; play('stand_idle', 0.35); }
}

// ---------- Beep says "Otanjōbi omedetō!" when the cake is cut ----------
const sayTex = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 200; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(8, 8, 496, 150, 44); g.fill(); g.beginPath(); g.moveTo(230, 154); g.lineTo(256, 194); g.lineTo(282, 154); g.fill();
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#d8322b'; let fs = 56; do { g.font = `bold ${fs}px "Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif`; fs -= 2; } while (g.measureText('お誕生日おめでとう！').width > 460 && fs > 20); g.fillText('お誕生日おめでとう！', 256, 64);
  g.fillStyle = '#3a2a22'; g.font = 'bold 34px Inter, system-ui, sans-serif'; g.fillText('Otanjōbi omedetō!', 256, 122);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const sayBubble = new THREE.Sprite(new THREE.SpriteMaterial({ map: sayTex, transparent: true, depthWrite: false, depthTest: false })); sayBubble.scale.set(0.5, 0.195, 1); sayBubble.visible = false; sayBubble.renderOrder = 10; scene.add(sayBubble);
let sayT = 0, sayDur = 4.2, sayPet = null;
const beepVoice = { buf: null };
async function loadBeepVoice() { // optional file: beep_omedeto_mp3.js (base64 of beep_omedeto.mp3)
  try { const r = await fetch('beep_omedeto_mp3.js?v=' + BUILD); if (!r.ok) return; const t = await r.text(); const b64 = t.slice(t.indexOf('"') + 1, t.lastIndexOf('"'));
    const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); beepVoice.bytes = u8.buffer; decodeBeep(); } catch (e) {}
}
function decodeBeep() { if (beepVoice.buf || !beepVoice.bytes || !music.ctx) return; music.ctx.decodeAudioData(beepVoice.bytes.slice(0)).then((b) => (beepVoice.buf = b)).catch(() => {}); }
function jaVoice() { const vs = (window.speechSynthesis && speechSynthesis.getVoices()) || []; return vs.find((v) => /^ja/i.test(v.lang)) || null; }
function unlockSpeech() { // iPhone/iPad only allow speech after a tap: say nothing once on "Tap to start"
  try { if (!window.speechSynthesis) return; speechSynthesis.getVoices(); const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch (e) {}
}
function beepSays() {
  sayPet = pets.find((p) => p.name === 'Beep') || null;
  sayT = sayDur = 4.2; sayBubble.visible = true;
  if (sayPet) { sayPet.hop = 1; petPlay(sayPet, 'wave', 0.25); }
  const ctx = music.ctx, t0 = ctx ? ctx.currentTime + 0.02 : 0;
  if (ctx && music.on) { [880, 1175, 1568].forEach((f, i) => music.blip(f, t0 + i * 0.11)); }
  music.duck(true);
  // Beep's own voice (made with FUN LINGO's ElevenLabs voice); plays through the same audio as the music
  if (beepVoice.buf && ctx && music.on) {
    const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = beepVoice.buf; g.gain.value = 1; src.connect(g); g.connect(ctx.destination);
    src.start(t0 + 0.38); sayT = sayDur = Math.max(4.2, beepVoice.buf.duration + 1.4);
    src.onended = () => { music.duck(false); [1568, 1175].forEach((f, i) => music.blip(f, ctx.currentTime + 0.05 + i * 0.1)); };
  } else setTimeout(() => music.duck(false), 2600);
}
function tickSay(dt) {
  if (sayT <= 0) return; sayT -= dt;
  const at = sayPet ? sayPet.root.position : dai.position, h = sayPet ? sayPet.h : 0.8;
  sayBubble.position.set(at.x, h + 0.2, at.z); sayBubble.material.opacity = Math.min(1, sayT * 2.5, (sayDur - sayT) * 5);
  if (sayPet && sayPet.actions.speak) sayPet.actions.speak.setEffectiveTimeScale(1.6);
  if (sayT <= 0) { sayBubble.visible = false; if (sayPet && sayPet.actions.speak) sayPet.actions.speak.setEffectiveTimeScale(1); if (sayPet && sayPet.mode === 'sing') petPlay(sayPet, 'idle', 0.4); }
}

// ---------- the fountain from Little Dino's garden, a bit smaller ----------
const FOUNTAIN = { x: -4.2, z: 4.0, scale: 0.6 };
const fountainFx = { pts: null, maps: [] };
async function loadFountain() {
  try {
    const r = await fetch('fountain_glb.js?v=' + BUILD); if (!r.ok) return; const t = await r.text(); const b64 = t.slice(t.indexOf('"') + 1, t.lastIndexOf('"'));
    const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const gl = await new Promise((res, rej) => loader.parse(u8.buffer, '', res, rej)), mdl = gl.scene;
    mdl.traverse((o) => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = true;
      const mt = o.material; if (/spray/i.test(mt.name || '')) o.visible = false; // the still spray is replaced by moving droplets, as in Little Dino
      if (/water/i.test(mt.name || '')) { mt.transparent = true; mt.depthWrite = false; if (mt.map) { mt.map.wrapS = mt.map.wrapT = THREE.RepeatWrapping; fountainFx.maps.push(mt.map); } } });
    mdl.position.set(2.6, 0, -2.4); // the model sits at Blender (-2.6, -2.4): move it to the centre
    const root = new THREE.Group(); root.add(mdl); root.position.set(FOUNTAIN.x, 0, FOUNTAIN.z); root.scale.setScalar(FOUNTAIN.scale); scene.add(root);
    // moving water: jets from the top, a little spout, and water spilling over each bowl (same as Little Dino's fountain)
    const F = { top: 1.64, jets: 12, reach: 0.22, spills: [{ r: 0.58, from: 0.78, to: 0.24, out: 0.10 }, { r: 0.36, from: 1.11, to: 0.80, out: 0.06 }] };
    const N = 1500, kinds = new Uint8Array(N), seed = new Float32Array(N * 3), pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { const q = Math.random(); kinds[i] = q < 0.45 ? 0 : q < 0.55 ? 1 : (q < 0.8 ? 2 : 3); seed[i * 3] = Math.random(); seed[i * 3 + 1] = Math.random(); seed[i * 3 + 2] = Math.random(); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xeaf6ff, size: 0.022, transparent: true, opacity: 0.75, depthWrite: false })); pts.frustumCulled = false; root.add(pts);
    fountainFx.pts = { F, N, kinds, seed, pos, geo };
    colliders.push({ x: FOUNTAIN.x, z: FOUNTAIN.z, r: 1.2 * FOUNTAIN.scale });
  } catch (e) { console.warn('fountain', e); }
}
tickers.push((time) => {
  for (const mp of fountainFx.maps) { mp.offset.x = time * 0.02; mp.offset.y = time * 0.013; }
  const f = fountainFx.pts; if (!f) return; const { F, N, kinds, seed, pos } = f;
  for (let i = 0; i < N; i++) {
    const a = seed[i * 3], b = seed[i * 3 + 1], c = seed[i * 3 + 2]; let x, y, z;
    if (kinds[i] === 0) { const t = ((time / 1.1 + a) % 1) * 1.15, ang = 2 * Math.PI * (Math.floor(b * F.jets) / F.jets) + (c - 0.5) * 0.12, d = F.reach * t * (0.9 + c * 0.2); x = d * Math.cos(ang); y = d * Math.sin(ang); z = F.top + 0.45 * t - 0.75 * t * t; }
    else if (kinds[i] === 1) { const t = (time / 0.9 + a) % 1, ang = 2 * Math.PI * b, d = 0.03 * c * t; x = d * Math.cos(ang); y = d * Math.sin(ang); z = F.top + 1.6 * t * 0.45 - 0.72 * t * t; }
    else { const S = F.spills[kinds[i] - 2], t = (time / 0.7 + a) % 1, ang = 2 * Math.PI * b, r = S.r + S.out * t + (c - 0.5) * 0.02; x = r * Math.cos(ang); y = r * Math.sin(ang); z = S.from - (S.from - S.to) * t * t; }
    pos[i * 3] = x; pos[i * 3 + 1] = z; pos[i * 3 + 2] = -y; // Blender (x, y, up) -> page (x, up, -y)
  }
  f.geo.attributes.position.needsUpdate = true;
});

// ---------- Japanese flowers: chrysanthemum (kiku), hydrangea (ajisai), camellia (tsubaki), iris (hanashōbu), red spider lily (higanbana) ----------
function buildFlowers() {
  const canvasTex = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  // white-to-grey petal shapes: the instance colour gives the hue, the texture gives shape, shading and veins
  const petalShape = (round) => canvasTex(64, 128, (g, w, h) => { g.clearRect(0, 0, w, h); const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, '#9a9a9a'); gr.addColorStop(0.35, '#ececec'); gr.addColorStop(1, '#ffffff'); g.fillStyle = gr;
    g.beginPath(); g.moveTo(w / 2, h); if (round) { g.bezierCurveTo(-w * 0.15, h * 0.55, w * 0.05, h * 0.02, w / 2, h * 0.02); g.bezierCurveTo(w * 0.95, h * 0.02, w * 1.15, h * 0.55, w / 2, h); }
    else { g.bezierCurveTo(w * 0.05, h * 0.6, w * 0.25, h * 0.06, w / 2, 0); g.bezierCurveTo(w * 0.75, h * 0.06, w * 0.95, h * 0.6, w / 2, h); } g.fill();
    g.globalCompositeOperation = 'source-atop'; g.strokeStyle = 'rgba(0,0,0,.10)'; g.lineWidth = 1; for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(w / 2, h); g.quadraticCurveTo(w / 2 + i * 6, h * 0.5, w / 2 + i * 9, h * 0.08); g.stroke(); } });
  const floretTex = canvasTex(64, 64, (g, w) => { g.clearRect(0, 0, w, w); for (let k = 0; k < 4; k++) { g.save(); g.translate(32, 32); g.rotate(k * Math.PI / 2 + 0.3); const gr = g.createRadialGradient(0, -12, 2, 0, -12, 16); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#d6d6d6'); g.fillStyle = gr; g.beginPath(); g.ellipse(0, -13, 10, 14, 0, 0, Math.PI * 2); g.fill(); g.restore(); } g.fillStyle = '#bdbdbd'; g.beginPath(); g.arc(32, 32, 3, 0, 7); g.fill(); });
  const leafTex = canvasTex(64, 128, (g, w, h) => { g.clearRect(0, 0, w, h); const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#b8b8b8'); gr.addColorStop(0.5, '#ffffff'); gr.addColorStop(1, '#b8b8b8'); g.fillStyle = gr;
    g.beginPath(); g.moveTo(w / 2, h); g.bezierCurveTo(-w * 0.05, h * 0.6, w * 0.2, h * 0.1, w / 2, 0); g.bezierCurveTo(w * 0.8, h * 0.1, w * 1.05, h * 0.6, w / 2, h); g.fill();
    g.globalCompositeOperation = 'source-atop'; g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2; g.beginPath(); g.moveTo(w / 2, h); g.lineTo(w / 2, 4); g.stroke(); g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,.12)';
    for (let i = 1; i < 7; i++) { const y = h - i * 16; g.beginPath(); g.moveTo(w / 2, y); g.lineTo(w * 0.15, y - 12); g.moveTo(w / 2, y); g.lineTo(w * 0.85, y - 12); g.stroke(); } });
  const swordTex = canvasTex(16, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#9f9f9f'); gr.addColorStop(0.5, '#ffffff'); gr.addColorStop(1, '#9f9f9f'); g.fillStyle = gr; g.beginPath(); g.moveTo(0, h); g.lineTo(w / 2, 0); g.lineTo(w, h); g.fill(); });
  // a petal/leaf card: base at the origin, pointing up +y, gently curved so it isn't flat paper
  const card = (w, l, bend) => { const geo = new THREE.PlaneGeometry(w, l, 2, 6); geo.translate(0, l / 2, 0); const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i) / l, x = p.getX(i) / w; p.setZ(i, bend * l * y * y + Math.abs(x) * w * 0.35); } geo.computeVertexNormals(); return geo; };
  const kinds = {
    kiku: { geo: card(1, 1, -0.45), mat: new THREE.MeshStandardMaterial({ map: petalShape(false), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6 }) },
    round: { geo: card(1, 1, -0.3), mat: new THREE.MeshStandardMaterial({ map: petalShape(true), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.45 }) },
    floret: { geo: new THREE.PlaneGeometry(1, 1), mat: new THREE.MeshStandardMaterial({ map: floretTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6 }) },
    leaf: { geo: card(1, 1, 0.12), mat: new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.4 }) },
    sword: { geo: card(1, 1, 0.18), mat: new THREE.MeshStandardMaterial({ map: swordTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6 }) },
    thin: { geo: card(1, 1, 0.6), mat: new THREE.MeshStandardMaterial({ map: petalShape(false), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.5 }) },
    stem: { geo: (() => { const s = new THREE.CylinderGeometry(0.5, 0.6, 1, 5); s.translate(0, 0.5, 0); return s; })(), mat: new THREE.MeshStandardMaterial({ roughness: 0.7 }) },
    ball: { geo: new THREE.SphereGeometry(0.5, 8, 6), mat: new THREE.MeshStandardMaterial({ roughness: 0.5 }) },
  };
  const bins = {}; for (const k in kinds) bins[k] = [];
  const up = new V3(0, 1, 0), q = new THREE.Quaternion(), e = new THREE.Euler();
  const put = (k, pos, rot, sx, sy, sz, col) => bins[k].push([new THREE.Matrix4().compose(pos, q.setFromEuler(e.set(rot[0], rot[1], rot[2], 'YXZ')).clone(), new V3(sx, sy, sz)), new THREE.Color(col)]);
  const stem = (base, top, r, col = 0x4f7a32) => { const d = top.clone().sub(base), L = d.length(); const qq = new THREE.Quaternion().setFromUnitVectors(up, d.normalize()); bins.stem.push([new THREE.Matrix4().compose(base, qq, new V3(r, L, r)), new THREE.Color(col)]); };
  const jit = (c, a = 0.06) => new THREE.Color(c).offsetHSL(rr(-a, a) * 0.3, rr(-a, a), rr(-a, a));
  const leafAt = (p, yaw, tilt, s, col) => put('leaf', p, [tilt, yaw, 0], s * 0.45, s, 1, jit(col));

  function kiku(x, z) { // a clump of chrysanthemums: layered rings of curved petals
    const pal = [0xf2c230, 0xffffff, 0xe8792a, 0xd9465c, 0xf6e27a][(rnd() * 5) | 0];
    for (let f = 0; f < 7; f++) {
      const bx = x + rr(-0.18, 0.18), bz = z + rr(-0.18, 0.18), h = rr(0.2, 0.36), head = new V3(bx + rr(-0.03, 0.03), h, bz + rr(-0.03, 0.03));
      stem(new V3(bx, 0, bz), head, 0.006); for (let l = 0; l < 4; l++) leafAt(new V3(bx, h * rr(0.2, 0.75), bz), rr(0, 6.28), rr(0.7, 1.2), rr(0.05, 0.07), 0x456b2c);
      const s = rr(0.8, 1.15), faceTilt = rr(-0.25, 0.25), faceYaw = rr(0, 6.28);
      for (let ring = 0; ring < 9; ring++) { const n = 7 + ring * 4, L = (0.014 + ring * 0.0038) * s, tilt = 0.12 + ring * 0.15; // inner petals stand up, outer ones open out: a domed pompom
        for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + ring * 0.37; put('kiku', head, [tilt + faceTilt * Math.cos(a - faceYaw), a, 0], L * 0.26, L, L, jit(pal, 0.05).multiplyScalar(0.78 + ring * 0.03)); } }
      put('ball', head.clone().add(new V3(0, 0.004, 0)), [0, 0, 0], 0.012 * s, 0.008 * s, 0.012 * s, new THREE.Color(pal).multiplyScalar(0.8));
    }
  }
  function ajisai(x, z, hue) { // a hydrangea bush: big leaves and round mopheads made of four-petal florets
    const R = 0.3, cols = hue === 'pink' ? [0xe58bb5, 0xc77ad6, 0xf2a6c8] : [0x5b7fd6, 0x8b78d8, 0x7fa6ee];
    for (let i = 0; i < 90; i++) { const a = rr(0, 6.28), el = rr(0.05, 1.2), p = new V3(x + Math.cos(a) * Math.cos(el) * R, 0.06 + Math.sin(el) * R * 0.85, z + Math.sin(a) * Math.cos(el) * R); leafAt(p, a + Math.PI / 2, rr(0.6, 1.4), rr(0.09, 0.13), 0x3f6b2a); }
    for (let hd = 0; hd < 6; hd++) { const a = rr(0, 6.28), el = rr(0.35, 1.3), c = new V3(x + Math.cos(a) * Math.cos(el) * R * 0.95, 0.1 + Math.sin(el) * R * 0.9, z + Math.sin(a) * Math.cos(el) * R * 0.95), hr = rr(0.075, 0.1), col = cols[(rnd() * 3) | 0];
      bins.ball.push([new THREE.Matrix4().compose(c, new THREE.Quaternion(), new V3(hr * 1.85, hr * 1.85, hr * 1.85)), new THREE.Color(col).multiplyScalar(0.55)]);
      for (let i = 0; i < 170; i++) { const u = rr(-0.35, 1), th = rr(0, 6.28), rr2 = Math.sqrt(1 - u * u), n = new V3(rr2 * Math.cos(th), u, rr2 * Math.sin(th)), p = c.clone().addScaledVector(n, hr);
        const qq = new THREE.Quaternion().setFromUnitVectors(new V3(0, 0, 1), n); bins.floret.push([new THREE.Matrix4().compose(p, qq, new V3(0.034, 0.034, 1).multiplyScalar(rr(0.85, 1.15))), jit(col, 0.08)]); } }
    colliders.push({ x, z, r: 0.3 });
  }
  function tsubaki(x, z) { // a camellia shrub: glossy dark leaves and red cup-shaped flowers with gold stamens
    for (let i = 0; i < 140; i++) { const a = rr(0, 6.28), h = rr(0.05, 0.6), rad = 0.26 * Math.sqrt(1 - Math.pow((h - 0.3) / 0.33, 2)) + rr(-0.03, 0.03), p = new V3(x + Math.cos(a) * rad, h, z + Math.sin(a) * rad); leafAt(p, a + Math.PI / 2 + rr(-0.5, 0.5), rr(0.5, 1.4), rr(0.055, 0.075), 0x3a6a2c); }
    for (let f = 0; f < 9; f++) { const a = rr(0, 6.28), h = rr(0.15, 0.55), rad = 0.25 * Math.sqrt(Math.max(0.1, 1 - Math.pow((h - 0.3) / 0.33, 2))) + 0.02, c = new V3(x + Math.cos(a) * rad, h, z + Math.sin(a) * rad);
      const face = new THREE.Quaternion().setFromUnitVectors(up, new V3(Math.cos(a), 0.6, Math.sin(a)).normalize()), col = rnd() < 0.8 ? 0xc8102e : 0xf2a0b0;
      for (let ring = 0; ring < 2; ring++) for (let i = 0; i < 6; i++) { const aa = (i / 6) * Math.PI * 2 + ring * 0.5, local = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.55 + ring * 0.45, aa, 0, 'YXZ'));
        bins.round.push([new THREE.Matrix4().compose(c, face.clone().multiply(local), new V3(0.05 - ring * 0.01, 0.055 - ring * 0.012, 0.05)), jit(col, 0.04)]); }
      const st = c.clone().add(new V3(0, 0.008, 0).applyQuaternion(face)); bins.ball.push([new THREE.Matrix4().compose(st, face, new V3(0.024, 0.02, 0.024)), new THREE.Color(0xf2c44a)]); }
    colliders.push({ x, z, r: 0.3 });
  }
  function ayame(x, z) { // a clump of Japanese iris: sword leaves and purple flowers with yellow flashes
    for (let i = 0; i < 14; i++) put('sword', new V3(x + rr(-0.1, 0.1), 0, z + rr(-0.1, 0.1)), [rr(-0.25, 0.25), rr(0, 6.28), 0], rr(0.02, 0.03), rr(0.3, 0.5), 1, jit(0x4e7d36));
    for (let f = 0; f < 4; f++) { const bx = x + rr(-0.08, 0.08), bz = z + rr(-0.08, 0.08), h = rr(0.4, 0.55), c = new V3(bx, h, bz), col = [0x5b2c9a, 0x6a3fb5, 0xeeeaf6][(rnd() * 3) | 0];
      stem(new V3(bx, 0, bz), c, 0.005); const yaw = rr(0, 6.28);
      for (let i = 0; i < 3; i++) { const a = yaw + i * 2.094; put('round', c, [1.9, a, 0], 0.055, 0.08, 0.06, jit(col, 0.04)); // falls: wide petals that droop
        put('kiku', c.clone().add(new V3(0, 0.004, 0)), [1.75, a, 0], 0.012, 0.045, 0.03, new THREE.Color(0xf0c330)); // the yellow signal on each fall
        put('round', c, [0.3, a + 1.047, 0], 0.035, 0.06, 0.04, jit(col, 0.04)); } } // standards: narrower petals that stand up
  }
  function higanbana(x, z) { // red spider lilies: bare stalks with curled petals and long stamens
    for (let f = 0; f < 6; f++) { const bx = x + rr(-0.15, 0.15), bz = z + rr(-0.15, 0.15), h = rr(0.28, 0.4), c = new V3(bx, h, bz); stem(new V3(bx, 0, bz), c, 0.0045, 0x5d8a3a);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + rr(-0.2, 0.2); put('thin', c, [1.2, a, 0], 0.012, 0.055, 0.06, jit(0xc4121e, 0.03));
        const tip = c.clone().add(new V3(Math.sin(a) * 0.05, 0.06, Math.cos(a) * 0.05)); stem(c, tip, 0.0015, 0xd01a24); bins.ball.push([new THREE.Matrix4().makeTranslation(tip.x, tip.y, tip.z).multiply(new THREE.Matrix4().makeScale(0.005, 0.005, 0.005)), new THREE.Color(0xd8a040)]); } }
  }
  // where they grow: by the fence, under the trees, round the pond and the fountain (all clear of paths, stalls and the cake)
  [[-9.5, -4.7, 'blue'], [-3.3, -4.75, 'pink'], [5.4, -4.4, 'blue'], [-5.5, 5.4, 'pink'], [6.7, 5.9, 'blue']].forEach(([x, z, h]) => ajisai(x, z, h));
  [[-12.9, -2.6], [-13.8, 5.7], [-0.6, 6.4]].forEach(([x, z]) => tsubaki(x, z));
  [[-3.0, 5.1], [-5.6, 2.9], [0.9, 6.3], [-8.6, 6.2], [2.5, -2.1], [-11.6, -0.9]].forEach(([x, z]) => kiku(x, z));
  [[-6.1, -0.65], [-3.9, -0.7], [-7.4, -3.4], [-3.0, -3.7]].forEach(([x, z]) => ayame(x, z));
  [[-11.4, 2.7], [2.6, 4.9], [5.9, 3.0], [-1.9, -3.9], [-8.3, -4.1]].forEach(([x, z]) => higanbana(x, z));
  for (const k in bins) { const list = bins[k]; if (!list.length) continue; const im = new THREE.InstancedMesh(kinds[k].geo, kinds[k].mat, list.length);
    list.forEach(([mx, c], i) => { im.setMatrixAt(i, mx); im.setColorAt(i, c); }); im.castShadow = k !== 'floret'; im.receiveShadow = true; scene.add(im); }
}

// ---------- FUN LINGO pets: they sing around Dai, then wander the garden after the cut ----------
// Perfect semicircle around Dai: one circle (centre just in front of him), slots every 20 degrees on both sides.
// The front stays open for the camera, and the slot where his path comes in from the left is left empty.
const ARC = { x: 0, z: 0.25, R: 1.0 };
const arcSpot = (deg) => [ARC.x + ARC.R * Math.cos(THREE.MathUtils.degToRad(deg)), ARC.z + ARC.R * Math.sin(THREE.MathUtils.degToRad(deg))];
const PET_LIST = [ // name, file, height as a share of Dai's height, angle on the semicircle in degrees (0 = right side, 90 = front, 180 = left side)
  ['Himu', 'yeti', 0.54, -8], ['Gaju', 'elephant', 0.51, 12], ['Sparky', 'dragon', 0.48, 32], ['Beep', 'beep', 0.45, 52], ['Mimi', 'kitten', 0.43, 72],
  /* 188 degrees: his path */ ['Stardust', 'stardust', 0.51, 168], ['Roary', 'roary', 0.50, 148], ['Pandu', 'red_panda', 0.46, 128], ['Bobo', 'monkey', 0.48, 108]].map(([n, f, s, deg]) => [n, f, s, ...arcSpot(deg)]);
const pets = [];
const noteTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  g.font = 'bold 52px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = 'rgba(255,200,120,.9)'; g.shadowBlur = 8; g.fillStyle = '#fff6d8'; g.fillText('♪', 32, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const notes = Array.from({ length: 24 }, () => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: noteTex, transparent: true, depthWrite: false })); s.visible = false; scene.add(s); return { s, life: 0, v: new V3() }; });
let noteHead = 0, noteT = 0;
function petFace(p, x, z) { return Math.atan2(x - p.root.position.x, z - p.root.position.z); }
function petPlay(p, name, fade = 0.35) { const a = p.actions[name]; if (!a || p.cur === name) return; a.reset().setEffectiveWeight(1).fadeIn(fade).play(); if (p.cur && p.actions[p.cur]) p.actions[p.cur].fadeOut(fade); p.cur = name; }
function petSing(p, on) { const s = p.actions.speak; if (!s) return; if (on) s.reset().setLoop(THREE.LoopRepeat).fadeIn(0.3).play(); else s.fadeOut(0.4); }
function petHome(p) {
  p.root.position.set(p.home.x, 0, p.home.z); p.root.rotation.set(0, 0, 0); p.yaw = petFace(p, 0, 0.95); p.root.rotation.y = p.yaw;
  p.mode = 'sing'; p.cur = null; for (const k in p.actions) p.actions[k].stop(); petPlay(p, 'idle', 0); petSing(p, true);
  if (p.actions.blink) p.actions.blink.reset().setLoop(THREE.LoopRepeat).setEffectiveTimeScale(rr(0.22, 0.32)).play();
  p.col.x = p.home.x; p.col.z = p.home.z; p.hop = 0;
}
function randomSpot(p) {
  for (let i = 0; i < 40; i++) {
    const x = rr(-12, 5.5), z = rr(-4.6, 5.4);
    if (Math.hypot(x, z - 0.2) < 1.4) continue; // keep the cake area clear
    if (Math.hypot((x - POND.x) / (POND.rx + 0.45), (z - POND.z) / (POND.rz + 0.45)) < 1) continue;
    if (archBox && x > archBox.x0 - 0.3 && x < archBox.x1 + 0.3 && z > archBox.z0 - 0.3 && z < archBox.z1 + 0.3) continue;
    if (colliders.some((c) => c !== p.col && Math.hypot(x - c.x, z - c.z) < c.r + p.col.r + 0.25)) continue;
    return new V3(x, 0, z);
  }
  return new V3(p.root.position.x + rr(-1, 1), 0, p.root.position.z + rr(-1, 1));
}
let petsLeaveAt = 0;
function shopSpot(p) { // a place in front of a stall's counter, or by the barbecue
  const opts = [...STALLS.map((s) => ({ at: s.front, look: new V3(s.x, 0, s.z) })), { at: new V3(BBQ.x - 0.55, 0, BBQ.z + 0.25), look: new V3(BBQ.x, 0, BBQ.z) }];
  const o = opts[(rnd() * opts.length) | 0]; return { at: new V3(o.at.x + rr(-0.22, 0.22), 0, o.at.z + rr(-0.15, 0.15)), look: o.look };
}
function petsScatter() { petsLeaveAt = 0; pets.forEach((p, i) => { p.mode = 'leave'; p.wait = 0.15 + i * 0.28 + rr(0, 0.2); }); }
function petsCheer() { pets.forEach((p) => (p.hop = 1)); }
function tickPets(dt) {
  if (petsLeaveAt && elapsed >= petsLeaveAt) petsScatter();
  const t = elapsed, singing = pets.some((p) => p.mode === 'sing');
  for (const p of pets) {
    p.mixer.update(dt);
    const r = p.root;
    if (p.mode === 'sing') {
      // sway to the waltz of Happy Birthday and look at Dai
      r.rotation.z = Math.sin(t * 3.4 + p.ph) * 0.07; { const w = petFace(p, dai.position.x * 0.5, 0.95); p.yaw += Math.atan2(Math.sin(w - p.yaw), Math.cos(w - p.yaw)) * damp(3, dt); } r.rotation.y = p.yaw; // half towards Dai, half towards us
      if (p.hop > 0) { p.hop = Math.max(0, p.hop - dt * 1.6); r.position.y = Math.sin((1 - p.hop) * Math.PI * 2) ** 2 * 0.06 * p.h; } else r.position.y = 0;
      if (!p.waving && rnd() < dt * 0.06) { p.waving = true; petPlay(p, 'wave', 0.3); setTimeout(() => { if (p.mode === 'sing') petPlay(p, 'idle', 0.4); p.waving = false; }, 2600); }
    } else {
      r.rotation.z *= Math.exp(-6 * dt); r.position.y = 0;
      if (p.mode === 'leave') { p.wait -= dt; if (p.wait <= 0) { petSing(p, false); p.shop = rnd() < 0.6 ? shopSpot(p) : null; p.target = p.shop ? p.shop.at : randomSpot(p); p.mode = 'walk'; p.stuck = 0; p.last = r.position.clone(); petPlay(p, 'walk', 0.3); } }
      else if (p.mode === 'walk') {
        const d = new V3(p.target.x - r.position.x, 0, p.target.z - r.position.z), L = d.length();
        if (L < (p.shop ? 0.2 : 0.12)) { p.mode = p.shop ? 'buy' : 'rest'; p.wait = p.shop ? rr(6, 10) : rr(7, 16); petPlay(p, p.shop ? 'wave' : 'idle', 0.4); }
        else {
          const want = Math.atan2(d.x, d.z); let dA = Math.atan2(Math.sin(want - p.yaw), Math.cos(want - p.yaw)); p.yaw += dA * damp(6, dt); r.rotation.y = p.yaw;
          const sp = p.speed * Math.max(0.2, Math.cos(dA));
          r.position.x += Math.sin(p.yaw) * sp * dt; r.position.z += Math.cos(p.yaw) * sp * dt;
          resolveWalk(r.position, p.col.r, p.col);
          p.stuck += dt; if (p.stuck > 1.5) { if (r.position.distanceTo(p.last) < 0.08) p.target = randomSpot(p); p.stuck = 0; p.last.copy(r.position); }
        }
      } else if (p.mode === 'buy') { // at a counter: face the stall, wave to the shopkeeper, chatter
        const w = Math.atan2(p.shop.look.x - r.position.x, p.shop.look.z - r.position.z); p.yaw += Math.atan2(Math.sin(w - p.yaw), Math.cos(w - p.yaw)) * damp(5, dt); r.rotation.y = p.yaw;
        if (!p.talk) { p.talk = true; petSing(p, true); setTimeout(() => { if (p.mode === 'buy') petPlay(p, 'idle', 0.4); }, 2600); }
        p.wait -= dt; if (p.wait <= 0) { p.talk = false; petSing(p, false); p.mode = 'rest'; p.wait = rr(2, 5); p.shop = null; }
      } else if (p.mode === 'rest') { p.wait -= dt; if (p.wait <= 0) { p.shop = rnd() < 0.55 ? shopSpot(p) : null; p.target = p.shop ? p.shop.at : randomSpot(p); p.mode = 'walk'; p.stuck = 0; p.last = r.position.clone(); petPlay(p, 'walk', 0.35); } }
    }
    p.col.x = r.position.x; p.col.z = r.position.z;
  }
  // floating music notes while they sing
  if (singing && pets.length) { noteT -= dt; if (noteT <= 0) { noteT = rr(0.18, 0.4); const p = pets[(rnd() * pets.length) | 0];
    if (p.mode === 'sing') { const n = notes[noteHead++ % notes.length]; n.life = 1; n.s.visible = true; n.s.position.set(p.root.position.x + rr(-0.05, 0.05), p.h * 1.05, p.root.position.z); n.v.set(rr(-0.08, 0.08), rr(0.22, 0.32), rr(-0.05, 0.05)); n.sz = rr(0.06, 0.09); } } }
  for (const n of notes) { if (n.life <= 0) continue; n.life -= dt / 1.6; n.s.position.addScaledVector(n.v, dt); n.s.position.x += Math.sin(t * 4 + n.sz * 99) * 0.002;
    n.s.scale.setScalar(n.sz * (0.6 + 0.4 * Math.min(1, (1 - n.life) * 5))); n.s.material.opacity = Math.min(1, n.life * 2.5); if (n.life <= 0) n.s.visible = false; }
}
async function loadPets(daiH) {
  try {
    const r = await fetch('pets_glb.js?v=' + BUILD); if (!r.ok) return;
    const txt = await r.text(), data = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
    for (const [name, file, share, hx, hz] of PET_LIST) {
      const b64 = data[file]; if (!b64) continue;
      const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const g = await new Promise((res, rej) => loader.parse(u8.buffer, '', res, rej));
      const m = g.scene; m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
      const bb = new THREE.Box3().setFromObject(m), h = daiH * share, s = h / Math.max(0.01, bb.max.y - bb.min.y);
      m.scale.setScalar(s); m.position.y = -bb.min.y * s;
      const root = new THREE.Group(); root.add(m); scene.add(root);
      const mixer = new THREE.AnimationMixer(m), actions = {};
      for (const c of g.animations) actions[c.name] = mixer.clipAction(c);
      const col = { x: hx, z: hz, r: 0.13 * share / 0.75 }; colliders.push(col);
      const p = { name, root, mixer, actions, h, col, home: new V3(hx, 0, hz), yaw: 0, ph: rr(0, 6.28), speed: 0.42 * share / 0.75, cur: null, mode: 'sing', hop: 0 };
      petHome(p); pets.push(p);
      await new Promise((res) => setTimeout(res, 0));
    }
  } catch (e) { console.warn('pets', e); }
}
tickers.push(() => {});

// ---------- show state machine ----------
let phase = 'intro', pt = 0;
const camPos = new V3(), camLook = new V3(-1, 0.8, 0), camGoalPos = new V3(), camGoalLook = new V3();
function setMorph(name, v) { for (const m of morphMeshes) { const i = m.morphTargetDictionary[name]; if (i !== undefined) m.morphTargetInfluences[i] = v; } }
function setMouth(v) { setMorph('mouth_O', v); }
let nextBlink = 2.5, blinkT0 = -10;
function tickFace(t) {
  if (t > nextBlink) { blinkT0 = t; nextBlink = t + (Math.random() < 0.15 ? 0.38 : 2.4 + Math.random() * 2.8); }
  const b = t - blinkT0;
  const v = b < 0.07 ? b / 0.07 : b < 0.1 ? 1 : b < 0.21 ? 1 - (b - 0.1) / 0.11 : 0;
  // step through the in-between lid shapes so the lid follows the eyeball's curve
  const K = ['blink25', 'blink50', 'blink75', 'blink'], s4 = v * 4;
  K.forEach((n, i) => setMorph(n, Math.max(0, 1 - Math.abs(s4 - (i + 1)))));
  // chest breathing synced to the idle clip's breaths (3 s each), lighter while moving
  const idle = actions.stand_idle, iw = idle && idle.isRunning() ? idle.getEffectiveWeight() : 0;
  const ib = idle ? 0.5 - 0.5 * Math.cos((idle.time / 3.0) * Math.PI * 2) : 0;
  const gb = 0.5 - 0.5 * Math.cos((t / 3.0) * Math.PI * 2);
  setMorph('breathe', 2.2 * ib * iw + 0.8 * gb * (1 - iw));
}
function play(name, fade = XF) {
  const next = actions[name]; if (!next) return;
  for (const k in actions) { const a = actions[k]; if (a !== next && a.enabled && (a.isRunning() || a.paused || a.getEffectiveWeight() > 0)) a.fadeOut(fade); }
  next.reset(); next.setEffectiveTimeScale(1); next.setEffectiveWeight(1); next.fadeIn(fade); next.play();
}
function resetShow() {
  for (const k in actions) actions[k].stop();
  dai.position.set(x0, 0, 0); dai.rotation.set(0, Math.PI / 2, 0);
  actions.walk.reset().play(); setMouth(0);
  flames.forEach((f) => { f.out = false; f.life = 1; f.g.visible = true; f.g.scale.setScalar(1); f.g.quaternion.identity(); });
  candleLight.intensity = CL; knife.visible = false; cuts.forEach((c) => { c.visible = false; c.scale.set(1, 1, 0.01); }); setSliced(false); clearConfetti(); pets.forEach(petHome); petsLeaveAt = 0; sayT = 0; sayBubble.visible = false; try { window.speechSynthesis && speechSynthesis.cancel(); } catch (e) {}
  [breath, smoke, spark].forEach((a) => a.forEach((p) => { p.life = 0; p.s.visible = false; }));
}
function setPhase(p) { phase = p; pt = 0; flags.clear();
  if (p === 'walk') { resetShow(); }
  if (p === 'run') play('run', XF);
  if (p === 'flip') play('flip', 0.3);
  if (p === 'approach') play('walk', 0.4);
  if (p === 'turn') play('stand_idle', 0.45);
  if (p === 'wait') $('blowWrap').classList.remove('off');
  if (p === 'blow') { $('blowWrap').classList.add('off'); play('blow', 0.3); }
  if (p === 'cut') play('cut_cake', 0.35);
}
const flags = new Set();
const once = (k) => (flags.has(k) ? false : (flags.add(k), true));

function framing(center, w, h) { // distance so a w x h box around center fits
  const vf = THREE.MathUtils.degToRad(camera.fov) / 2, hf = Math.atan(Math.tan(vf) * camera.aspect);
  return Math.max(h / 2 / Math.tan(vf), w / 2 / Math.tan(hf));
}
function mouthWorld() { return headBone.localToWorld(mouthLocal.clone()); }

function emitBreath(dt) {
  const n = Math.round(dt * 80 + Math.random());
  const mw = mouthWorld();
  for (let i = 0; i < n; i++) {
    const p = take(breath); if (!p) return;
    const f = flames[(Math.random() * 5) | 0];
    p.a = mw.clone().add(new V3(rr(-0.004, 0.004), rr(-0.004, 0.003), 0.006));
    p.b = f.pos.clone().add(new V3(rr(-0.006, 0.006), 0.02, rr(-0.006, 0.006)));
    p.c = p.a.clone().lerp(p.b, 0.45).add(new V3(rr(-0.01, 0.01), 0.025, 0.04));
    p.life = p.max = rr(0.4, 0.55); p.s.visible = true;
    if (Math.random() < 0.12) { const q = take(spark); if (q) { q.a = p.a.clone().lerp(p.b, rr(0.2, 0.8)); q.d = new V3(rr(-0.02, 0.02), rr(-0.03, 0.01), rr(-0.01, 0.03)); q.life = q.max = rr(0.3, 0.5); q.s.visible = true; } }
  }
}
function tickPool(arr, dt, fn) { for (const p of arr) { if (p.life <= 0) continue; p.life -= dt; if (p.life <= 0) { p.s.visible = false; continue; } fn(p, 1 - p.life / p.max); } }
function puffSmoke(f) {
  for (let i = 0; i < 6; i++) { const p = take(smoke); if (!p) return; p.a = f.pos.clone().add(new V3(0, 0.02, 0)); p.d = f.away.clone().multiplyScalar(0.05).add(new V3(rr(-0.02, 0.02), rr(0.18, 0.3), rr(-0.02, 0.02))); p.life = p.max = rr(1.2, 1.9); p.s.visible = true; }
}
function sparkle(at, n = 14, spread = 0.05) {
  for (let i = 0; i < n; i++) { const p = take(spark); if (!p) return; p.a = at.clone(); p.d = new V3(rr(-1, 1), rr(-0.4, 1.2), rr(-1, 1)).multiplyScalar(spread); p.life = p.max = rr(0.4, 0.8); p.s.visible = true; }
}

function update(dt, t) {
  pt += dt;
  tickFace(t);
  const portrait = camera.aspect < 0.85;
  const dp = dai.position;
  if (phase === 'intro') {
    const a = Math.sin(t * 0.12);
    camGoalLook.set(-2.2 + a * 1.2, 0.9, -1.2); camGoalPos.set(-2.6 + a * 2.6, 1.7, 5.2);
  } else if (phase === 'walk' || phase === 'run') {
    dp.x += speedAt(phase === 'walk' ? pt : WALK_T + pt) * dt;
    if (phase === 'walk' && pt >= WALK_T) { setPhase('run'); pt = 0; }
    else if (phase === 'run' && pt >= RUN_T) setPhase('flip');
    const d = framing(dp, portrait ? 2.6 : 3.4, 2.0);
    camGoalLook.set(dp.x + 0.6, 0.55, 0); camGoalPos.set(dp.x + d * 0.62, 1.05, d * 0.78);
  } else if (phase === 'flip') {
    if (once('fx0')) dai.userData.fx0 = dp.x;
    dp.x = THREE.MathUtils.lerp(dai.userData.fx0, FLIP_END, smooth(1.15, 2.8, pt));
    const d = framing(new V3(0, 0.9, 0), portrait ? 2.4 : 3.2, 2.2);
    camGoalLook.set(dp.x * 0.5, 0.7, 0); camGoalPos.set(dp.x * 0.5 + d * 0.35, 1.0, d * 0.95);
    if (pt > 4.3) setPhase('approach');
  } else if (phase === 'approach') {
    dp.x = Math.min(0, dp.x + walkSpeed * smooth(0, 0.35, pt) * dt);
    if (dp.x >= -0.001) { dp.x = 0; setPhase('turn'); }
    const d = framing(new V3(0, 0.9, 0), portrait ? 2.4 : 3.2, 2.2);
    camGoalLook.set(dp.x * 0.5, 0.75, 0); camGoalPos.set(dp.x * 0.5 + d * 0.3, 1.0, d * 0.95);
  } else if (phase === 'turn' || phase === 'wait') {
    if (phase === 'turn') { dai.rotation.y = THREE.MathUtils.lerp(Math.PI / 2, 0, smooth(0, 0.7, pt)); if (pt > 1.2) setPhase('wait'); }
    const d = framing(new V3(0, 1.0, 0), portrait ? 1.95 : 2.6, 2.35);
    camGoalLook.set(0, 0.98, -0.1); camGoalPos.set(Math.sin(t * 0.25) * 0.12, 1.05, d);
  } else if (phase === 'blow') {
    const m = smooth(0.55, 0.75, pt) * (1 - smooth(1.55, 1.85, pt)); setMouth(m);
    if (pt > 0.7 && pt < 1.55) emitBreath(dt);
    const mw = mouthWorld();
    flames.forEach((f, i) => {
      if (f.out) return;
      f.away.set(f.pos.x - mw.x, 0, f.pos.z - mw.z); if (f.away.lengthSq() < 1e-6) f.away.set(0, 0, 1); f.away.normalize();
      if (pt > 1.05 + i * 0.09) { f.out = true; puffSmoke(f); }
    });
    candleLight.intensity = CL * (1 - smooth(1.0, 1.5, pt));
    if (pt > 1.5 && once('boom')) { petsCheer(); fwVolley(4, 1.3); burst(new V3(0, 0.55, 0.3), 160, 1); burst(new V3(-0.9, 1.2, -0.3), 90, 0.8); burst(new V3(0.9, 1.3, -0.3), 90, 0.8); }
    const d = framing(new V3(0, 0.55, 0.1), portrait ? 0.9 : 1.1, 1.0);
    camGoalLook.set(0, 0.52, 0.12); camGoalPos.set(0, 0.72, 0.12 + d);
    if (pt > 2.45) setPhase('cut');
  } else if (phase === 'cut') {
    if (pt > 0.36 && once('knife')) { knife.visible = true; knife.updateMatrixWorld(true); sparkle(knife.userData.tip.getWorldPosition(new V3()), 16, 0.06); }
    // the slice runs from frame 10 to 21 of the clip: the cut line grows from where the blade enters to where it is now
    // his sawing makes the two cuts of the slice: each mark grows from the centre to the rim along a slice edge
    [[0.4, 0.66, SL.a1], [0.66, 0.92, SL.a2]].forEach(([t0, t1, a], i) => {
      if (pt < t0) return;
      const c = cuts[i];
      if (once('cut' + i)) { c.visible = true; c.position.set(CAKE_C.x, CAKE_C.y + 0.002, CAKE_C.z); const d = sliceDir(a); c.rotation.set(0, Math.atan2(d.x, d.z), 0); sparkle(knife.userData.tip.getWorldPosition(new V3()), 8, 0.03); }
      c.scale.set(1, 1, Math.max(0.01, Math.min(1, (pt - t0) / (t1 - t0))));
    });
    // the slice slides out onto the plate
    if (pt > 2.35) {
      if (once('slice')) { setSliced(true); cuts.forEach((c) => (c.visible = false)); beepSays(); }
      if (pt > 2.9 && once('scatter')) { petsCheer(); petsLeaveAt = elapsed + 7; } // they stay in their places for 7 s after the cut
      if (pt > 6.6 && once('autowalk')) startExplore(); // after Beep's cheer, hand control over
      const k = smooth(2.35, 3.15, pt), d = sliceDir((SL.a1 + SL.a2) / 2);
      sliceGroup.position.set(CAKE_C.x + d.x * SL.out * k, Math.sin(Math.PI * k) * 0.006, CAKE_C.z + d.z * SL.out * k);
    }
    if (pt > 2.25 && once('knifeoff')) { sparkle(knife.userData.tip.getWorldPosition(new V3()), 12, 0.05); knife.visible = false; }
    if (pt > 2.45 && once('yay')) { fwVolley(5, 1.4); burst(new V3(-0.6, 1.1, -0.2), 110, 0.85); burst(new V3(0.6, 1.1, -0.2), 110, 0.85); }
    if (pt > 3.2 && once('msg')) { $('env').classList.remove('off'); $('again').classList.remove('off'); $('explore').classList.remove('off'); }
    if (pt > 3.6 && once('idle')) play('stand_idle', 0.8);
    const d = framing(new V3(0, 0.95, 0), portrait ? 2.1 : 2.6, 2.45);
    const near = 1 - smooth(2.2, 3.2, pt);
    const dn = framing(new V3(0, 0.5, 0.1), portrait ? 1.0 : 1.3, 1.1);
    camGoalLook.set(0, THREE.MathUtils.lerp(0.98, 0.52, near), THREE.MathUtils.lerp(-0.05, 0.12, near));
    camGoalPos.set(0, THREE.MathUtils.lerp(1.0, 0.75, near), THREE.MathUtils.lerp(d - 0.25, 0.12 + dn, near));
  }
  // flames
  flames.forEach((f, i) => {
    if (f.out) { f.life = Math.max(0, f.life - dt * 7); f.g.scale.setScalar(f.life); if (f.life <= 0) f.g.visible = false; return; }
    const blowing = phase === 'blow' ? smooth(0.72, 0.95, pt) : 0;
    const fl = 1 + Math.sin(t * 17 + f.ph) * (0.08 + blowing * 0.2) + Math.sin(t * 31 + f.ph * 2) * 0.05;
    f.g.scale.set(1 - blowing * 0.25, fl * (1 - blowing * 0.35), 1 - blowing * 0.25);
    const bend = 0.07 * Math.sin(t * 2.6 + f.ph) + blowing * (0.95 + 0.25 * Math.sin(t * 23 + f.ph));
    const axis = new V3(0, 1, 0).cross(blowing > 0 ? f.away : new V3(1, 0, 0)).normalize();
    f.g.quaternion.setFromAxisAngle(axis, bend);
    f.halo.material.opacity = 0.6 + 0.12 * Math.sin(t * 13 + f.ph);
  });
  if (phase !== 'blow' && !flames[0].out) candleLight.intensity = CL * (1 + Math.sin(t * 15) * 0.08 + Math.sin(t * 23) * 0.05);
  // particles
  tickPool(breath, dt, (p, k) => {
    const u = 1 - k, s = p.s; s.position.set(u * u * p.a.x + 2 * u * k * p.c.x + k * k * p.b.x, u * u * p.a.y + 2 * u * k * p.c.y + k * k * p.b.y, u * u * p.a.z + 2 * u * k * p.c.z + k * k * p.b.z);
    const sz = 0.012 + k * 0.03; s.scale.set(sz, sz, 1); s.material.opacity = Math.sin(Math.PI * k) * 0.8;
  });
  tickPool(smoke, dt, (p, k) => { p.s.position.copy(p.a).addScaledVector(p.d, k); const sz = 0.02 + k * 0.08; p.s.scale.set(sz, sz, 1); p.s.material.opacity = 0.45 * (1 - k) * Math.min(1, k * 6); });
  tickPool(spark, dt, (p, k) => { p.s.position.copy(p.a).addScaledVector(p.d, k); const sz = 0.03 * (1 - k) + 0.008; p.s.scale.set(sz, sz, 1); p.s.material.opacity = 1 - k; });
  // koi
  koi.forEach((k) => {
    const a = t * k.sp + k.ph; k.f.position.set(k.c.x + Math.cos(a) * k.rx, -0.06, k.c.z + Math.sin(a) * k.rz);
    const dx = -Math.sin(a) * k.rx * Math.sign(k.sp), dz = Math.cos(a) * k.rz * Math.sign(k.sp);
    k.f.rotation.y = Math.atan2(-dz, dx); k.tail.rotation.y = Math.sin(t * 8 + k.ph) * 0.4;
  });
  if (phase === 'explore') { tickExplore(dt); focus.lerp(new V3(dp.x, 0, dp.z), damp(0.8, dt)); }
  else focus.lerp(new V3(dp.x * 0.7, 0, 0), damp(0.8, dt));
  // camera
  if (phase !== 'explore') { camPos.lerp(camGoalPos, damp(phase === 'intro' ? 1.2 : 2.4, dt)); camLook.lerp(camGoalLook, damp(3, dt)); }
  camera.position.copy(camPos); camera.lookAt(camLook);
}

// ---------- loop ----------
const clock = new THREE.Clock();
let elapsed = 0, perfT = 0, perfN = 0, perfDone = false;
function frame(dt, draw = true) {
  elapsed += dt;
  if (mixer) mixer.update(dt);
  if (dai) update(dt, elapsed);
  tickPetals(dt, elapsed); tickConfetti(dt, elapsed); tickFireworks(dt); if (dai) tickSay(dt); if (dai) { daiCol.x = dai.position.x; daiCol.z = dai.position.z; } tickPets(dt); tickSellers(dt);
  for (const f of tickers) f(elapsed);
  if (draw) renderer.render(scene, camera);
  if (!perfDone && phase !== 'intro') { perfT += dt; perfN++; if (perfN > 90) { perfDone = true; if (perfT / perfN > 0.03 && pixelRatio > 1) { pixelRatio = 1; renderer.setPixelRatio(1); fwScale(); } } }
}
camPos.copy(camera.position);
let frameErr = 0;
if (!DEBUG || !/still/.test(location.hash)) renderer.setAnimationLoop(() => { try { frame(Math.min(clock.getDelta(), 0.05)); } catch (e) { if (frameErr++ < 3) console.error('frame error', e); } });

addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); fwScale(); });

// ---------- UI ----------
$('go').addEventListener('click', () => {
  try { music.start(); } catch (e) {}
  decodeBeep();
  $('start').classList.add('off'); $('snd').classList.remove('off');
  setPhase('walk');
});
function blowNow() { if (phase === 'wait') setPhase('blow'); }
$('blow').addEventListener('click', (e) => { e.stopPropagation(); blowNow(); });
renderer.domElement.addEventListener('pointerup', blowNow);
function hideNote() { stopExplore(); $('env').classList.add('off'); $('env').classList.remove('open'); $('letter').classList.add('off'); $('again').classList.add('off'); $('explore').classList.add('off'); }
$('explore').addEventListener('click', (e) => { e.stopPropagation(); if (phase === 'explore') stopExplore(); else startExplore(); });
// look around: drag on the scene
const cv = renderer.domElement;
cv.addEventListener('pointerdown', (e) => { if (phase !== 'explore') return; ex.drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', (e) => {
  if (!ex.drag || e.pointerId !== ex.drag.id) return;
  const k = 3.2 / Math.max(innerWidth, innerHeight);
  ex.yaw -= (e.clientX - ex.drag.x) * k; ex.pitch = Math.max(0.05, Math.min(1.1, ex.pitch + (e.clientY - ex.drag.y) * k));
  ex.drag.x = e.clientX; ex.drag.y = e.clientY; ex.lastDrag = elapsed;
});
const endDrag = (e) => { if (ex.drag && e.pointerId === ex.drag.id) ex.drag = null; };
cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', endDrag);
// walk: on-screen joystick + keyboard
{
  const base = $('joy'), knob = base.querySelector('i'); let id = null;
  const move = (e) => {
    const r = base.getBoundingClientRect(), R = r.width / 2;
    let x = e.clientX - (r.left + R), y = e.clientY - (r.top + R); const d = Math.hypot(x, y); if (d > R * 0.6) { x *= R * 0.6 / d; y *= R * 0.6 / d; }
    knob.style.transform = `translate(${x}px,${y}px)`; ex.joy.x = x / (R * 0.6); ex.joy.y = -y / (R * 0.6);
  };
  base.addEventListener('pointerdown', (e) => { e.stopPropagation(); id = e.pointerId; base.setPointerCapture(id); move(e); });
  base.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
  const up = (e) => { if (e.pointerId !== id) return; id = null; knob.style.transform = ''; ex.joy.x = ex.joy.y = 0; };
  base.addEventListener('pointerup', up); base.addEventListener('pointercancel', up);
}
addEventListener('keydown', (e) => { if (phase !== 'explore') return; const k = e.key.toLowerCase(); if (['w', 'a', 's', 'd', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { ex.keys.add(k); e.preventDefault(); } });
addEventListener('keyup', (e) => ex.keys.delete(e.key.toLowerCase()));
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (phase === 'explore') e.preventDefault(); }, { passive: false });
addEventListener('blur', () => ex.keys.clear());
$('again').addEventListener('click', (e) => { e.stopPropagation(); hideNote(); setPhase('walk'); });
$('env').addEventListener('click', (e) => { e.stopPropagation(); const open = !$('env').classList.contains('open'); $('env').classList.toggle('open', open); $('letter').classList.toggle('off', !open); });
$('closeLetter').addEventListener('click', (e) => { e.stopPropagation(); $('env').classList.remove('open'); $('letter').classList.add('off'); });
$('snd').addEventListener('click', () => { music.toggle(); $('snd').textContent = music.on ? 'ON' : 'OFF'; $('snd').setAttribute('aria-label', music.on ? 'Mute music' : 'Play music'); });

init().catch((e) => { console.error(e); $('errtxt').textContent = 'The garden could not load. Please refresh the page.'; $('err').style.display = 'grid'; });
