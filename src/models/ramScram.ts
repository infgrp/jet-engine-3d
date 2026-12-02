/* 램제트 · 스크램제트 — 움직이는 부품이 없다. 빠르게 날아오는 공기를 충격파로 압축한다 */
import { Color3, Matrix, MeshBuilder, PointLight, Quaternion, StandardMaterial, Vector3, type AbstractMesh } from "@babylonjs/core";
import { addShell, extrudeY, info } from "../core/geom";
import type { Ctx, Model, ModelApi } from "../core/types";
import { V3, clamp, lerp } from "../core/util";
import { ramjet, scramjet, type Perf } from "../jet/cycle";
import { isa } from "../jet/gas";
import { AxialFlow, GlowBlobs, casing, makePlume, shockCone, solid, tempColor } from "../jet/parts";
import { drawIsp, drawStations, drawTS } from "./graphs";

const SIDE = -Math.PI / 2;

/* ───────── 램제트 (원뿔 스파이크 · 축대칭) ───────── */
export const ramjetModel: Model = {
  id: "ramjet", name: "램제트 엔진 (초음속 · 충격파 압축)", short: "램제트", icon: "🚀",
  sub: "압축기도 터빈도 없다. 마하 2 ~ 4 로 날아오는 공기가 흡입구의 충격파와 좁아지는 통로에서 스스로 눌린다(램 압축). 정지해 있으면 작동하지 못한다",
  chain: ["비행 속도 (공기의 운동 에너지)", "충격파 · 디퓨저 압축", "아음속 연소", "수렴-확산 노즐 → 추력"],
  controls: [
    { id: "M0", label: "비행 마하수", min: 0, max: 6, step: 0.05, value: 3, fmt: (v) => `${v.toFixed(2)} (${Math.round(v * 300 * 3.6)} km/h 쯤)` },
    { id: "alt", label: "고도", min: 0, max: 30000, step: 500, value: 18000, fmt: (v) => `${(v / 1000).toFixed(1)} km` },
    { id: "phi", label: "연료량 (당량비)", min: 0, max: 1.1, step: 0.01, value: 0.8, fmt: (v) => `${v.toFixed(2)} ${v > 0.98 ? "(이론 비율)" : ""}`, hint: "1 이면 공기 속 산소를 남김없이 쓰는 연료량" },
    { id: "spike", label: "스파이크 반각", min: 8, max: 25, step: 0.5, value: 15, unit: "°", hint: "원뿔이 뾰족할수록 충격파가 약하다. 설계 마하수에서 충격파가 흡입구 입술에 닿게 맞춘다" },
    { id: "spd", label: "흐름 보기 빠르기", min: 0, max: 100, step: 1, value: 30 },
    { id: "graph", type: "select", label: "그래프", value: "st", options: [["st", "엔진 속 위치별 압력 · 온도 · 속도"], ["ts", "T-s 선도"], ["isp", "엔진 종류별 비추력 비교"]] },
    { id: "showFlow", type: "check", label: "공기 · 가스 흐름 알갱이 (색 = 온도)", value: true },
  ],
  explain: `
    <h3>램제트의 원리</h3>
    <ol>
      <li><b>충격파 압축</b>: 초음속 공기가 뾰족한 원뿔(스파이크)에 부딪혀 비스듬한 <b>경사 충격파</b>가 생긴다. 충격파를 지나면 공기가 느려지며 압력 · 온도가 확 오른다.</li>
      <li><b>수직 충격파 · 디퓨저</b>: 흡입구 목에서 수직 충격파로 아음속이 되고, 넓어지는 통로(디퓨저)에서 더 느려지며 압력이 수십 배 오른다 — 압축기 없이 '램 압축'만으로.</li>
      <li><b>연소</b>: 느려진 공기에 연료를 뿜어 불꽃 안정기 뒤에서 태운다.</li>
      <li><b>수렴-확산 노즐</b>: 좁아지는 곳에서 음속이 되고(목), 넓어지는 곳에서 초음속으로 가속되어 뿜어진다.</li>
    </ol>
    <h3>한계</h3>
    <ul>
      <li><b>출발 불가</b>: 정지해 있으면 공기가 들어오지 않아 압축이 0 — 로켓 부스터나 다른 비행기로 먼저 마하 1 이상까지 가속해야 한다.</li>
      <li><b>마하 5 이상</b>: 공기를 아음속까지 늦추면 온도가 2000 K 가 넘어 더 태울 여유가 없고 충격파 손실이 커진다 → 스크램제트가 필요하다.</li>
    </ul>
    <p class="note">마하수를 0 → 1 → 3 → 6 으로 바꿔 보자: 충격파 각이 좁아지고, 흡입구 뒤 압력 · 온도와 추력이 어떻게 변하는지 본다.</p>`,
  build(ctx: Ctx): ModelApi {
    const { scene, M } = ctx;
    const skin = M.mat("ramSkin", { color: "#c9cfd4", metal: true, double: true }), hotM = M.mat("ramHot", { color: "#8a7a6c", metal: true, double: true, unique: true });
    const LIP = -10, R0 = 3.2;
    // 몸통 (입술 → 디퓨저 → 연소실 → 수렴-확산 노즐)
    const outer: [number, number][] = [[LIP, R0], [-6, 3.9], [10, 3.95], [16, 3.7], [20, 3.4]];
    const inner: [number, number][] = [[20, 3.25], [17.8, 2.35], [16, 3.5], [10, 3.55], [-2, 3.5], [-6, 3.25], [LIP, R0 - 0.02]];
    casing(ctx, "ramBody", [...outer, ...inner], skin, "램제트 몸통", "앞의 입술(카울)부터 디퓨저 · 연소실 · 노즐까지 한 통이다. 움직이는 부품이 하나도 없다.");
    const spikeNode = solid(ctx, "spike", [[-17, 0.02], [-12, 1.25], [-9.5, 1.85], [-6, 1.9], [-3, 0.9], [-1.4, 0.05]], M.mat("spikeMat", { color: "#d9dee2", metal: true }), 48);
    info(spikeNode, "원뿔 스파이크 (중심체)", "뾰족한 원뿔에 초음속 공기가 부딪혀 경사 충격파가 생긴다. 공기를 한 번에 세게(수직 충격파 하나로) 멈추는 것보다 여러 번 약하게 꺾어 압축하면 압력 손실이 훨씬 적다.");
    const strut = MeshBuilder.CreateBox("spikeStrut", { width: 2.6, height: 1.6, depth: 0.12 }, scene); strut.position.set(-4.2, 2.6, 0); strut.material = skin;
    for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) strut.thinInstanceAdd(Matrix.RotationX(a));
    // 불꽃 안정기 · 연료 분사
    const fh = MeshBuilder.CreateTorus("ramFlameholder", { diameter: 4.2, thickness: 0.3, tessellation: 40 }, scene); fh.rotation.z = Math.PI / 2; fh.position.x = 1; fh.material = hotM;
    info(fh, "불꽃 안정기", "빠른 흐름 속에서도 불꽃이 꺼지지 않게 뒤쪽에 느린 소용돌이를 만드는 V 자 고리.");
    const fb = MeshBuilder.CreateTorus("ramFuelRing", { diameter: 5.0, thickness: 0.14, tessellation: 40 }, scene); fb.rotation.z = Math.PI / 2; fb.position.x = -0.4; fb.material = M.mat("fuelRing", { color: "#c9a43c", metal: true });
    info(fb, "연료 분사 고리", "디퓨저에서 느려진 공기에 연료(등유 · JP 계열)를 뿜는다.");
    const flame = new GlowBlobs(ctx, "ramFlame", 90, (q, i) => { q.th = Math.random() * Math.PI * 2; q.x = 1.6 + (i / 90) * 14; q.r = Math.random() * 2.8; q.s = 0.9; }); flame.mat.alpha = 0.3;
    const fireL = new PointLight("ramLight", V3(8, 0, 2), scene); fireL.diffuse = Color3.FromHexString("#ff8a3a"); fireL.range = 20;
    // 충격파: 경사 원뿔 충격파 · 수직 충격파 원판
    const sc = shockCone(ctx, "obliqueShock", "#bfe6ff");
    const ns = MeshBuilder.CreateDisc("normalShock", { radius: 1, tessellation: 48 }, scene); ns.rotation.y = Math.PI / 2;
    const nsM = new StandardMaterial("nsMat", scene); nsM.disableLighting = true; nsM.diffuseColor = Color3.Black(); nsM.emissiveColor = Color3.FromHexString("#ffffff"); nsM.alpha = 0.35; nsM.backFaceCulling = false; nsM.disableDepthWrite = true;
    ns.material = nsM; ns.isPickable = false; ns.metadata = { noShadow: true, noOcclude: true };
    const plume = makePlume(ctx, "ramPlume", 20, 3.3, 40);
    // 흐름
    const pathIn: [number, number, number][] = [[-30, 0.1, 3.0], [-17, 0.1, 3.0], [-12, 1.3, 3.1], [LIP, 1.95, 3.15], [-6, 1.95, 3.2], [-3, 0.95, 3.45], [0, 0.1, 3.5], [16, 0.1, 3.45], [17.8, 0.1, 2.3], [20, 0.1, 3.2], [40, 0.1, 3.6]];
    const flow = new AxialFlow(ctx, "ramFlow", pathIn, 700, 0.26);
    const helpers: AbstractMesh[] = [flow.mesh, sc.mesh, ns];
    const XS: Record<string, number> = { "0": -24, "1": -9, "2": -2, "4": 15.5, "8": 17.8, "9": 20 };
    const bands = [{ x0: -17, x1: LIP, name: "충격파", col: "rgba(191,230,255,.16)" }, { x0: LIP, x1: 0, name: "디퓨저", col: "rgba(88,182,255,.14)" }, { x0: 0, x1: 16, name: "연소실", col: "rgba(255,138,74,.18)" }, { x0: 16, x1: 20, name: "노즐", col: "rgba(201,183,168,.14)" }];
    ctx.label("원뿔 스파이크", V3(-13, 1.6, -1), { maxDist: 160 });
    ctx.label("경사 충격파", V3(-14, 3.6, 0), { cls: "cool", maxDist: 160 });
    ctx.label("입술 (카울)", V3(LIP, 4.3, 0), { maxDist: 160 });
    ctx.label("디퓨저", V3(-5, 4.6, 0), { maxDist: 160 });
    ctx.label("연소실", V3(8, 4.6, 0), { cls: "hot", maxDist: 160 });
    ctx.label("수렴-확산 노즐", V3(18, 4.2, 0), { maxDist: 160 });
    const tNote = ctx.label("", V3(-2, 7.5, 0), { cls: "hot", maxDist: 200 });
    const st = { perf: null as Perf | null, key: "", time: 0, pure: false };
    const recompute = () => {
      const k = `${ctx.num("M0")}|${ctx.num("alt")}|${ctx.num("phi")}|${ctx.num("spike")}`;
      if (k !== st.key || !st.perf) { st.key = k; st.perf = ramjet({ M0: ctx.num("M0"), alt: ctx.num("alt"), phi: ctx.num("phi"), Acap: 0.12, spike: (ctx.num("spike") * Math.PI) / 180 }); }
      return st.perf;
    };
    const prof = (p: Perf) => p.stations.map((s) => ({ x: XS[s.id], s })).sort((a, b) => a.x - b.x);
    const sampleAt = (pr: ReturnType<typeof prof>, x: number, f: (s: Perf["stations"][0]) => number) => { if (x <= pr[0].x) return f(pr[0].s); for (let i = 1; i < pr.length; i++) if (x <= pr[i].x) return lerp(f(pr[i - 1].s), f(pr[i].s), (x - pr[i - 1].x) / (pr[i].x - pr[i - 1].x)); return f(pr[pr.length - 1].s); };
    return {
      defaultCam: "side",
      cams: {
        side: { label: "옆 단면", target: [0, 0, 0], alpha: SIDE, beta: 1.45, radius: 62 },
        oblique: { label: "비스듬히", target: [0, 0, 0], alpha: SIDE - 0.7, beta: 1.15, radius: 64 },
        inlet: { label: "흡입구 · 충격파", target: [-11, 1.5, 0], alpha: SIDE - 0.15, beta: 1.35, radius: 24 },
        comb: { label: "연소실 · 노즐", target: [10, 1, 0], alpha: SIDE - 0.2, beta: 1.35, radius: 26 },
        plume: { label: "배기", target: [30, 0, 0], alpha: SIDE - 0.3, beta: 1.35, radius: 44 },
        front: { label: "앞에서", target: [-12, 0, 0], alpha: Math.PI + 0.4, beta: 1.35, radius: 30 },
      },
      setPure(on) { st.pure = on; for (const m of helpers) m.setEnabled(!on); tNote.hidden = on; },
      update(dt) {
        const p = recompute(), M0 = ctx.num("M0");
        st.time += dt;
        const s = 0.05 + 2.2 * Math.pow(ctx.num("spd") / 100, 2);
        const burning = p.F > 0 && ctx.num("phi") > 0.05 && M0 >= 0.5;
        const T4 = p.tt4;
        flame.mesh.setEnabled(burning); if (burning) { flame.mat.emissiveColor = tempColor(T4 + 200); flame.update(st.time, 0.6 + 0.4 * clamp(ctx.num("phi"), 0, 1)); }
        fireL.intensity = burning ? 2 : 0;
        const hk = burning ? clamp((T4 - 900) / 1200, 0, 1) : 0; hotM.emissiveColor.set(0.8 * hk, 0.3 * hk * hk, 0.05 * hk);
        // 충격파
        const sup = M0 > 1.02;
        sc.mesh.setEnabled(sup && !st.pure); ns.setEnabled(sup && !st.pure);
        if (sup && p.shocks?.length) {
          const beta = p.shocks[0].beta, L = 7.5;
          sc.set(-17, beta, L); sc.mat.alpha = 0.18 + 0.2 * clamp((M0 - 1) / 3, 0, 1);
          const onLip = Math.abs(-17 + R0 / Math.tan(beta) - LIP);
          tNote.set(onLip < 1.2 ? "충격파가 입술에 딱 닿음 — 공기를 남김없이 받는 설계점" : -17 + R0 / Math.tan(beta) < LIP ? "충격파가 입술 안쪽으로 — 마하수가 설계보다 높다" : "충격파가 입술 바깥으로 — 일부 공기가 넘쳐 흘러 저항이 생긴다");
          ns.position.set(-6.2, 0, 0); ns.scaling.setAll(3.2);
        } else tNote.set(p.note || (M0 <= 1 ? "아음속: 충격파가 없다 — 램 압축이 약하다" : ""));
        tNote.hidden = st.pure || !tNote.el.textContent;
        // 배기
        const T9 = p.stations.find((q) => q.id === "9")?.T ?? 300;
        plume.update(st.pure ? 0 : clamp(p.V9 / 1400, 0, 1.2) * (burning ? 1 : 0.15), tempColor(T9 + 300), burning && !st.pure ? 0.9 : 0, 3.6, 3.3);
        if (!st.pure && ctx.val("showFlow")) {
          const pr = prof(p);
          flow.update(dt, (x) => (0.6 + 0.012 * sampleAt(pr, x, (q) => q.V)) * s * (M0 < 0.05 ? 0.02 : 1), (x) => tempColor(sampleAt(pr, x, (q) => q.T)));
        }
        flow.mesh.setEnabled(!st.pure && !!ctx.val("showFlow"));
        ctx.audio.update({ roar: burning ? clamp(p.F / 30000, 0.2, 1) : 0.05, pitch: clamp(p.V9 / 1600, 0, 1), whineHz: 100, whine: 0, rumble: burning ? 0.9 : 0 });
      },
      readouts() {
        const p = recompute(), a = isa(ctx.num("alt"));
        const s2 = p.stations.find((q) => q.id === "2")!, s4 = p.stations.find((q) => q.id === "4")!;
        return [
          ["추력", `${(p.F / 1000).toFixed(1)} kN`, p.F > 0 ? "good" : "bad"],
          ["비행 속도", `${p.V0.toFixed(0)} m/s (마하 ${ctx.num("M0").toFixed(2)})`],
          ["경사 충격파 각", p.shocks?.length ? `${((p.shocks[0].beta * 180) / Math.PI).toFixed(1)}° (뒤 마하 ${p.stations[1].M.toFixed(2)})` : "없음 (아음속)"],
          ["램 압축 (디퓨저 뒤 / 바깥 압력)", `${(s2.Pt / a.P).toFixed(1)} 배 · ${(s2.T - 273).toFixed(0)} °C`, "val"],
          ["연소실 온도", `${Math.round(s4.Tt)} K`, s4.Tt > 2200 ? "hot" : ""],
          ["노즐 배기 속도", `${p.V9.toFixed(0)} m/s`],
          ["연료 소비 · 비추력", `${(p.fuel * 3600).toFixed(0)} kg/h · ${p.isp.toFixed(0)} 초`],
          ["열효율 · 추진효율", `${Math.round(p.etaTh * 100)} % · ${Math.round(p.etaP * 100)} %`],
          ["상태", p.note || "정상 작동", p.note ? "warn" : "good"],
        ];
      },
      draw(g, w, h) {
        const p = recompute(), mode = String(ctx.val("graph"));
        if (mode === "ts") drawTS(g, w, h, p); else if (mode === "isp") drawIsp(g, w, h, ctx.num("M0"), p.isp, "램제트"); else drawStations(g, w, h, p, XS, bands, [-26, 22]);
      },
    };
  },
};

