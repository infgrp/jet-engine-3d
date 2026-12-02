/* 엔진 사이클 계산: 가스 터빈(터보제트 · 터보팬 · 애프터버너 · 터보프롭) · 램제트 · 스크램제트
 *  역(station) 번호: 0 바깥 공기, 2 팬/압축기 앞, 13 팬 뒤(바이패스), 25 저압 압축기 뒤, 3 고압 압축기 뒤, 4 연소실 뒤,
 *  45 고압 터빈 뒤, 5 저압 터빈 뒤, 7 노즐 앞(애프터버너 뒤), 9 노즐 출구, 19 바이패스 노즐 출구 */
import { clamp, lerp } from "../core/util";
import { CP_C, CP_H, G0, G_C, G_H, expandV, isa, normalShock, obliqueShock, ptRatio, ttRatio } from "./gas";

export interface Station { id: string; name: string; Tt: number; Pt: number; T: number; P: number; V: number; M: number; s: number }
export interface Perf {
  F: number; fuel: number; tsfc: number; isp: number; etaTh: number; etaP: number; eta0: number;
  mdot: number; mdotBypass: number; V0: number; V9: number; V19: number; Fcore: number; Fbypass: number; Fprop: number; shaftKW: number;
  N1: number; N2: number; opr: number; tt4: number; far: number; ok: boolean; note: string; stations: Station[];
  shocks?: { beta: number; M: number }[]; normalShockAt?: number; M4?: number;
}

const HPR = 43e6, HPR_H2 = 120e6;

/** 정압·전압·마하로 역 하나를 만든다 (엔트로피 s = cp ln(T/T0) − R ln(P/P0) 상대값) */
function st(id: string, name: string, Tt: number, Pt: number, M: number, hot: boolean, T0: number, P0: number): Station {
  const g = hot ? G_H : G_C, cp = hot ? CP_H : CP_C;
  const T = Tt / ttRatio(M, g), P = Pt / ptRatio(M, g), V = M * Math.sqrt(g * 287 * T);
  return { id, name, Tt, Pt, T, P, V, M, s: cp * Math.log(T / T0) - 287 * Math.log(P / P0) };
}
const stV = (id: string, name: string, Tt: number, P: number, V: number, hot: boolean, T0: number, P0: number): Station => {
  const cp = hot ? CP_H : CP_C, g = hot ? G_H : G_C, T = Math.max(150, Tt - (V * V) / (2 * cp)), M = V / Math.sqrt(g * 287 * T);
  return { id, name, Tt, Pt: P * ptRatio(M, g), T, P, V, M, s: cp * Math.log(T / T0) - 287 * Math.log(P / P0) };
};

export interface GTSpec {
  opr: number; fpr: number; bpr: number; tt4max: number; mdotSL: number;   // 설계 전체 압력비 · 팬 압력비 · 바이패스비 · 최고 터빈 입구 온도 · 해면 정지 공기 유량(코어+바이패스)
  ab?: boolean; abTt?: number; prop?: { diam: number; effMax: number };       // 애프터버너 · 프로펠러
  mixed?: boolean;                                                           // 바이패스와 코어를 섞어 한 노즐로 (저바이패스)
}

