/* 가스 터빈 엔진(터보제트 · 터보팬 · 애프터버너 · 터보프롭)을 같은 방식으로 짓는 틀 */
import { Color3, Matrix, MeshBuilder, PointLight, StandardMaterial, TransformNode, type AbstractMesh, type Mesh } from "@babylonjs/core";
import { info } from "../core/geom";
import type { CamPreset, Control, Ctx, Model, ModelApi } from "../core/types";
import { TAU, V3, clamp, lerp } from "../core/util";
import { gasTurbine, type GTSpec, type Perf } from "../jet/cycle";
import { isa } from "../jet/gas";
import { AxialFlow, GlowBlobs, bladeRow, casing, disc, solid, spinner, tempColor } from "../jet/parts";
import { makeJet } from "../jet/plume";
import { drawIsp, drawStations, drawTS } from "./graphs";

export interface Row { kind: "fan" | "comp" | "stator" | "turb" | "tstator" | "ogv" | "impeller"; name?: string; x: number; rh: number; rt: number; n: number; chord: number; st0: number; st1: number; spool: "lp" | "hp" | "pt" | null; info?: [string, string] }
export interface Geom {
  xr: [number, number];
  spinner?: { x0: number; x1: number; r: number };
  hub: [number, number][];                       // 안쪽 흐름 길(허브 · 디스크 덮개)
  coreCase: [number, number][];                  // 코어 바깥 벽 (안쪽 면)
  coreCowl?: [number, number][];                 // 코어 덮개 바깥 면 (바이패스 안쪽 벽)
  nacelleIn?: [number, number][]; nacelleOut?: [number, number][];
  rows: Row[];
  combustor: { x0: number; x1: number; rIn: number; rOut: number; n: number };
  corePath: [number, number, number][]; bypassPath?: [number, number, number][];
  st: Record<string, number>;                    // 역 번호 → x
  bands: { x0: number; x1: number; name: string; col: string }[];
  exit: { x: number; r: number; plume: number }; bypassExit?: { x: number; r: number };
  plug?: [number, number][];
  ab?: { x0: number; x1: number; r: number; rings: number[] };
  nozzlePetals?: { x0: number; x1: number; rIn: number; rMin: number; rMax: number; n: number };
  shafts: { x0: number; x1: number; r: number; spool: "lp" | "hp" | "pt" }[];
  prop?: { x: number; r: number; n: number; gearX: number };
  labels: [string, number, number, number, string?][];
  gearbox?: { x: number; y: number };            // 보기 장치 기어 상자 (엔진 아래)
  pylon?: { x0: number; x1: number; y: number }; // 날개에 매다는 파일런 (엔진 위)
  chevrons?: { x: number; r: number; n: number }[];
  caseR?: number;                                 // 연소실 둘레 연료 매니폴드 반지름
}
export interface GTDef {
  id: string; name: string; short: string; icon: string; sub: string; chain: string[]; explain: string;
  spec: GTSpec; geom: Geom; cams: Record<string, CamPreset>; defaultCam?: string;
  M0: [number, number, number]; alt: [number, number, number];   // 최소 · 최대 · 처음 값
  fanBlades: number;                              // 휘잉 소리 주파수용 날개 수
  extraControls?: Control[];
}

