import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const $ = (id) => document.getElementById(id);
const V3 = THREE.Vector3;
const DEBUG = /debug/.test(location.hash);
const BUILD = '20261210-1900';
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
 [5.6, 0.6, 3.3, [-0.2, 0, 0]], [-8.2, 8.2, 3.4, [0.1, 0, -0.2]], [4.2, 8.4, 3.1, [-0.1, 0, -0.2]], [-13.5, -4.5, 4.2, [0.2, 0, 0.1]]]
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
  const hillM = new THREE.MeshStandardMaterial({ color: 0x4a4668, roughness: 1 });
  [[-30, -45, 16], [5, -55, 22], [32, -40, 14]].forEach(([x, z, r]) => { const h = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 12, 0, 6.3, 0, Math.PI / 2), hillM); h.position.set(x, -2, z); h.scale.y = 0.45; scene.add(h); });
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
const EXPECT = { dai: 2280739, arch: 1974227 };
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
  colliders.push({ x: 0, z: 0.24, r: 0.12 });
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
  for (const n of ['flip', 'blow', 'cut_cake']) { if (actions[n]) { actions[n].setLoop(THREE.LoopOnce, 1); actions[n].clampWhenFinished = true; } }
  walkSpeed = measureSpeed(actions.walk.getClip(), 0.55);
  runSpeed = measureSpeed(actions.run.getClip(), 1.4);
  computeKnifeMount();
  x0 = FLIP_END - FLIP_MOVE - travelUntil(WALK_T + RUN_T + 0.5);
  const gateIn = x0 - 0.75, gateOut = -1.25;
  buildPath(gateIn - 0.35, gateOut - 0.3); buildShrineWalk(gateIn, gateOut);
  resetShow();
  $('loadtxt').textContent = 'Ready';
  $('go').disabled = false;
  if (DEBUG) window.__dbg = { x0, ex, getArch: () => archBox, startExplore, setMorph, setPhase, phase: () => phase, scene, camera, renderer, frame, actions, walkSpeed, runSpeed };
}

// ---------- walk-around: steer Dai in third person ----------
let archBox = null;
const POND = { x: -5.0, z: -2.3, rx: 1.45 * 1.5, rz: 1.5 };
const ME = 0.15; // Dai's body radius for bumping into things
const ex = { yaw: 0, pitch: 0.32, dist: 2.3, keys: new Set(), joy: { x: 0, y: 0 }, drag: null, mode: 'idle', face: 0, lastDrag: -10 };
function resolveWalk(p) {
  p.x = Math.min(7, Math.max(-14, p.x)); p.z = Math.min(6.5, Math.max(-5.2, p.z));
  for (let k = 0; k < 2; k++) {
    for (const c of colliders) { const dx = p.x - c.x, dz = p.z - c.z, r = c.r + ME, d = Math.hypot(dx, dz); if (d < r && d > 1e-5) { p.x = c.x + dx / d * r; p.z = c.z + dz / d * r; } }
    const onBridge = Math.abs(p.x - BRIDGE.x) < BRIDGE.L / 2 && Math.abs(p.z - BRIDGE.z) < BRIDGE.half + 0.12;
    if (onBridge) { p.z = Math.min(BRIDGE.z + BRIDGE.half, Math.max(BRIDGE.z - BRIDGE.half, p.z)); continue; } // the rails keep him on the deck
    { const nx = (p.x - POND.x) / (POND.rx + ME), nz = (p.z - POND.z) / (POND.rz + ME), d = Math.hypot(nx, nz); if (d < 1 && d > 1e-5) { p.x = POND.x + nx / d * (POND.rx + ME); p.z = POND.z + nz / d * (POND.rz + ME); } }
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
  $('joy').classList.remove('off'); $('explore').classList.add('on'); $('exhint').classList.remove('off');
  $('exhint').textContent = matchMedia('(pointer: fine)').matches ? 'W A S D to walk · Shift runs · drag to look' : 'Joystick walks · push far to run';
  setTimeout(() => $('exhint').classList.add('off'), 4000);
}
function stopExplore() {
  $('joy').classList.add('off'); $('explore').classList.remove('on'); $('exhint').classList.add('off');
  ex.keys.clear(); ex.joy.x = ex.joy.y = 0;
  if (phase === 'explore') {
    // back to his spot by the cake, facing the camera
    dai.position.set(0, 0, 0); dai.rotation.set(0, 0, 0); ex.mode = 'idle'; play('stand_idle', 0.4);
    phase = 'cut'; pt = 10;
  }
}
function tickExplore(dt) {
  let f = ex.joy.y, s = ex.joy.x;
  if (ex.keys.has('w') || ex.keys.has('arrowup')) f += 1;
  if (ex.keys.has('s') || ex.keys.has('arrowdown')) f -= 1;
  if (ex.keys.has('d') || ex.keys.has('arrowright')) s += 1;
  if (ex.keys.has('a') || ex.keys.has('arrowleft')) s -= 1;
  const mag = Math.min(1, Math.hypot(f, s));
  const run = (Math.hypot(ex.joy.x, ex.joy.y) > 0.88) || (ex.keys.has('shift') && mag > 0.1);
  const mode = mag < 0.15 ? 'idle' : run ? 'run' : 'walk';
  exAnim(mode);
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
  camPos.lerp(camGoalPos, damp(6, dt)); camLook.lerp(camGoalLook, damp(8, dt));
}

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
  candleLight.intensity = CL; knife.visible = false; cuts.forEach((c) => { c.visible = false; c.scale.set(1, 1, 0.01); }); setSliced(false); clearConfetti();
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
    if (pt > 1.5 && once('boom')) { fwVolley(4, 1.3); burst(new V3(0, 0.55, 0.3), 160, 1); burst(new V3(-0.9, 1.2, -0.3), 90, 0.8); burst(new V3(0.9, 1.3, -0.3), 90, 0.8); }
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
      if (once('slice')) { setSliced(true); cuts.forEach((c) => (c.visible = false)); }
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
  tickPetals(dt, elapsed); tickConfetti(dt, elapsed); tickFireworks(dt);
  for (const f of tickers) f(elapsed);
  if (draw) renderer.render(scene, camera);
  if (!perfDone && phase !== 'intro') { perfT += dt; perfN++; if (perfN > 90) { perfDone = true; if (perfT / perfN > 0.03 && pixelRatio > 1) { pixelRatio = 1; renderer.setPixelRatio(1); fwScale(); } } }
}
camPos.copy(camera.position);
if (!DEBUG || !/still/.test(location.hash)) renderer.setAnimationLoop(() => frame(Math.min(clock.getDelta(), 0.05)));

addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); fwScale(); });

// ---------- UI ----------
$('go').addEventListener('click', () => {
  try { music.start(); } catch (e) {}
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