/* ───────── 스크램제트 (2차원 · 기체 일체형) ───────── */
export const scramjetModel: Model = {
  id: "scramjet", name: "스크램제트 엔진 (극초음속 · 초음속 연소)", short: "스크램제트", icon: "☄",
  sub: "마하 5 이상에서 공기를 초음속인 채로 받아들여 연소한다. 기체 앞부분 아랫면이 흡입구, 뒷부분 아랫면이 노즐이 되는 기체 일체형이다",
  chain: ["극초음속 비행 (공기의 운동 에너지)", "여러 경사 충격파로 압축 (초음속 유지)", "초음속 수소 연소 (1000 분의 1 초)", "기체 뒷면 확장 노즐 → 추력"],
  controls: [
    { id: "M0", label: "비행 마하수", min: 3, max: 12, step: 0.1, value: 7, fmt: (v) => `${v.toFixed(1)} (${Math.round(v * 300 * 3.6)} km/h 쯤)` },
    { id: "alt", label: "고도", min: 20000, max: 40000, step: 500, value: 28000, fmt: (v) => `${(v / 1000).toFixed(1)} km` },
    { id: "phi", label: "수소 연료량 (당량비)", min: 0, max: 1.4, step: 0.01, value: 0.9, hint: "너무 많이 넣으면 열이 흐름을 음속까지 늦춰 흡입구로 충격파가 밀려 나간다(열 질식 · 언스타트)" },
    { id: "spd", label: "흐름 보기 빠르기", min: 0, max: 100, step: 1, value: 30 },
    { id: "graph", type: "select", label: "그래프", value: "st", options: [["st", "엔진 속 위치별 압력 · 온도 · 속도"], ["ts", "T-s 선도"], ["isp", "엔진 종류별 비추력 비교"]] },
    { id: "showFlow", type: "check", label: "공기 · 가스 흐름 알갱이 (색 = 온도)", value: true },
  ],
  explain: `
    <h3>스크램제트 = Supersonic Combustion RAMJET</h3>
    <p>램제트는 공기를 아음속까지 늦춘다. 그런데 마하 6 의 공기를 멈추면 운동 에너지가 모두 열이 되어 2000 K 를 넘고, 그 안에서는 연료를 태워도 온도를 더 올릴 수 없다(오히려 분자가 쪼개진다). 그래서 스크램제트는 <b>공기를 마하 2 ~ 3 의 초음속인 채로</b> 연소실에 보내 태운다.</p>
    <ol>
      <li><b>앞쪽 아랫면(램프)</b>: 꺾인 면 두세 개가 비스듬한 충격파를 차례로 만들어 공기를 약하게 여러 번 압축한다. 충격파가 모두 덮개(카울) 입술에 모이도록 설계한다.</li>
      <li><b>격리 덕트</b>: 연소실의 높은 압력이 흡입구로 거슬러 오르지 않게 막는 짧은 통로.</li>
      <li><b>초음속 연소</b>: 공기가 연소실을 지나는 시간은 1000 분의 1 초쯤 — 이 사이에 섞이고 타야 하므로 불이 잘 붙고 빨리 타는 <b>수소</b>를 쓴다.</li>
      <li><b>뒤쪽 아랫면 노즐</b>: 기체 꼬리 아랫면 전체가 한쪽이 열린 확장 노즐이 된다.</li>
    </ol>
    <p class="note">마하수를 4 아래로 내리거나 연료를 너무 많이 넣어 보자 — 작동이 멈추는(언스타트) 조건을 볼 수 있다. 실제로 X-43A 가 2004 년 마하 9.6 을 기록했다.</p>`,
  build(ctx: Ctx): ModelApi {
    const { scene, M } = ctx;
    const W = 8;                           // 폭 (z)
    const body = M.mat("scramBody", { color: "#2b3138", spec: 0.4, double: true }), tile = M.mat("scramTile", { color: "#c9cfd4", metal: true, double: true, unique: true });
    // 기체 옆모습 (x-y 다각형, 아래가 흐름 길): 앞 램프 3단 · 격리 덕트 · 연소실 · 확장 노즐
    const R1 = (9 * Math.PI) / 180, R2 = (8 * Math.PI) / 180, R3 = (7 * Math.PI) / 180;
    const xA = -30, xB = -18, xC = -10, xD = -4;          // 꼭짓점 · 램프 꺾임 · 덕트 시작
    const yA = 0, yB = yA - (xB - xA) * Math.tan(R1), yC = yB - (xC - xB) * Math.tan(R1 + R2), yD = yC - (xD - xC) * Math.tan(R1 + R2 + R3);
    const xE = 8, xF = 30, yF = yD + 3.2;
    const upper: [number, number][] = [[xA, yA], [xB, yB], [xC, yC], [xD, yD], [xE, yD + 0.6], [xF, yF], [xF, yA + 3.2], [-6, 3.6], [xA + 2, 1.2]];
    const hull = extrudeY(scene, "hull", upper.map(([x, y]) => [x, y] as [number, number]), -W / 2, W / 2, body);
    // extrudeY 는 (x, 높이, z) → 여기선 (x, z=높이?) 대신 직접 바꾼다: xz 다각형을 y 로 세운 것을 x 축으로 90° 돌려 x-y 면으로
    hull.rotation.x = -Math.PI / 2; hull.bakeCurrentTransformIntoVertices();
    info(hull, "기체 (일체형)", "기체 앞 아랫면이 흡입구, 가운데가 연소실, 꼬리 아랫면이 노즐이다. 공기와의 마찰로 1000 °C 넘게 달아오르는 앞전에는 내열 탄소 복합재를 쓴다.");
    // 덮개 (카울): 흐름 길의 아래쪽 벽
    const cowlY = yD - 1.6, cowlLip = -9;
    const cowlBack = MeshBuilder.CreateBox("cowl", { width: xE + 4 - cowlLip, height: 0.5, depth: W }, scene); cowlBack.position.set((cowlLip + xE + 4) / 2, cowlY - 0.25, 0); cowlBack.material = tile;
    const cowlFront = MeshBuilder.CreateBox("cowlCut", { width: xE + 4 - cowlLip, height: 0.5, depth: W }, scene); cowlFront.position.copyFrom(cowlBack.position);
    void cowlFront; cowlFront.dispose();
    info(cowlBack, "덮개 (카울)", "흐름 길의 아래쪽 벽. 앞쪽 입술에 램프의 충격파들이 모이도록 위치를 맞춘다.");
    // 옆벽(잘라 보기: 앞쪽 옆벽을 숨김)
    const sideProf: [number, number][] = [[cowlLip, cowlY], [cowlLip, yD + 0.1], [xE + 4, yD + 0.1], [xE + 4, cowlY]];
    const sideB = extrudeY(scene, "sideWall", sideProf, W / 2, W / 2 + 0.3, body); sideB.rotation.x = -Math.PI / 2; sideB.bakeCurrentTransformIntoVertices();
    const sideF = extrudeY(scene, "sideWallCut", sideProf, -W / 2 - 0.3, -W / 2, body); sideF.rotation.x = -Math.PI / 2; sideF.bakeCurrentTransformIntoVertices();
    addShell(ctx, sideB, sideF, M.mat("sideWallMat", { color: "#3a424b", spec: 0.3, double: true }));
    // 연료 분사 기둥 · 불꽃
    const strut = MeshBuilder.CreateBox("h2Strut", { width: 0.8, height: 1.2, depth: 0.25 }, scene); strut.material = M.mat("h2StrutMat", { color: "#c9a43c", metal: true });
    for (const z of [-2.4, 0, 2.4]) strut.thinInstanceAdd(Matrix.Translation(-1.5, yD - 0.8, z));
    info(strut, "수소 분사 기둥", "초음속 흐름 속에 수소를 뿜는 작은 기둥. 뒤에 생기는 소용돌이가 수소와 공기를 빨리 섞는다.");
    const flame = new GlowBlobs(ctx, "scFlame", 120, (q, i) => { q.th = Math.PI / 2; q.x = -1 + (i / 120) * 12; q.r = (Math.random() * 2 - 1) * (W / 2 - 0.4); q.s = 0.9; });
    flame.mesh.rotation.x = 0;
    const fireL = new PointLight("scLight", V3(4, yD - 0.8, 2), scene); fireL.diffuse = Color3.FromHexString("#ffb0ff"); fireL.range = 18;
    // 충격파 면 (2차원 쐐기 충격파: 비스듬한 판)
    const shockMat = new StandardMaterial("scShock", scene); shockMat.disableLighting = true; shockMat.diffuseColor = Color3.Black(); shockMat.emissiveColor = Color3.FromHexString("#bfe6ff"); shockMat.alpha = 0.3; shockMat.backFaceCulling = false; shockMat.disableDepthWrite = true;
    const shocks = [0, 1, 2, 3].map((i) => { const m = MeshBuilder.CreatePlane("shock" + i, { width: 1, height: W }, scene); m.material = shockMat; m.isPickable = false; m.metadata = { noShadow: true, noOcclude: true }; return m; });
    const setShock = (m: typeof shocks[0], x0: number, y0: number, x1: number, y1: number) => { const L = Math.hypot(x1 - x0, y1 - y0); m.scaling.x = L; m.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0); m.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), Math.atan2(y1 - y0, x1 - x0)).multiply(Quaternion.RotationAxis(Vector3.Right(), Math.PI / 2)); };
    // 흐름 (아래쪽 흐름 길을 지나는 알갱이 — 2차원 길: [x, y아래, y위])
    const chan: [number, number, number][] = [[-40, yA - 9, yA - 0.2], [xA, yA - 8, yA - 0.1], [xB, yB - 6, yB - 0.1], [xC, yC - 3.5, yC - 0.1], [cowlLip, cowlY + 0.1, yD - 0.1 + (yC - yD) * 0.1], [xD, cowlY + 0.1, yD - 0.1], [xE, cowlY + 0.1, yD + 0.5], [xE + 4, cowlY + 0.1, yD + 1.2], [xF, cowlY - 3, yF - 0.1], [45, cowlY - 8, yF - 0.5]];
    const flow = new AxialFlow(ctx, "scFlow", chan.map(([x, a, b]) => [x, a, b]), 900, 0.26, { thMin: 0, thMax: 0 });
    // AxialFlow 는 반지름 · 각으로 놓으므로, 각 0 (y 방향) + 반지름 = y 로 쓰고 z 는 따로 흩뿌린다
    const zs = new Float32Array(900).map(() => (Math.random() * 2 - 1) * (W / 2 - 0.3));
    const plumeM = new StandardMaterial("scPlume", scene); plumeM.disableLighting = true; plumeM.diffuseColor = Color3.Black(); plumeM.emissiveColor = Color3.FromHexString("#c79bff"); plumeM.alpha = 0.25; plumeM.backFaceCulling = false; plumeM.disableDepthWrite = true;
    const plumeP = MeshBuilder.CreatePlane("scPlumePlane", { width: 1, height: W }, scene); plumeP.material = plumeM; plumeP.isPickable = false; plumeP.metadata = { noShadow: true, noOcclude: true };
    const helpers: AbstractMesh[] = [flow.mesh, ...shocks];
    const XS: Record<string, number> = { "0": -36, "3": xD, "4": xE + 3, "9": xF };
    const bands = [{ x0: xA, x1: cowlLip, name: "램프 (충격파 압축)", col: "rgba(191,230,255,.16)" }, { x0: cowlLip, x1: -2, name: "격리 덕트", col: "rgba(88,182,255,.14)" }, { x0: -2, x1: xE + 4, name: "초음속 연소실", col: "rgba(201,155,255,.18)" }, { x0: xE + 4, x1: xF, name: "확장 노즐 (기체 뒷면)", col: "rgba(201,183,168,.14)" }];
    ctx.label("1차 램프", V3((xA + xB) / 2, (yA + yB) / 2 + 1.4, 0), { maxDist: 200 });
    ctx.label("2·3차 램프", V3((xB + xD) / 2, (yB + yD) / 2 + 1.4, 0), { maxDist: 200 });
    ctx.label("덮개 입술", V3(cowlLip, cowlY - 1.4, 0), { maxDist: 200 });
    ctx.label("수소 분사", V3(-1.5, yD + 1.0, -W / 2), { cls: "val", maxDist: 200 });
    ctx.label("초음속 연소실", V3(4, cowlY - 1.6, 0), { cls: "hot", maxDist: 200 });
    ctx.label("확장 노즐 (기체 꼬리 아랫면)", V3(20, yD + 2, -W / 2), { maxDist: 200 });
    ctx.label("경사 충격파", V3(xA + 4, yA - 3.2, 0), { cls: "cool", maxDist: 200 });
    const tNote = ctx.label("", V3(0, 6.5, 0), { cls: "hot", maxDist: 220 });
    const st = { perf: null as Perf | null, key: "", time: 0, pure: false };
    const recompute = () => {
      const k = `${ctx.num("M0")}|${ctx.num("alt")}|${ctx.num("phi")}`;
      if (k !== st.key || !st.perf) { st.key = k; st.perf = scramjet({ M0: ctx.num("M0"), alt: ctx.num("alt"), phi: ctx.num("phi"), Acap: 0.4, ramps: [R1, R2, R3] }); }
      return st.perf;
    };
    const prof = (p: Perf) => p.stations.map((s) => ({ x: XS[s.id], s })).sort((a, b) => a.x - b.x);
    const sampleAt = (pr: ReturnType<typeof prof>, x: number, f: (s: Perf["stations"][0]) => number) => { if (x <= pr[0].x) return f(pr[0].s); for (let i = 1; i < pr.length; i++) if (x <= pr[i].x) return lerp(f(pr[i - 1].s), f(pr[i].s), (x - pr[i - 1].x) / (pr[i].x - pr[i - 1].x)); return f(pr[pr.length - 1].s); };
    return {
      defaultCam: "side",
      cams: {
        side: { label: "옆 단면", target: [0, -3, 0], alpha: SIDE, beta: 1.5, radius: 78 },
        oblique: { label: "비스듬히 아래에서", target: [0, -3, 0], alpha: SIDE - 0.6, beta: 1.85, radius: 80 },
        inlet: { label: "램프 · 충격파", target: [-16, -2.5, 0], alpha: SIDE - 0.05, beta: 1.5, radius: 34 },
        comb: { label: "초음속 연소실", target: [3, -4, 0], alpha: SIDE - 0.15, beta: 1.42, radius: 22 },
        nozzle: { label: "확장 노즐", target: [22, -2, 0], alpha: SIDE - 0.3, beta: 1.45, radius: 36 },
      },
      setPure(on) { st.pure = on; for (const m of helpers) m.setEnabled(!on); tNote.hidden = on; },
      update(dt) {
        const p = recompute(), M0 = ctx.num("M0");
        st.time += dt;
        const s = 0.05 + 2.2 * Math.pow(ctx.num("spd") / 100, 2);
        const burning = p.ok && ctx.num("phi") > 0.05;
        flame.mesh.setEnabled(burning);
        if (burning) { flame.mat.emissiveColor = Color3.Lerp(Color3.FromHexString("#ff9aff"), Color3.FromHexString("#9fc4ff"), 0.3); flame.update(st.time, 0.5 + 0.5 * clamp(ctx.num("phi"), 0, 1)); }
        // GlowBlobs 는 (x, r cosθ, r sinθ) 로 놓으므로 θ = π/2 → (x, 0, r): 높이를 연소실로 내린다
        flame.mesh.position.y = yD - 0.8;
        fireL.intensity = burning ? 2.2 : 0;
        const hk = clamp((M0 - 3) / 8, 0, 1); tile.emissiveColor.set(0.6 * hk, 0.2 * hk * hk, 0.04 * hk);
        // 충격파 선: 꼭짓점 · 꺾임점에서 덮개 입술 쪽으로
        let ang = 0, x0 = xA, y0 = yA;
        const corners: [number, number][] = [[xA, yA], [xB, yB], [xC, yC]];
        (p.shocks ?? []).slice(0, 3).forEach((sh, i) => {
          ang += [R1, R2, R3][i];
          [x0, y0] = corners[i];
          const dir = -(ang - [R1, R2, R3][i]) - (sh.beta);   // 흐름 방향에서 β 만큼 아래로
          const L = Math.min(40, (y0 - cowlY + 0.2) / Math.max(0.05, -Math.sin(dir)));
          setShock(shocks[i], x0, y0, x0 + L * Math.cos(dir), y0 + L * Math.sin(dir));
          shocks[i].setEnabled(!st.pure);
        });
        for (let i = (p.shocks ?? []).length; i < 3; i++) shocks[i].setEnabled(false);
        setShock(shocks[3], cowlLip, cowlY, cowlLip + 4, yD - 0.1); shocks[3].setEnabled(!st.pure);
        shockMat.alpha = 0.22 + 0.15 * clamp((M0 - 4) / 6, 0, 1);
        tNote.set(p.note); tNote.hidden = st.pure || !p.note;
        // 배기
        const L = 16 + 14 * clamp(p.V9 / 3000, 0, 1);
        plumeP.scaling.set(L, 1, 1); plumeP.position.set(xF + L / 2, (yF + cowlY - 3) / 2 - 1.5, 0); plumeP.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), -0.15).multiply(Quaternion.RotationAxis(Vector3.Right(), Math.PI / 2)); plumeP.setEnabled(burning && !st.pure);
        plumeM.alpha = 0.12 + 0.25 * clamp(ctx.num("phi"), 0, 1);
        if (!st.pure && ctx.val("showFlow")) {
          const pr = prof(p);
          flow.update(dt, (x) => (0.6 + 0.004 * sampleAt(pr, x, (q) => q.V)) * s, (x) => (burning || x < -2 ? tempColor(sampleAt(pr, x, (q) => q.T)) : tempColor(sampleAt(pr, Math.min(x, -2), (q) => q.T))));
          // 2차원 길로 다시 놓기: y = r, z = 미리 정한 값
          const b = (flow as unknown as { buf: Float32Array }).buf;
          for (let i = 0; i < 900; i++) { const o = i * 16; b[o + 14] = zs[i]; }
          flow.mesh.thinInstanceBufferUpdated("matrix");
        }
        flow.mesh.setEnabled(!st.pure && !!ctx.val("showFlow"));
        ctx.audio.update({ roar: burning ? clamp(p.F / 60000, 0.3, 1) : 0.15, pitch: clamp(p.V9 / 3200, 0, 1), whineHz: 80, whine: 0, rumble: burning ? 1 : 0.1 });
      },
      readouts() {
        const p = recompute(), s3 = p.stations.find((q) => q.id === "3")!, s4 = p.stations.find((q) => q.id === "4")!;
        return [
          ["추력", `${(p.F / 1000).toFixed(1)} kN`, p.F > 0 ? "good" : "bad"],
          ["비행 속도", `${p.V0.toFixed(0)} m/s (마하 ${ctx.num("M0").toFixed(1)})`],
          ["충격파 (각)", (p.shocks ?? []).map((q) => `${((q.beta * 180) / Math.PI).toFixed(1)}°`).join(" → ")],
          ["연소실 입구 (여전히 초음속)", `마하 ${s3.M.toFixed(2)} · ${(s3.T - 273).toFixed(0)} °C · 압축 ${p.opr.toFixed(0)} 배`, s3.M > 1 ? "val" : "bad"],
          ["연소실 출구", `마하 ${(p.M4 ?? 0).toFixed(2)} · ${Math.round(s4.T)} K`, (p.M4 ?? 0) < 1.05 ? "bad" : ""],
          ["공기가 연소실을 지나는 시간", `${((12 / 10) / Math.max(1, s3.V) * 1000).toFixed(2)} ms (1000 분의 1 초쯤)`],
          ["배기 속도", `${p.V9.toFixed(0)} m/s`],
          ["수소 소비 · 비추력", `${(p.fuel * 3600).toFixed(0)} kg/h · ${p.isp.toFixed(0)} 초`],
          ["상태", p.note || "정상 작동 (초음속 연소)", p.note ? "warn" : "good"],
        ];
      },
      draw(g, w, h) {
        const p = recompute(), mode = String(ctx.val("graph"));
        if (mode === "ts") drawTS(g, w, h, p); else if (mode === "isp") drawIsp(g, w, h, ctx.num("M0"), p.isp, "스크램제트"); else drawStations(g, w, h, p, XS, bands, [-38, 32]);
      },
    };
  },
};
