/* 대기와 기체 역학: 국제 표준 대기(ISA), 등엔트로피 관계, 수직 · 경사 충격파 */
import { clamp } from "../core/util";

export const R = 287, G_C = 1.4, CP_C = 1005, G_H = 1.33, CP_H = 1150, G0 = 9.81;

/** 고도 h(m) 의 표준 대기: 온도 K, 압력 Pa, 밀도 kg/m³, 소리 빠르기 m/s */
export function isa(h: number) {
  const hh = clamp(h, 0, 40000);
  let T: number, P: number;
  if (hh < 11000) { T = 288.15 - 0.0065 * hh; P = 101325 * Math.pow(T / 288.15, 5.2559); }
  else if (hh < 20000) { T = 216.65; P = 22632 * Math.exp(-(hh - 11000) / 6341.6); }
  else { T = 216.65 + 0.001 * (hh - 20000); P = 5474.9 * Math.pow(T / 216.65, -34.163); }
  const rho = P / (R * T), a = Math.sqrt(G_C * R * T);
  return { T, P, rho, a };
}

/** 정체(전) 온도 · 압력비 */
export const ttRatio = (M: number, g = G_C) => 1 + ((g - 1) / 2) * M * M;
export const ptRatio = (M: number, g = G_C) => Math.pow(ttRatio(M, g), g / (g - 1));

/** 수직 충격파: 뒤의 마하수 · 정압비 · 전압비 · 정온비 */
export function normalShock(M1: number, g = G_C) {
  if (M1 <= 1) return { M2: M1, p21: 1, pt21: 1, T21: 1 };
  const M2 = Math.sqrt((1 + ((g - 1) / 2) * M1 * M1) / (g * M1 * M1 - (g - 1) / 2));
  const p21 = 1 + ((2 * g) / (g + 1)) * (M1 * M1 - 1);
  const T21 = (p21 * (2 + (g - 1) * M1 * M1)) / ((g + 1) * M1 * M1);
  const pt21 = Math.pow(((g + 1) * M1 * M1) / ((g - 1) * M1 * M1 + 2), g / (g - 1)) * Math.pow((g + 1) / (2 * g * M1 * M1 - (g - 1)), 1 / (g - 1));
  return { M2, p21, pt21, T21 };
}

/** 경사 충격파 (쐐기각 δ rad): 충격파 각 β, 뒤 마하수, 정압비, 전압비, 정온비. 붙지 못하면 detached */
export function obliqueShock(M1: number, delta: number, g = G_C) {
  if (M1 <= 1) return { beta: Math.PI / 2, M2: M1, p21: 1, pt21: 1, T21: 1, detached: true };
  const f = (b: number) => Math.tan(delta) - (2 / Math.tan(b)) * ((M1 * M1 * Math.sin(b) ** 2 - 1) / (M1 * M1 * (g + Math.cos(2 * b)) + 2));
  const mu = Math.asin(1 / M1);
  // 약한 해: μ 에서 위로 훑어 처음 부호가 바뀌는 곳
  let lo = mu + 1e-4, hi = lo, found = false;
  for (let b = mu + 1e-4; b < Math.PI / 2; b += 0.002) { if (f(b) < 0 && f(b + 0.002) >= 0 || f(b) > 0 && f(b + 0.002) <= 0) { lo = b; hi = b + 0.002; found = true; break; } }
  if (!found) { const n = normalShock(M1, g); return { beta: Math.PI / 2, ...n, detached: true }; }
  for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (Math.sign(f(m)) === Math.sign(f(lo))) lo = m; else hi = m; }
  const beta = (lo + hi) / 2, M1n = M1 * Math.sin(beta), n = normalShock(M1n, g);
  const M2 = n.M2 / Math.sin(beta - delta);
  return { beta, M2, p21: n.p21, pt21: n.pt21, T21: n.T21, detached: false };
}

/** 등엔트로피 팽창으로 전압 Pt · 전온 Tt 에서 정압 P 까지 낼 수 있는 속도 */
export function expandV(Tt: number, Pt: number, P: number, cp = CP_H, g = G_H, eff = 0.98) {
  if (Pt <= P) return 0;
  return Math.sqrt(2 * cp * Tt * (1 - Math.pow(P / Pt, (g - 1) / g))) * Math.sqrt(eff);
}