/** 가스 터빈 엔진: throttle 0 (공회전) ~ 1 (최대) */
export function gasTurbine(spec: GTSpec, o: { throttle: number; M0: number; alt: number; ab: boolean }): Perf {
  const a = isa(o.alt), V0 = o.M0 * a.a, T0 = a.T, P0 = a.P;
  const th = clamp(o.throttle, 0, 1);
  const n2 = 0.6 + 0.4 * th, n1 = Math.pow(n2, 1.4);                         // 고압 · 저압 축 회전 비
  const Tt0 = T0 * ttRatio(o.M0), Pt0 = P0 * ptRatio(o.M0);
  const pid = o.M0 <= 1 ? 0.985 : 0.985 * (1 - 0.075 * Math.pow(o.M0 - 1, 1.35));
  const Tt2 = Tt0, Pt2 = Pt0 * pid;
  const opr = Math.pow(spec.opr, Math.pow(n2, 3)), fpr = spec.bpr > 0 ? Math.pow(spec.fpr, Math.pow(n1, 2.4)) : 1;
  const bpr = spec.bpr * (1 + 0.25 * (1 - n2));
  const etaC = 0.87, etaF = 0.9, etaT = 0.9, etaB = 0.99;
  const Tt13 = Tt2 * (1 + (Math.pow(fpr, 0.2857) - 1) / etaF), Pt13 = Pt2 * fpr;
  const Pt3 = Pt2 * opr, Tt3 = Tt2 * (1 + (Math.pow(opr, 0.2857) - 1) / etaC);
  const Tt25 = Tt2 * (1 + (Math.pow(Math.pow(opr, 0.3), 0.2857) - 1) / etaC), Pt25 = Pt2 * Math.pow(opr, 0.3);
  const tt4 = 950 + (spec.tt4max - 950) * (0.15 + 0.85 * Math.pow(th, 1.1));
  const far = (CP_H * tt4 - CP_C * Tt3) / (etaB * HPR - CP_H * tt4);
  const Pt4 = Pt3 * 0.95;
  // 공기 유량 (보정 유량 × 압력 · 온도)
  const mTot = spec.mdotSL * Math.pow(n1, 1.6) * (Pt2 / 101325) * Math.sqrt(288.15 / Tt2);
  const mCore = mTot / (1 + bpr), mByp = mTot - mCore;
  // 터빈: 압축기 일 + 팬 일 (+ 프로펠러 축 일)
  const wC = CP_C * (Tt3 - Tt2), wF = bpr * CP_C * (Tt13 - Tt2);
  const Tt45 = tt4 - (CP_C * (Tt3 - Tt25)) / ((1 + far) * CP_H);                  // 고압 터빈은 고압 압축기만
  const Pt45 = Pt4 * Math.pow(1 - (1 - Tt45 / tt4) / etaT, G_H / (G_H - 1));
  let Tt5 = tt4 - (wC + wF) / ((1 + far) * CP_H), shaft = 0;
  if (spec.prop) {                                                               // 터보프롭: 출구 전압을 대기압의 약 1.2 배까지 남기고 나머지를 축 일로
    const Pt5t = Math.max(P0 * 1.2, P0 * ptRatio(Math.min(o.M0, 0.6)) * 1.05);
    const Tt5t = tt4 * (1 - etaT * (1 - Math.pow(Pt5t / Pt4, (G_H - 1) / G_H)));
    shaft = Math.max(0, (1 + far) * CP_H * (tt4 - Tt5t) - wC - wF);
    Tt5 = Tt5t;
  }
  const Pt5 = Pt4 * Math.pow(Math.max(0.01, 1 - (1 - Tt5 / tt4) / etaT), G_H / (G_H - 1));
  let Tt7 = Tt5, Pt7 = Pt5 * 0.98, fab = 0;
  let mixT = Tt7, mixP = Pt7;
  if (spec.mixed && spec.bpr > 0) {                                              // 바이패스와 코어를 섞는다 (질량 가중)
    mixT = (Tt5 * (1 + far) * CP_H + bpr * CP_C * Tt13) / ((1 + far) * CP_H + bpr * CP_C); mixP = (Pt5 * 0.98 + bpr * Pt13 * 0.97) / (1 + bpr);
    Tt7 = mixT; Pt7 = mixP;
  }
  const abOn = !!spec.ab && o.ab;
  if (abOn) { const tab = spec.abTt ?? 2000; const mGas = spec.mixed ? 1 + far + bpr : 1 + far; fab = (mGas * CP_H * (tab - Tt7)) / (0.92 * HPR - CP_H * tab); Tt7 = tab; Pt7 *= 0.94; }
  const V9 = expandV(Tt7, Pt7, P0);
  const V19 = spec.bpr > 0 && !spec.mixed ? expandV(Tt13, Pt13 * 0.98, P0, CP_C, G_C) : 0;
  const mGasCore = spec.mixed ? mCore * (1 + far + bpr) + mCore * fab : mCore * (1 + far + fab);
  const Fcore = mGasCore * V9 - (spec.mixed ? mTot : mCore) * V0;
  const Fbyp = spec.mixed ? 0 : mByp * (V19 - V0);
  let Fprop = 0, shaftKW = 0;
  if (spec.prop) {
    shaftKW = (mCore * shaft) / 1000;
    const P = shaftKW * 1000 * 0.97, A = (Math.PI / 4) * spec.prop.diam ** 2;
    const Fstatic = Math.pow(P * P * 2 * a.rho * A, 1 / 3) * 0.85;               // 운동량 이론 (정지 추력)
    Fprop = V0 < 5 ? Fstatic : Math.min(Fstatic, (spec.prop.effMax * clamp(V0 / 120, 0.3, 1) * P) / V0);
  }
  const F = Fcore + Fbyp + Fprop;
  const fuel = mCore * (far + fab);
  const dKE = 0.5 * (mGasCore * V9 * V9 + (spec.mixed ? 0 : mByp * V19 * V19)) - 0.5 * mTot * V0 * V0 + shaftKW * 1000;
  const Q = fuel * HPR;
  const etaTh = clamp(dKE / Q, 0, 1), etaP = V0 < 1 ? 0 : clamp((F * V0) / Math.max(1, dKE), 0, 1);
  // 역 (속도는 대표 마하수)
  const S: Station[] = [];
  S.push(st("0", "바깥 공기", Tt0, Pt0, o.M0, false, T0, P0));
  S.push(st("2", spec.bpr > 0 ? "팬 앞" : "압축기 앞", Tt2, Pt2, 0.55, false, T0, P0));
  if (spec.bpr > 0) S.push(st("13", "팬 뒤 (바이패스)", Tt13, Pt13, 0.45, false, T0, P0));
  S.push(st("25", "저압 압축 뒤", Tt25, Pt25, 0.45, false, T0, P0));
  S.push(st("3", "고압 압축기 뒤", Tt3, Pt3, 0.28, false, T0, P0));
  S.push(st("4", "연소실 뒤 (터빈 입구)", tt4, Pt4, 0.15, true, T0, P0));
  S.push(st("45", "고압 터빈 뒤", Tt45, Pt45, 0.45, true, T0, P0));
  S.push(st("5", "저압 터빈 뒤", Tt5, Pt5, 0.42, true, T0, P0));
  if (abOn || spec.mixed) S.push(st("7", abOn ? "애프터버너 뒤" : "혼합기 뒤", Tt7, Pt7, 0.3, true, T0, P0));
  S.push(stV("9", "노즐 출구", Tt7, P0, V9, true, T0, P0));
  if (V19 > 0) S.push(stV("19", "바이패스 노즐 출구", Tt13, P0, V19, false, T0, P0));
  const isp = fuel > 0 ? F / (fuel * G0) : 0;
  return {
    F, fuel, tsfc: F > 1 ? (fuel / F) * 1e6 : 0, isp, etaTh, etaP, eta0: etaTh * etaP, mdot: mTot, mdotBypass: mByp, V0, V9, V19, Fcore, Fbypass: Fbyp, Fprop, shaftKW,
    N1: n1, N2: n2, opr, tt4, far, ok: true, note: "", stations: S,
  };
}