export function makeGasTurbineModel(d: GTDef): Model {
  const controls: Control[] = [
    { id: "throttle", label: "추력 레버 (스로틀)", min: 0, max: 100, step: 1, value: 85, unit: " %", hint: "연료를 더 넣으면 터빈 입구 온도가 오르고 회전수 · 공기 유량 · 압력비가 함께 오른다" },
    { id: "M0", label: "비행 마하수", min: d.M0[0], max: d.M0[1], step: 0.01, value: d.M0[2], fmt: (v) => `${v.toFixed(2)} (${Math.round(v * 340 * 3.6)} km/h 쯤)` },
    { id: "alt", label: "고도", min: d.alt[0], max: d.alt[1], step: 250, value: d.alt[2], fmt: (v) => `${(v / 1000).toFixed(1)} km` },
    ...(d.extraControls ?? []),
    { id: "spd", label: "흐름 · 회전 보기 빠르기", min: 0, max: 100, step: 1, value: 35, hint: "실제 팬은 1초에 수십 바퀴, 공기는 초속 수백 m 로 흘러 눈으로 따라갈 수 없다. 화면에서는 이만큼 느리게 보인다" },
    { id: "graph", type: "select", label: "그래프", value: "st", options: [["st", "엔진 속 위치별 압력 · 온도 · 속도"], ["ts", "T-s 선도 (브레이턴 사이클)"], ["isp", "엔진 종류별 비추력 비교"]] },
    { id: "showFlow", type: "check", label: "공기 · 가스 흐름 알갱이 (색 = 온도)", value: true },
    { id: "night", type: "check", label: "🌙 어두운 배경 (밤 시험장 — 불꽃이 잘 보임)", value: false },
  ];
  return {
    id: d.id, name: d.name, short: d.short, icon: d.icon, sub: d.sub, chain: d.chain, explain: d.explain, controls,
    build(ctx: Ctx): ModelApi {
      const { scene, M } = ctx;
      const G = d.geom;
      const mats = {
        nacelle: M.mat("nacelleMat", { color: "#e9edf0", spec: 0.35, double: true }),
        casing: M.mat("casingMat", { color: "#aeb6bd", metal: true, double: true }),
        cowl: M.mat("cowlMat", { color: "#c9cfd4", metal: true, double: true }),
        fan: M.mat("fanMat", { color: "#8e9db0", metal: true, double: true }),
        comp: M.mat("compMat", { color: "#c7ced5", metal: true, double: true }),
        stator: M.mat("statorMat", { color: "#7f8a95", metal: true, double: true }),
        hub: M.mat("hubMat", { color: "#6d7782", metal: true, double: true }),
        hpt: M.mat("hptMat", { color: "#9a7a5e", metal: true, double: true, unique: true }),
        lpt: M.mat("lptMat", { color: "#8f7d6c", metal: true, double: true, unique: true }),
        hot: M.mat("hotCase", { color: "#8a7a6c", metal: true, double: true, unique: true }),
        liner: M.mat("linerMat", { color: "#b08a64", metal: true, double: true, unique: true }),
      };
      // 껍데기
      if (G.nacelleIn && G.nacelleOut) {
        const prof = [...G.nacelleIn, ...[...G.nacelleOut].reverse()];
        casing(ctx, "nacelle", prof, mats.nacelle, "나셀 (엔진 덮개)", "팬과 바이패스 통로를 감싸는 유선형 덮개. 앞쪽 입구 테두리(립)는 공기가 매끄럽게 들어오게 둥글다. 안쪽 벽에는 소리를 빨아들이는 흡음재가 있다.");
      }
      casing(ctx, "coreCase", G.coreCase, mats.casing, "엔진 케이스", "압축기 · 연소실 · 터빈을 감싸는 겉통. 수십 기압의 압력을 견딘다. 앞쪽 반을 잘라 속을 보였다.");
      if (G.coreCowl) casing(ctx, "coreCowl", G.coreCowl, mats.cowl, "코어 덮개", "코어(가스 발생기)를 감싸는 덮개. 바깥쪽은 바이패스 공기가 흐르는 길의 안쪽 벽이다.");
      const hubM = solid(ctx, "hub", G.hub, mats.hub); info(hubM, "안쪽 흐름 길 (허브 · 디스크)", "날개들이 붙은 디스크와 그 사이 덮개. 공기가 흐르는 길의 안쪽 벽이 된다.");
      if (G.plug) { const pl = solid(ctx, "plug", G.plug, mats.hot); info(pl, "배기 플러그 (테일콘)", "배기 노즐 가운데의 원뿔. 배기가 노즐 안쪽에서 매끄럽게 모여 나가게 한다."); }
      // 축 · 회전부
      const spools: Record<string, TransformNode> = { lp: new TransformNode("lpSpool", scene), hp: new TransformNode("hpSpool", scene), pt: new TransformNode("ptSpool", scene) };
      for (const s of G.shafts) {
        const m = MeshBuilder.CreateCylinder("shaft", { height: s.x1 - s.x0, diameter: 2 * s.r, tessellation: 24 }, scene); m.rotation.z = Math.PI / 2; m.position.x = (s.x0 + s.x1) / 2; m.parent = spools[s.spool]; m.material = M.steel;
        info(m, s.spool === "lp" ? "저압 축" : s.spool === "hp" ? "고압 축 (속이 빈 축)" : "출력 축", s.spool === "lp" ? "저압 터빈이 팬(과 저압 압축기)을 돌리는 긴 축. 고압 축 속을 지나간다." : s.spool === "hp" ? "고압 터빈이 고압 압축기를 돌리는 짧고 굵은 축. 저압 축을 감싸 서로 다른 빠르기로 돈다." : "자유 터빈이 감속 기어로 프로펠러를 돌리는 축.");
      }
      const turbMats: StandardMaterial[] = [];
      for (const r of G.rows) {
        const parent = r.spool ? spools[r.spool] : undefined;
        const mat = r.kind === "fan" ? mats.fan : r.kind === "comp" || r.kind === "impeller" ? mats.comp : r.kind === "turb" || r.kind === "tstator" ? (r.x < (G.st["45"] ?? 0) ? mats.hpt : mats.lpt) : mats.stator;
        if (r.kind === "impeller") {
          const imp = MeshBuilder.CreateCylinder("impeller", { height: r.chord, diameterTop: 2 * r.rh, diameterBottom: 2 * r.rt, tessellation: 40 }, scene); imp.rotation.z = Math.PI / 2; imp.position.x = r.x; imp.parent = parent ?? null; imp.material = mat;
          const vane = MeshBuilder.CreateBox("impVane", { width: r.chord * 0.95, height: (r.rt - r.rh) * 0.9, depth: 0.08 }, scene); vane.parent = parent ?? null; vane.material = mat;
          for (let k = 0; k < r.n; k++) { const a = (k / r.n) * TAU; vane.thinInstanceAdd(mtx(a, r.x, (r.rh + r.rt) / 2 + 0.3)); }
          info(imp, r.info?.[0] ?? "원심 압축기 (임펠러)", r.info?.[1] ?? "공기를 축 방향으로 받아 바깥쪽으로 세게 던져 올리며 압축한다. 한 단으로 압력을 4 ~ 8 배 올릴 수 있어 작은 엔진에 쓴다.");
          continue;
        }
        const b = bladeRow(ctx, { name: r.name ?? r.kind, x: r.x, rh: r.rh, rt: r.rt, n: r.n, chord: r.chord, st0: r.st0, st1: r.st1, mat, parent, camber: r.kind === "turb" || r.kind === "tstator" ? 0.28 : 0.12, sweep: r.kind === "fan" ? r.chord * 0.25 : 0 });
        if (r.spool) { const dd = disc(ctx, "disc", r.x, r.rh - 0.05, r.chord * 0.6, mats.hub, parent); void dd; }
        const defInfo: Record<string, [string, string]> = {
          fan: ["팬", "엔진 맨 앞의 큰 날개. 들어온 공기를 조금(약 1.5 배) 눌러 뒤로 밀어낸다. 대부분은 코어를 비켜 바이패스로 흘러 추력의 80 % 가까이를 만든다. 넓고 비틀린 날개는 끝이 음속보다 빠르게 돈다."],
          comp: ["압축기 회전 날개", "날개 한 단이 공기에 속도를 주고, 바로 뒤의 고정 날개가 그 속도를 압력으로 바꾼다. 단을 지날수록 공기가 눌려 부피가 줄어 날개가 점점 짧아진다."],
          stator: ["압축기 고정 날개 (스테이터)", "케이스에 붙어 움직이지 않는 날개. 회전 날개가 휘저어 놓은 공기 흐름을 곧게 펴면서 속도를 압력으로 바꾼다."],
          turb: ["터빈 회전 날개", "연소실에서 나온 1000 °C 넘는 가스가 날개를 밀어 돌린다. 이 힘으로 축을 통해 앞쪽의 압축기 · 팬을 돌린다. 날개 속의 작은 통로로 차가운 공기를 흘려 녹지 않게 한다."],
          tstator: ["터빈 노즐 (고정 날개)", "뜨거운 가스를 빠르게 하며 터빈 날개에 알맞은 방향으로 뿜어 준다."],
          ogv: ["출구 안내 날개 (OGV)", "팬이 돌려 놓은 바이패스 공기의 소용돌이를 곧게 펴 추력으로 바꾼다. 엔진을 나셀에 붙드는 구조물 역할도 한다."],
        };
        const [t1, t2] = r.info ?? defInfo[r.kind] ?? ["날개", ""];
        info(b, t1, t2);
        if (r.kind === "turb" || r.kind === "tstator") turbMats.push(mat);
      }
      // 연소실
      const C = G.combustor;
      const linerP: [number, number][] = [[C.x0, (C.rIn + C.rOut) / 2 - 0.2], [C.x0 + 0.6, C.rOut - 0.15], [C.x1, C.rOut - 0.1]];
      const linerQ: [number, number][] = [[C.x0, (C.rIn + C.rOut) / 2 - 0.2], [C.x0 + 0.6, C.rIn + 0.15], [C.x1, C.rIn + 0.1]];
      casing(ctx, "linerOut", linerP, mats.liner, "연소실 (라이너)", "압축된 공기에 연료를 뿜어 태우는 고리 모양 방. 벽의 작은 구멍들로 공기가 들어와 불꽃을 감싸 벽이 녹지 않게 하고, 뒤쪽에서 가스를 터빈이 견딜 온도로 식힌다.");
      casing(ctx, "linerIn", linerQ, mats.liner);
      const nzM = M.mat("fuelNozzle", { color: "#c9a43c", metal: true });
      const nz = MeshBuilder.CreateCylinder("fuelNozzle", { height: 0.8, diameter: 0.28, tessellation: 12 }, scene); nz.rotation.z = Math.PI / 2; nz.material = nzM; nz.position.x = 0;
      for (let k = 0; k < C.n; k++) { const a = (k / C.n) * TAU, r = (C.rIn + C.rOut) / 2; nz.thinInstanceAdd(mtx(a, C.x0 + 0.1, r)); }
      info(nz, "연료 분사 노즐", "연료를 아주 고운 안개로 뿜고, 둘레의 소용돌이 날개(스월러)가 공기를 휘감아 불꽃이 연소실 앞쪽에 안정되게 붙어 있게 한다.");
      const flame = new GlowBlobs(ctx, "combFlame", C.n * 4, (q, i) => { const k = Math.floor(i / 4), j = i % 4; q.th = (k / C.n) * TAU; q.x = C.x0 + 0.8 + j * ((C.x1 - C.x0 - 1) / 4); q.r = (C.rIn + C.rOut) / 2; q.s = (C.rOut - C.rIn) * (1 - j * 0.18); });
      const fireL = new PointLight("combLight", V3((C.x0 + C.x1) / 2, 0, 2), scene); fireL.diffuse = Color3.FromHexString("#ff8a3a"); fireL.range = 14;
      // 애프터버너 · 가변 노즐
      let abFlame: GlowBlobs | null = null, petals: { node: TransformNode; mesh: Mesh }[] = [];
      if (G.ab) {
        const A = G.ab;
        let ring: Mesh | null = null;
        for (const rr of A.rings) { const t = MeshBuilder.CreateTorus("flameholder", { diameter: 2 * rr, thickness: 0.22, tessellation: 48 }, scene); t.rotation.z = Math.PI / 2; t.position.x = A.x0 + 0.6; t.material = mats.hot; ring = t; }
        if (ring) info(ring, "불꽃 안정기 (V 거터)", "단면이 V 자 모양인 고리. 뒤쪽에 소용돌이가 생겨 빠른 흐름 속에서도 애프터버너의 불꽃이 꺼지지 않게 붙잡아 둔다.");
        let spray: Mesh | null = null;
        for (const rr of A.rings) { const t = MeshBuilder.CreateTorus("sprayBar", { diameter: 2 * rr * 1.08, thickness: 0.1, tessellation: 48 }, scene); t.rotation.z = Math.PI / 2; t.position.x = A.x0; t.material = nzM; spray = t; }
        if (spray) info(spray, "연료 분사 고리 (스프레이 바)", "터빈을 지나온 가스(아직 산소가 많다)에 연료를 다시 뿜는다.");
        abFlame = new GlowBlobs(ctx, "abFlame", 70, (q, i) => { q.th = Math.random() * TAU; q.x = A.x0 + 1 + (i / 70) * (A.x1 - A.x0 - 1); q.r = Math.random() * A.r * 0.75; q.s = A.r * 0.35; }); abFlame.mat.alpha = 0.28;
      }
      if (G.nozzlePetals) {
        const N = G.nozzlePetals;
        for (let k = 0; k < N.n; k++) {
          const a = (k / N.n) * TAU, node = new TransformNode("petalN", scene); node.rotation.x = a;
          const pivot = new TransformNode("petalPivot", scene); pivot.parent = node; pivot.position.set(N.x0, N.rIn, 0);
          const m = MeshBuilder.CreateBox("petal", { width: N.x1 - N.x0, height: 0.12, depth: (TAU * N.rIn) / N.n * 1.05 }, scene); m.parent = pivot; m.position.x = (N.x1 - N.x0) / 2; m.material = mats.hot;
          petals.push({ node: pivot, mesh: m });
          if (k === 0) info(m, "가변 노즐 (꽃잎)", "여러 장의 판이 겹쳐 노즐 출구 넓이를 바꾼다. 애프터버너를 켜면 가스가 많아지므로 활짝 열고, 초음속에서는 좁아졌다 넓어지는(수렴-확산) 모양이 되어 가스를 초음속으로 가속한다.");
        }
      }
      // 바깥 장치: 연료 매니폴드 · 점화 플러그 · 보기 장치 기어 상자 · 파일런 · 셰브런
      {
        const mR = G.caseR ?? C.rOut + 0.55;
        const man = MeshBuilder.CreateTorus("fuelManifold", { diameter: 2 * mR, thickness: 0.22, tessellation: 64 }, scene); man.rotation.z = Math.PI / 2; man.position.x = C.x0 + 0.2; man.material = nzM;
        info(man, "연료 매니폴드", "연소실 둘레를 감싼 연료 고리 관. 연료 펌프에서 온 고압 연료를 연료 노즐마다 고르게 나눠 준다.");
        const pig = MeshBuilder.CreateCylinder("pigtail", { height: mR - C.rOut + 0.1, diameter: 0.12 }, scene); pig.material = nzM;
        for (let k = 0; k < C.n; k++) { const a = (k / C.n) * TAU; pig.thinInstanceAdd(Matrix.Translation(C.x0 + 0.2, (C.rOut + mR) / 2, 0).multiply(Matrix.RotationX(a))); }
        const ign = MeshBuilder.CreateCylinder("igniter", { height: 1.4, diameter: 0.3, tessellation: 12 }, scene); ign.material = M.ceramic;
        for (const a of [Math.PI * 0.35, Math.PI * 0.65]) ign.thinInstanceAdd(Matrix.Translation(C.x0 + 1.4, C.rOut + 0.6, 0).multiply(Matrix.RotationX(a)));
        info(ign, "점화 플러그 (이그나이터)", "시동할 때만 불꽃을 튀겨 연소실에 불을 붙인다. 한 번 붙은 불꽃은 연료와 공기가 계속 들어오는 한 스스로 꺼지지 않는다.");
        if (G.gearbox) {
          const gb = MeshBuilder.CreateBox("accGearbox", { width: 6, height: 1.6, depth: 2.6 }, scene); gb.position.set(G.gearbox.x, G.gearbox.y, 0); gb.material = mats.casing;
          const tower = MeshBuilder.CreateCylinder("towerShaft", { height: Math.abs(G.gearbox.y) - 1.5, diameter: 0.35 }, scene); tower.position.set(G.gearbox.x + 2.4, G.gearbox.y / 2, 0); tower.material = M.steel;
          const acc = MeshBuilder.CreateCylinder("accessory", { height: 1.6, diameter: 1.1, tessellation: 20 }, scene); acc.material = M.alu;
          for (const dx of [-2.2, -0.8, 0.6, 2.0]) acc.thinInstanceAdd(Matrix.Translation(G.gearbox.x + dx, G.gearbox.y - 1.4, 0));
          info(gb, "보기 장치 기어 상자", "고압 축에서 수직 축(타워 샤프트)으로 힘을 빼내 연료 펌프 · 오일 펌프 · 유압 펌프 · 발전기를 돌린다. 시동할 때는 반대로 시동기가 이 기어를 통해 고압 축을 돌린다.");
          info(acc, "보기 장치 (연료 · 오일 · 유압 펌프, 발전기)", "엔진과 비행기에 필요한 연료 압력 · 윤활유 · 유압 · 전기를 만든다.");
        }
        if (G.pylon) {
          const py = MeshBuilder.CreateBox("pylon", { width: G.pylon.x1 - G.pylon.x0, height: 4, depth: 1.2 }, scene); py.position.set((G.pylon.x0 + G.pylon.x1) / 2, G.pylon.y + 2, 0); py.material = M.mat("pylonMat", { color: "#d9dde0", spec: 0.3 });
          info(py, "파일런", "엔진을 날개 아래에 매다는 기둥. 추력 수십 톤을 날개로 전하고, 연료 · 전선 · 블리드 공기 관이 이 속을 지난다.");
        }
        for (const cv of G.chevrons ?? []) {
          const tab = MeshBuilder.CreateDisc("chevron", { radius: 0.62, tessellation: 3, sideOrientation: 2 }, scene); tab.material = mats.cowl;
          for (let k = 0; k < cv.n; k++) { const a = (k / cv.n) * TAU; tab.thinInstanceAdd(Matrix.Scaling(1, 1.15, 1).multiply(Matrix.RotationX(Math.PI / 2)).multiply(Matrix.RotationZ(-0.1)).multiply(Matrix.Translation(cv.x + 0.3, cv.r - 0.04, 0)).multiply(Matrix.RotationX(a))); }
          info(tab, "셰브런 (톱니 노즐)", "노즐 끝의 톱니가 빠른 배기와 바깥 공기를 부드럽게 섞어 큰 소용돌이를 잘게 부숴 소음을 줄인다.");
        }
      }
      // 프로펠러 · 감속 기어
      let propNode: TransformNode | null = null;
      if (G.prop) {
        const P = G.prop; propNode = new TransformNode("prop", scene);
        const hubP = MeshBuilder.CreateSphere("propHub", { diameter: 3.2, segments: 20 }, scene); hubP.scaling.x = 1.4; hubP.position.x = P.x; hubP.parent = propNode; hubP.material = M.mat("propHubMat", { color: "#2b2f35", spec: 0.4 });
        const bl = bladeRow(ctx, { name: "propBlade", x: P.x, rh: 1.4, rt: P.r, n: P.n, chord: 1.4, st0: 30, st1: 72, mat: M.mat("propMat", { color: "#22262b", spec: 0.3, double: true }), parent: propNode, camber: 0.1 });
        info(bl, "프로펠러", "큰 날개가 천천히(1분에 1000 ~ 2000 바퀴) 돌며 많은 공기를 조금 빠르게 밀어 추력을 낸다. 날개 각(피치)을 바꿔 속도에 맞춘다. 끝이 음속을 넘지 않게 해야 해서 마하 0.6 ~ 0.7 이 한계다.");
        const gb = MeshBuilder.CreateCylinder("gearbox", { height: 3, diameter: 5.4, tessellation: 32 }, scene); gb.rotation.z = Math.PI / 2; gb.position.x = P.gearX; gb.material = mats.casing;
        info(gb, "감속 기어 상자", "자유(출력) 터빈의 빠른 회전(1분에 1만 ~ 3만 바퀴)을 프로펠러에 알맞게 10 ~ 15 분의 1로 줄이는 유성 기어.");
      }
      if (G.spinner) spinner(ctx, "spinner", G.spinner.x0, G.spinner.x1, G.spinner.r, propNode ?? spools.lp);
      // 흐름 알갱이 · 배기
      const coreF = new AxialFlow(ctx, "coreFlow", G.corePath, 520, 0.24);
      const bypF = G.bypassPath ? new AxialFlow(ctx, "bypFlow", G.bypassPath, 520, 0.26) : null;
      const plumeF = new AxialFlow(ctx, "plumeFlow", [[G.exit.x, 0, G.exit.r], [G.exit.x + G.exit.plume, 0, G.exit.r * 1.6]], 140, 0.2);
      const inletF = new AxialFlow(ctx, "inletFlow", [[G.xr[0] - 8, 0, (G.bypassPath ? G.bypassPath[0][2] : G.corePath[0][2]) * 1.05], [G.xr[0], 0, (G.bypassPath ? G.bypassPath[0][2] : G.corePath[0][2])]], 160, 0.22);
      const bypPlume = G.bypassExit ? new AxialFlow(ctx, "bypPlume", [[G.bypassExit.x, G.exit.r * 1.05, G.bypassExit.r], [G.bypassExit.x + 18, G.exit.r * 1.2, G.bypassExit.r * 1.1]], 260, 0.26) : null;
      const jet = makeJet(ctx, "jet", G.exit.x, G.exit.r, G.exit.plume * 1.3);
      const bypJet = G.bypassExit ? makeJet(ctx, "bypJet", G.bypassExit.x, G.bypassExit.r, 26) : null;
      const nozLight = new PointLight("nozzleLight", V3(G.exit.x + 3, 0, 0), scene); nozLight.diffuse = Color3.FromHexString("#ff8a3a"); nozLight.range = 26; nozLight.intensity = 0;
      const helpers: AbstractMesh[] = [coreF.mesh, plumeF.mesh, inletF.mesh, ...(bypF ? [bypF.mesh] : []), ...(bypPlume ? [bypPlume.mesh] : [])];
      // 이름표
      for (const [t, x, y, z, cls] of G.labels) ctx.label(t, V3(x, y, z), { cls, maxDist: 160 });

      // 상태
      const st = { lp: 0, hp: 0, pt: 0, perf: null as Perf | null, key: "", time: 0, pure: false, thr: 0.85 };
      const recompute = () => {
        const ab = !!ctx.val("ab");
        const k = `${Math.round(st.thr * 200)}|${ctx.num("M0")}|${ctx.num("alt")}|${ab}`;
        if (k !== st.key || !st.perf) { st.key = k; st.perf = gasTurbine(d.spec, { throttle: st.thr, M0: ctx.num("M0"), alt: ctx.num("alt"), ab }); }
        return st.perf;
      };
      // 위치 x → 그 자리의 상태 (역 사이를 직선으로)
      const profile = (perf: Perf, path: string[]) => path.filter((id) => G.st[id] !== undefined).map((id) => ({ x: G.st[id], s: perf.stations.find((q) => q.id === id)! })).filter((q) => q.s);
      const sample = (prof: { x: number; s: Perf["stations"][0] }[], x: number, f: (s: Perf["stations"][0]) => number) => {
        if (x <= prof[0].x) return f(prof[0].s);
        for (let i = 1; i < prof.length; i++) if (x <= prof[i].x) { const u = (x - prof[i - 1].x) / (prof[i].x - prof[i - 1].x); return lerp(f(prof[i - 1].s), f(prof[i].s), u); }
        return f(prof[prof.length - 1].s);
      };
      const coreIds = ["0", "2", "25", "3", "4", "45", "5", "7", "9"], bypIds = ["2", "13", "19"];
      const visV = (V: number, s: number) => (0.6 + 0.035 * V) * s;

      return {
        defaultCam: d.defaultCam ?? Object.keys(d.cams)[0],
        cams: d.cams,
        setPure(on) { st.pure = on; for (const m of helpers) m.setEnabled(!on); },
        update(dt, dtReal) {
          // 추력 레버를 바꾸면 엔진이 천천히 따라간다 (회전 관성)
          st.thr += (ctx.num("throttle") / 100 - st.thr) * Math.min(1, dtReal / 1.6);
          const perf = recompute();
          st.time += dt;
          const s = 0.05 + 2.2 * Math.pow(ctx.num("spd") / 100, 2);
          st.lp += dt * TAU * 1.4 * s * perf.N1; st.hp += dt * TAU * 2.2 * s * perf.N2; st.pt += dt * TAU * 1.8 * s * perf.N2;
          spools.lp.rotation.x = st.lp; spools.hp.rotation.x = st.hp; spools.pt.rotation.x = st.pt;
          if (propNode) propNode.rotation.x = st.pt * 0.35;
          // 뜨거운 부품 · 불꽃
          const T4 = perf.tt4, T45 = perf.stations.find((q) => q.id === "45")?.Tt ?? T4, T5 = perf.stations.find((q) => q.id === "5")?.Tt ?? T4;
          const hot = (m: StandardMaterial, T: number) => { const k = clamp((T - 750) / 900, 0, 1); m.emissiveColor.set(0.9 * k, 0.32 * k * k, 0.05 * k * k); };
          hot(mats.hpt, T4); hot(mats.lpt, T45); hot(mats.hot, T5 - 200); hot(mats.liner, T4 * 0.8);   // 플러그·케이스는 냉각되어 가스보다 덜 달아오른다
          const fl = clamp(perf.far / 0.03, 0, 1.2);
          flame.mat.emissiveColor = tempColor(T4 + 300); flame.update(st.time, 0.35 + 0.65 * fl); flame.mesh.setEnabled(!st.pure || true);
          fireL.intensity = 1.5 * fl;
          const abOn = !!ctx.val("ab") && !!G.ab;
          if (abFlame) { abFlame.mesh.setEnabled(abOn); if (abOn) { abFlame.mat.emissiveColor = Color3.FromHexString("#ff9a3a"); abFlame.update(st.time, 1); } }
          if (G.nozzlePetals) { const N = G.nozzlePetals, rT = abOn ? N.rMax : lerp(N.rMin, (N.rMin + N.rMax) / 2, 1 - st.thr); const ang = -Math.atan2(N.rIn - rT, N.x1 - N.x0); for (const p of petals) p.node.rotation.z = ang; }
          document.body.classList.toggle("night", !!ctx.val("night"));
          // 배기 불꽃
          const T9 = perf.stations.find((q) => q.id === "9")?.T ?? 600;
          const strength = clamp(perf.V9 / 900, 0, 1.2);
          const rExit = G.nozzlePetals ? (abOn ? G.nozzlePetals.rMax : lerp(G.nozzlePetals.rMin, (G.nozzlePetals.rMin + G.nozzlePetals.rMax) / 2, 1 - st.thr)) : G.exit.r;
          const M9 = perf.stations.find((q) => q.id === "9")!.M;
          // 배기 제트: 실제 현상이므로 '작동만 보기'에서도 보인다. 터빈 배기는 거의 투명(열 아지랑이), 애프터버너는 밝은 불꽃 + 충격 다이아몬드
          jet.update(dt, { on: perf.V9 > 40, T: abOn ? (d.spec.abTt ?? 2000) : T9, M: M9, rExit, kind: abOn ? "ab" : "dry", power: clamp(strength, 0, 1), flowSpeed: 1.5 + 6 * s * strength });
          bypJet?.update(dt, { on: perf.V19 > 30, T: 300, M: 0.8, rExit: G.bypassExit!.r * 0.92, kind: "dry", power: 0.3, flowSpeed: 1 + 4 * s });
          nozLight.intensity = abOn ? 3.2 : 0.15 * clamp((T9 - 750) / 600, 0, 1);
          if (!st.pure && ctx.val("showFlow")) {
            const cp = profile(perf, coreIds), bp = profile(perf, bypIds);
            coreF.update(dt, (x) => visV(sample(cp, x, (q) => q.V), s), (x) => tempColor(sample(cp, x, (q) => q.T)), (x) => (x > G.combustor.x0 - 6 && x < G.combustor.x1 + 4 ? 0.05 : 0));
            bypF?.update(dt, (x) => visV(sample(bp, x, (q) => q.V), s), (x) => tempColor(sample(bp, x, (q) => q.T)));
            plumeF.update(dt, () => visV(perf.V9, s), () => tempColor(T9));
            inletF.update(dt, () => visV(Math.max(80, perf.V0), s), () => tempColor(perf.stations[0].T));
            bypPlume?.update(dt, () => visV(perf.V19, s), () => tempColor(perf.stations.find((q) => q.id === "19")?.T ?? 250));
          }
          for (const m of helpers) m.setEnabled(!st.pure && !!ctx.val("showFlow"));
          // 소리
          const bladePass = (perf.N1 * 4500 / 60) * d.fanBlades * 0.12;
          ctx.audio.update({ roar: clamp(perf.F / (d.spec.mdotSL * 600), 0, 1) * (abOn ? 1 : 0.75), pitch: clamp(perf.V9 / 1200, 0, 1), whineHz: bladePass, whine: clamp(perf.N1, 0, 1), rumble: abOn ? 0.8 : 0.08 * fl });
        },
        readouts() {
          const p = recompute(), a = isa(ctx.num("alt"));
          const rows: [string, string, string?][] = [
            ["추력", `${(p.F / 1000).toFixed(1)} kN (${(p.F / 9.81 / 1000).toFixed(1)} 톤힘)`, "good"],
          ];
          if (d.spec.bpr > 0 && !d.spec.mixed) rows.push(["  └ 바이패스(팬) · 코어", `${(p.Fbypass / 1000).toFixed(1)} · ${(p.Fcore / 1000).toFixed(1)} kN (팬 몫 ${p.F > 0 ? Math.round((100 * p.Fbypass) / p.F) : 0} %)`]);
          if (d.spec.prop) rows.push(["  └ 프로펠러 · 배기", `${(p.Fprop / 1000).toFixed(1)} · ${(p.Fcore / 1000).toFixed(1)} kN (축 출력 ${(p.shaftKW / 1000).toFixed(2)} MW)`]);
          rows.push(
            ["회전수 N1 (저압) · N2 (고압)", `${Math.round(p.N1 * 100)} % · ${Math.round(p.N2 * 100)} %`],
            ["전체 압력비 (OPR)", `${p.opr.toFixed(1)} : 1`],
            ["터빈 입구 온도", `${Math.round(p.tt4)} K (${Math.round(p.tt4 - 273)} °C)`, p.tt4 > 1600 ? "hot" : ""],
            ["공기 유량", `${p.mdot.toFixed(0)} kg/s${d.spec.bpr > 0 ? ` (바이패스 ${p.mdotBypass.toFixed(0)})` : ""}`],
            ["연료 소비", `${(p.fuel * 3600).toFixed(0)} kg/h · 비연료소비율 ${p.tsfc.toFixed(1)} g/(kN·s)`],
            ["비추력", `${p.isp.toFixed(0)} 초`, "val"],
            ["배기 속도", `${p.V9.toFixed(0)} m/s${p.V19 > 0 ? ` · 팬 배기 ${p.V19.toFixed(0)} m/s` : ""} (비행 ${p.V0.toFixed(0)} m/s)`],
            ["열효율 · 추진효율", `${Math.round(p.etaTh * 100)} % · ${p.V0 < 1 ? "— (정지)" : Math.round(p.etaP * 100) + " %"}`],
            ["바깥 공기", `${(a.T - 273).toFixed(0)} °C · ${(a.P / 1000).toFixed(1)} kPa · 밀도 ${a.rho.toFixed(2)}`],
          );
          return rows;
        },
        draw(g, w, h) {
          const p = recompute(), mode = String(ctx.val("graph"));
          if (mode === "ts") drawTS(g, w, h, p);
          else if (mode === "isp") drawIsp(g, w, h, ctx.num("M0"), p.isp, d.short);
          else drawStations(g, w, h, p, G.st, G.bands, G.xr);
        },
      };
    },
  };
}

function mtx(a: number, x: number, r: number) { return Matrix.Translation(x, r, 0).multiply(Matrix.RotationX(a)); }
