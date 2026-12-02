/* 제트 엔진 부품 — 축 = x (공기는 −x → +x 로 흐른다), 앞(카메라 쪽) = −z. 잘라 보기에서는 z < 0 반쪽을 숨긴다 */
import { Color3, DynamicTexture, Matrix, Mesh, MeshBuilder, StandardMaterial, TransformNode, Vector3, VertexData, type Material, type Scene } from "@babylonjs/core";
import { addShell, info } from "../core/geom";
import type { Ctx } from "../core/types";
import { TAU, clamp, lerp } from "../core/util";

/** 프로필 [x, r] 을 x 축 둘레로 θ0 ~ θ1 만큼 돌린 면 (θ = 0 이 +y, π/2 가 +z) */
export function revolveMesh(scene: Scene, name: string, prof: [number, number][], th0: number, th1: number, seg = 40, mat?: Material) {
  const pos: number[] = [], ind: number[] = [], uv: number[] = [];
  const n = prof.length;
  for (let k = 0; k <= seg; k++) {
    const t = th0 + ((th1 - th0) * k) / seg, c = Math.cos(t), s = Math.sin(t);
    for (let i = 0; i < n; i++) { const [x, r] = prof[i]; pos.push(x, r * c, r * s); uv.push(k / seg, i / (n - 1)); }
  }
  for (let k = 0; k < seg; k++) for (let i = 0; i < n - 1; i++) {
    const a = k * n + i, b = a + n;
    ind.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const m = new Mesh(name, scene), vd = new VertexData(), nr: number[] = [];
  VertexData.ComputeNormals(pos, ind, nr);
  vd.positions = pos; vd.indices = ind; vd.normals = nr; vd.uvs = uv; vd.applyToMesh(m);
  if (mat) m.material = mat;
  return m;
}

/** 잘라 보기 껍데기: 뒤쪽 반(z>0)은 늘, 앞쪽 반은 '잘라 보기'에서 숨김 */
export function casing(ctx: Ctx, name: string, prof: [number, number][], mat: Material, title?: string, text?: string, seg = 48) {
  const back = revolveMesh(ctx.scene, name, prof, 0, Math.PI, seg);
  const front = revolveMesh(ctx.scene, name + "Cut", prof, Math.PI, TAU, seg);
  addShell(ctx, back, front, mat);
  if (title) info(back, title, text ?? "");
  return back;
}
/** 회전체 (다 보이는 것: 축, 원뿔, 디스크) */
export function solid(ctx: Ctx, name: string, prof: [number, number][], mat: Material, seg = 48) {
  const m = revolveMesh(ctx.scene, name, prof, 0, TAU, seg, mat);
  return m;
}

/** 날개 한 줄: 뿌리 → 끝으로 비틀린(엇갈림 각이 커지는) 얇은 날개 n 장. stagger 는 축 방향에서 잰 각(도) */
export function bladeRow(ctx: Ctx, o: { name: string; x: number; rh: number; rt: number; n: number; chord: number; st0: number; st1: number; camber?: number; mat: Material; parent?: TransformNode; sweep?: number; thick?: number }) {
  const { scene } = ctx;
  const NS = 7, NC = 7, pos: number[] = [], ind: number[] = [];
  const cam = o.camber ?? 0.12, th = o.thick ?? 0.05;
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    for (let i = 0; i < NS; i++) {
      const s = i / (NS - 1), r = lerp(o.rh, o.rt, s), stg = ((lerp(o.st0, o.st1, s)) * Math.PI) / 180;
      const ch = o.chord * lerp(1, 0.85, s), sw = (o.sweep ?? 0) * s;
      for (let j = 0; j < NC; j++) {
        const t = j / (NC - 1) - 0.5, bow = cam * ch * (0.25 - t * t) + side * th * ch * Math.cos(Math.PI * t) * 0.5;
        // 날개 단면: 축 방향 · 둘레 방향 평면에서 엇갈림 각만큼 기울인 휜 선
        const ax = t * ch * Math.cos(stg) - bow * Math.sin(stg), tg = t * ch * Math.sin(stg) + bow * Math.cos(stg);
        pos.push(o.x + ax + sw, r, tg);
      }
    }
    for (let i = 0; i < NS - 1; i++) for (let j = 0; j < NC - 1; j++) {
      const a = base + i * NC + j, b = a + NC;
      if (side > 0) ind.push(a, b, a + 1, a + 1, b, b + 1); else ind.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const m = new Mesh(o.name, scene), vd = new VertexData(), nr: number[] = [];
  VertexData.ComputeNormals(pos, ind, nr);
  vd.positions = pos; vd.indices = ind; vd.normals = nr; vd.applyToMesh(m);
  m.material = o.mat;
  for (let k = 0; k < o.n; k++) m.thinInstanceAdd(Matrix.RotationX((k / o.n) * TAU));
  if (o.parent) m.parent = o.parent;
  return m;
}

/** 원판 (디스크): 날개 뿌리를 붙이는 바퀴 */
export function disc(ctx: Ctx, name: string, x: number, r: number, w: number, mat: Material, parent?: TransformNode) {
  const d = MeshBuilder.CreateCylinder(name, { height: w, diameter: 2 * r, tessellation: 40 }, ctx.scene);
  d.rotation.z = Math.PI / 2; d.position.x = x; d.material = mat; if (parent) d.parent = parent;
  return d;
}

/** 스피너 — 나선 무늬 (돌고 있는지 알아보게 하는 실제 표시) */
export function spinner(ctx: Ctx, name: string, x0: number, x1: number, r: number, parent?: TransformNode) {
  const prof: [number, number][] = [];
  for (let i = 0; i <= 16; i++) { const t = i / 16; prof.push([lerp(x0, x1, t), r * Math.sqrt(Math.sin((t * Math.PI) / 2)) + 0.001]); }
  const m = revolveMesh(ctx.scene, name, prof, 0, TAU, 48);
  const tex = new DynamicTexture(name + "Tex", { width: 256, height: 256 }, ctx.scene, true);
  const g = tex.getContext() as unknown as CanvasRenderingContext2D;
  g.fillStyle = "#1d2228"; g.fillRect(0, 0, 256, 256); g.strokeStyle = "#f2f4f6"; g.lineWidth = 22;
  g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(60, 120, 140, 180, 256, 256); g.stroke(); tex.update();
  const mat = new StandardMaterial(name + "Mat", ctx.scene); mat.diffuseTexture = tex; mat.specularColor = new Color3(0.7, 0.7, 0.7); mat.specularPower = 64;
  m.material = mat; if (parent) m.parent = parent;
  info(m, "스피너 (노즈콘)", "팬 가운데의 원뿔 덮개. 공기를 팬 날개 쪽으로 매끄럽게 보내고 새·얼음이 부딪혀도 견딘다. 흰 나선 무늬는 지상 요원이 팬이 돌고 있는지 바로 알아보게 하는 표시다.");
  return m;
}

/** 흐르는 공기 알갱이: 통로 [x, rIn, rOut] 를 따라 x 로 움직이고, 빠르기 · 색은 위치에 따라 */
export class AxialFlow {
  mesh: Mesh;
  private buf: Float32Array; private col: Float32Array;
  private P: { x: number; f: number; th: number; jit: number }[] = [];
  density = 1;
  constructor(ctx: Ctx, name: string, private path: [number, number, number][], n: number, size: number, o: { thMin?: number; thMax?: number } = {}) {
    const { scene } = ctx;
    this.mesh = MeshBuilder.CreateSphere(name, { diameter: size, segments: 5 }, scene);
    const m = new StandardMaterial(name + "M", scene); m.disableLighting = true; m.diffuseColor = Color3.Black(); m.emissiveColor = Color3.White();
    this.mesh.material = m; this.mesh.isPickable = false; this.mesh.alwaysSelectAsActiveMesh = true; this.mesh.metadata = { noShadow: true, noOcclude: true };
    ctx.glow.addExcludedMesh(this.mesh);
    const x0 = path[0][0], x1 = path[path.length - 1][0], t0 = o.thMin ?? 0.12, t1 = o.thMax ?? Math.PI - 0.12;
    for (let i = 0; i < n; i++) this.P.push({ x: lerp(x0, x1, Math.random()), f: Math.random(), th: lerp(t0, t1, Math.random()), jit: Math.random() });
    this.buf = new Float32Array(16 * n); this.col = new Float32Array(4 * n);
    for (let i = 0; i < n; i++) { this.buf[i * 16 + 15] = 1; this.col[i * 4 + 3] = 1; }
    this.mesh.thinInstanceSetBuffer("matrix", this.buf, 16, false); this.mesh.thinInstanceSetBuffer("color", this.col, 4, false);
  }
  radiiAt(x: number): [number, number] {
    const p = this.path; if (x <= p[0][0]) return [p[0][1], p[0][2]];
    for (let i = 1; i < p.length; i++) if (x <= p[i][0]) { const u = (x - p[i - 1][0]) / (p[i][0] - p[i - 1][0]); return [lerp(p[i - 1][1], p[i][1], u), lerp(p[i - 1][2], p[i][2], u)]; }
    const l = p[p.length - 1]; return [l[1], l[2]];
  }
  /** vAt(x): 화면 빠르기(단위/초), colAt(x): 색, swirl: 둘레 방향 돌기(rad/단위) */
  update(dt: number, vAt: (x: number) => number, colAt: (x: number) => Color3, swirl?: (x: number) => number) {
    const x0 = this.path[0][0], x1 = this.path[this.path.length - 1][0], n = this.P.length, vis = Math.round(n * clamp(this.density, 0, 1));
    for (let i = 0; i < n; i++) {
      const q = this.P[i], o = i * 16, c = i * 4;
      const v = vAt(q.x) * (0.85 + 0.3 * q.jit);
      q.x += v * dt; if (swirl) q.th += swirl(q.x) * v * dt;
      if (q.x > x1) { q.x = x0 + (q.x - x1) % 1; q.f = Math.random(); }
      const [ri, ro] = this.radiiAt(q.x), r = lerp(ri, ro, 0.08 + 0.84 * q.f);
      const sc = i < vis ? 1 : 0;
      this.buf[o] = this.buf[o + 5] = this.buf[o + 10] = sc;
      this.buf[o + 12] = q.x; this.buf[o + 13] = r * Math.cos(q.th); this.buf[o + 14] = r * Math.sin(q.th);
      const k = colAt(q.x); this.col[c] = k.r; this.col[c + 1] = k.g; this.col[c + 2] = k.b;
    }
    this.mesh.thinInstanceBufferUpdated("matrix"); this.mesh.thinInstanceBufferUpdated("color");
  }
}

/** 온도(K) → 색: 차가운 공기 파랑 · 데워진 공기 흰색 · 뜨거운 가스 노랑 → 주황 → 빨강 */
export function tempColor(T: number) {
  const C = (h: string) => Color3.FromHexString(h);
  const stops: [number, Color3][] = [[220, C("#3f8cff")], [330, C("#7fd0ff")], [550, C("#e8f6ff")], [800, C("#ffe07a")], [1200, C("#ffb03a")], [1700, C("#ff6a1a")], [2300, C("#ff3a2a")]];
  if (T <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) if (T <= stops[i][0]) return Color3.Lerp(stops[i - 1][1], stops[i][1], (T - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
  return stops[stops.length - 1][1];
}

/** 부드러운 빛 덩어리(연소 불꽃 · 배기 불꽃) — thin instance 구 */
export class GlowBlobs {
  mesh: Mesh; mat: StandardMaterial;
  private buf: Float32Array; private P: { x: number; r: number; th: number; s: number; ph: number }[] = [];
  constructor(ctx: Ctx, name: string, n: number, place: (q: { x: number; r: number; th: number; s: number; ph: number }, i: number) => void) {
    const { scene } = ctx;
    this.mesh = MeshBuilder.CreateSphere(name, { diameter: 1, segments: 8 }, scene);
    this.mat = new StandardMaterial(name + "M", scene); this.mat.disableLighting = true; this.mat.diffuseColor = Color3.Black(); this.mat.emissiveColor = Color3.FromHexString("#ff9a3a"); this.mat.alpha = 0.55; this.mat.disableDepthWrite = true;
    this.mesh.material = this.mat; this.mesh.isPickable = false; this.mesh.alwaysSelectAsActiveMesh = true; this.mesh.metadata = { noShadow: true, noOcclude: true };
    this.buf = new Float32Array(16 * n);
    for (let i = 0; i < n; i++) { const q = { x: 0, r: 0, th: 0, s: 1, ph: Math.random() * TAU }; place(q, i); this.P.push(q); this.buf[i * 16 + 15] = 1; }
    this.mesh.thinInstanceSetBuffer("matrix", this.buf, 16, false);
  }
  update(t: number, scale: number) {
    this.P.forEach((q, i) => {
      const o = i * 16, s = q.s * scale * (0.75 + 0.25 * Math.sin(t * 9 + q.ph));
      this.buf[o] = this.buf[o + 5] = this.buf[o + 10] = s;
      this.buf[o + 12] = q.x; this.buf[o + 13] = q.r * Math.cos(q.th); this.buf[o + 14] = q.r * Math.sin(q.th);
    });
    this.mesh.thinInstanceBufferUpdated("matrix");
  }
}

/** 배기 불꽃 기둥 + 충격 다이아몬드 (마하 디스크) */
export function makePlume(ctx: Ctx, name: string, x0: number, r0: number, len: number) {
  const { scene } = ctx;
  const cone = MeshBuilder.CreateCylinder(name, { height: 1, diameterTop: 0.2, diameterBottom: 2, tessellation: 40 }, scene);
  cone.rotation.z = -Math.PI / 2; cone.material = (() => { const m = new StandardMaterial(name + "M", scene); m.disableLighting = true; m.diffuseColor = Color3.Black(); m.emissiveColor = Color3.FromHexString("#ff8a3a"); m.alpha = 0.35; m.disableDepthWrite = true; m.backFaceCulling = false; return m; })();
  cone.isPickable = false; cone.metadata = { noShadow: true, noOcclude: true }; ctx.glow.addExcludedMesh(cone);
  const dm = new StandardMaterial(name + "DM", scene); dm.disableLighting = true; dm.diffuseColor = Color3.Black(); dm.emissiveColor = Color3.FromHexString("#fff2c0"); dm.alpha = 0.8; dm.disableDepthWrite = true;
  const diam = MeshBuilder.CreateCylinder(name + "Diamond", { height: 1, diameterTop: 0, diameterBottom: 1, tessellation: 24 }, scene);
  diam.material = dm; diam.isPickable = false; diam.metadata = { noShadow: true, noOcclude: true }; diam.alwaysSelectAsActiveMesh = true; ctx.glow.addExcludedMesh(diam);
  const nD = 6, dBuf = new Float32Array(16 * nD); for (let i = 0; i < nD; i++) dBuf[i * 16 + 15] = 1;
  diam.thinInstanceSetBuffer("matrix", dBuf, 16, false);
  return {
    cone, diam,
    /** strength 0~1, color, diamonds 0~1 (밝기), spacing(단위) */
    update(strength: number, color: Color3, diamonds: number, spacing: number, rExit = r0) {
      const L = len * (0.3 + 0.7 * strength);
      cone.scaling.set(Math.max(0.01, rExit), L, Math.max(0.01, rExit)); cone.position.set(x0 + L / 2, 0, 0);
      (cone.material as StandardMaterial).emissiveColor = color.scale(0.85); (cone.material as StandardMaterial).alpha = 0.08 + 0.22 * Math.min(1, strength);
      cone.setEnabled(strength > 0.02);
      diam.setEnabled(diamonds > 0.05);
      dm.alpha = 0.85 * diamonds;
      for (let i = 0; i < nD; i++) {
        const o = i * 16, x = x0 + spacing * (i + 0.6), rr = rExit * 0.9 * Math.max(0.15, 1 - (i * spacing) / L), on = x < x0 + L ? 1 : 0;
        // 두 원뿔을 맞붙인 다이아몬드: 앞 원뿔 + 뒤 원뿔
        const s = spacing * 0.5;
        const M1 = Matrix.Scaling(rr * 2 * on, s * on, rr * 2 * on).multiply(Matrix.RotationZ(Math.PI / 2)).multiply(Matrix.Translation(x - s / 2, 0, 0));
        M1.copyToArray(dBuf, o);
      }
      diam.thinInstanceBufferUpdated("matrix");
    },
  };
}

/** 충격파 면: 원뿔 (반각 β, 꼭짓점 x) — 반투명 */
export function shockCone(ctx: Ctx, name: string, color: string) {
  const m = MeshBuilder.CreateCylinder(name, { height: 1, diameterTop: 0, diameterBottom: 2, tessellation: 48, sideOrientation: Mesh.DOUBLESIDE, cap: Mesh.NO_CAP }, ctx.scene);
  const mt = new StandardMaterial(name + "M", ctx.scene); mt.disableLighting = true; mt.diffuseColor = Color3.Black(); mt.emissiveColor = Color3.FromHexString(color); mt.alpha = 0.28; mt.backFaceCulling = false; mt.disableDepthWrite = true;
  m.material = mt; m.isPickable = false; m.metadata = { noShadow: true, noOcclude: true };
  return {
    mesh: m, mat: mt,
    /** 꼭짓점 x0, 반각 beta, 길이 L — x 축을 따라 +x 쪽으로 벌어진다 */
    set(x0: number, beta: number, L: number) {
      const R = L * Math.tan(beta);
      m.scaling.set(R, L, R); m.rotation.set(0, 0, Math.PI / 2); m.position.set(x0 + L / 2, 0, 0);
    },
  };
}

export const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