/** 램제트: 원뿔 스파이크(반각 δ) 경사 충격파 → 흡입구 목의 수직 충격파 → 아음속 연소 → 수렴-확산 노즐 */
export function ramjet(o: { phi: number; M0: number; alt: number; Acap: number; spike: number }): Perf {
  const a = isa(o.alt), V0 = o.M0 * a.a, T0 = a.T, P0 = a.P;
  const Tt0 = T0 * ttRatio(o.M0), Pt0 = P0 * ptRatio(o.M0);
  let Pt2 = Pt0 * 0.97, beta = Math.PI / 2, M1 = o.M0, Mn = o.M0;
  const shocks: { beta: number; M: number }[] = [];
  if (o.M0 > 1) {
    const ob = obliqueShock(o.M0, o.spike * 0.8);                                 // 원뿔은 같은 각의 쐐기보다 충격파가 약하다
    beta = ob.beta; M1 = ob.M2; shocks.push({ beta, M: o.M0 });
    const ns = normalShock(M1); Mn = ns.M2;
    Pt2 = Pt0 * ob.pt21 * ns.pt21 * 0.96;
  }
  const Tt2 = Tt0;
  const fst = 0.0676, f = clamp(o.phi, 0, 1.2) * fst;
  const Tt4 = Math.min(2500, (CP_C * Tt2 + 0.95 * f * HPR) / ((1 + f) * CP_H));
  const Pt4 = Pt2 * 0.93;
  const V9 = expandV(Tt4, Pt4, P0);
  const mdot = o.M0 > 0.05 ? a.rho * V0 * o.Acap * clamp(0.6 + 0.4 * Math.min(1, o.M0 / 2), 0, 1) : 0;
  const F = mdot * ((1 + f) * V9 - V0) * (o.phi > 0.05 ? 1 : 0) - (o.phi <= 0.05 ? mdot * 0.05 * V0 : 0);
  const fuel = mdot * f;
  const S: Station[] = [
    st("0", "바깥 공기", Tt0, Pt0, o.M0, false, T0, P0),
    st("1", "경사 충격파 뒤", Tt0, Pt0 * (o.M0 > 1 ? obliqueShock(o.M0, o.spike * 0.8).pt21 : 1), M1, false, T0, P0),
    st("2", "수직 충격파 · 디퓨저 뒤", Tt2, Pt2, 0.25, false, T0, P0),
    st("4", "연소실 뒤", Tt4, Pt4, 0.25, true, T0, P0),
    st("8", "노즐 목", Tt4, Pt4 * 0.99, 1.0, true, T0, P0),
    stV("9", "노즐 출구", Tt4, P0, V9, true, T0, P0),
  ];
  const dKE = 0.5 * (mdot * (1 + f) * V9 * V9 - mdot * V0 * V0);
  const etaTh = fuel > 0 ? clamp(dKE / (fuel * HPR), 0, 1) : 0, etaP = dKE > 0 ? clamp((F * V0) / dKE, 0, 1) : 0;
  const ok = o.M0 >= 0.5;
  return {
    F, fuel, tsfc: F > 1 ? (fuel / F) * 1e6 : 0, isp: fuel > 0 && F > 0 ? F / (fuel * G0) : 0, etaTh, etaP, eta0: etaTh * etaP, mdot, mdotBypass: 0, V0, V9, V19: 0,
    Fcore: F, Fbypass: 0, Fprop: 0, shaftKW: 0, N1: 0, N2: 0, opr: Pt2 / Pt0 * ptRatio(o.M0), tt4: Tt4, far: f, ok,
    note: o.M0 < 0.05 ? "멈춰 있으면 공기가 들어오지 않아 추력이 0 — 램제트는 스스로 출발할 수 없다" : !ok ? "너무 느려 램 압축이 약하다 — 추력이 거의 없다" : o.M0 > 5.5 ? "너무 빠르다: 감속하며 온도가 너무 올라 연료를 더 넣을 수 없다 (스크램제트가 필요)" : "",
    stations: S, shocks, normalShockAt: Mn,
  };
}

/** 스크램제트: 두 단 경사(램프) 충격파 + 덮개 충격파로 압축하되 초음속을 유지 → 초음속 수소 연소 → 기체 뒷면 확장 노즐 */
export function scramjet(o: { phi: number; M0: number; alt: number; Acap: number; ramps: [number, number, number] }): Perf {
  const a = isa(o.alt), V0 = o.M0 * a.a, T0 = a.T, P0 = a.P;
  const Tt0 = T0 * ttRatio(o.M0);
  const shocks: { beta: number; M: number }[] = [];
  let M = o.M0, p = P0, T = T0, ptr = 1;
  for (const d of o.ramps) {
    const ob = obliqueShock(M, d);
    shocks.push({ beta: ob.beta, M });
    p *= ob.p21; T *= ob.T21; ptr *= ob.pt21; M = ob.M2;
    if (ob.detached) break;
  }
  const M3 = M, T3 = T, P3 = p;
  const V3 = M3 * Math.sqrt(G_C * 287 * T3);
  // 일정 압력 초음속 연소 (수소): 운동량은 거의 그대로, 전온이 오른다
  const fst = 0.0292, f = clamp(o.phi, 0, 1.5) * fst, cp = 1200;
  const Tt3 = T3 + (V3 * V3) / (2 * cp);
  const Tt4 = (cp * Tt3 + 0.72 * f * HPR_H2) / ((1 + f) * cp);          // 높은 온도에서 분자가 쪼개지며(해리) 열 일부가 묶인다
  // 일정 넓이 관에 열을 넣는 흐름(레일리 흐름): 초음속에서 열을 넣으면 마하수가 1 쪽으로 줄어든다. 더 넣을 수 없으면 열 질식
  const g = 1.3, ray = (m: number) => ((g + 1) * m * m * (2 + (g - 1) * m * m)) / (1 + g * m * m) ** 2;   // T0 / T0*
  const target = ray(M3) * (Tt4 / Tt3) * 0.86;                            // 연소실이 뒤로 갈수록 넓어져 질식을 늦춘다
  let M4 = 1, choke = target >= 1;
  if (!choke) { let lo = 1, hi = M3; for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (ray(m) > target) lo = m; else hi = m; } M4 = (lo + hi) / 2; }
  const T4 = Tt4 / (1 + ((g - 1) / 2) * M4 * M4), V4 = M4 * Math.sqrt(g * 287 * T4);
  const P4 = P3 * 0.92;
  const V9 = Math.sqrt(V4 * V4 + 2 * cp * T4 * (1 - Math.pow(P0 / P4, 0.23)) * 0.96);
  const mdot = a.rho * V0 * o.Acap;
  const F = o.M0 >= 4.5 ? mdot * ((1 + f) * V9 - V0) * (choke ? -0.25 : 1) : 0;   // 언스타트: 충격파가 흡입구 밖으로 밀려나 공기를 못 받고 오히려 큰 저항
  const fuel = mdot * f;
  const S: Station[] = [
    stV("0", "바깥 공기", Tt0, P0, V0, false, T0, P0),
    { ...stV("3", "흡입구 · 격리 덕트 뒤 (초음속)", Tt0, P3, V3, false, T0, P0) },
    stV("4", "연소실 뒤 (여전히 초음속)", Tt4, P4, V4, true, T0, P0),
    stV("9", "확장 노즐 끝", Tt4, P0, V9, true, T0, P0),
  ];
  void ptr;
  const dKE = 0.5 * (mdot * (1 + f) * V9 * V9 - mdot * V0 * V0);
  const etaTh = fuel > 0 ? clamp(dKE / (fuel * HPR_H2), 0, 1) : 0, etaP = dKE > 0 ? clamp((F * V0) / dKE, 0, 1) : 0;
  const ok = o.M0 >= 4.5 && !choke;
  return {
    F, fuel, tsfc: F > 1 ? (fuel / F) * 1e6 : 0, isp: fuel > 0 && F > 0 ? F / (fuel * G0) : 0, etaTh, etaP, eta0: etaTh * etaP, mdot, mdotBypass: 0, V0, V9, V19: 0,
    Fcore: F, Fbypass: 0, Fprop: 0, shaftKW: 0, N1: 0, N2: 0, opr: P3 / P0, tt4: Tt4, far: f, ok,
    note: o.M0 < 4.5 ? "마하 4.5 아래에서는 압축과 연소가 모자라 스크램제트가 작동하지 못한다 — 로켓이나 램제트로 먼저 가속해야 한다" : choke ? "연료가 너무 많아 연소실 흐름이 음속까지 느려졌다(열 질식) — 흡입구로 충격파가 밀려 나간다" : "",
    stations: S, shocks, M4,
  };
}

/** 비추력 비교 곡선 (대표값, 초) */
export const ISP_CURVES: { name: string; color: string; pts: [number, number][] }[] = [
  { name: "터보팬", color: "#5dff8a", pts: [[0, 6500], [0.5, 5600], [0.85, 5000], [1.3, 3200], [1.6, 2000]] },
  { name: "터보제트", color: "#58b6ff", pts: [[0, 3600], [1, 3300], [2, 2800], [3, 1800], [3.4, 1000]] },
  { name: "애프터버너", color: "#ffb347", pts: [[0, 1800], [1, 1700], [2, 1650], [2.6, 1500], [3, 1100]] },
  { name: "램제트", color: "#ff6b5a", pts: [[0.6, 300], [1.5, 1400], [2.5, 1700], [3.5, 1600], [4.5, 1300], [5.5, 800]] },
  { name: "스크램제트 (수소)", color: "#c9a2ff", pts: [[4.5, 2600], [6, 3200], [8, 2600], [10, 2000], [13, 1400], [15, 1000]] },
  { name: "로켓", color: "#e6e6e6", pts: [[0, 420], [15, 450]] },
];
export const lerpPts = (pts: [number, number][], M: number) => { for (let i = 1; i < pts.length; i++) if (M <= pts[i][0]) { const u = (M - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]); return lerp(pts[i - 1][1], pts[i][1], u); } return pts[pts.length - 1][1]; };
