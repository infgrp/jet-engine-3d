/* 그래프: 엔진 속 위치별 압력 · 온도 · 속도 / T-s 선도 / 엔진 종류별 비추력 비교 */
import { ISP_CURVES, lerpPts, type Perf } from "../jet/cycle";

export function drawStations(g: CanvasRenderingContext2D, w: number, h: number, perf: Perf, xs: Record<string, number>, bands: { x0: number; x1: number; name: string; col: string }[], xr: [number, number]) {
  g.clearRect(0, 0, w, h);
  const L = 34, R = w - 34, T = 16, B = h - 30, X = (x: number) => L + ((x - xr[0]) / (xr[1] - xr[0])) * (R - L);
  g.font = "10px system-ui, sans-serif";
  for (const b of bands) { g.fillStyle = b.col; g.fillRect(X(b.x0), T, X(b.x1) - X(b.x0), B - T); g.fillStyle = "rgba(230,244,255,.75)"; g.textAlign = "center"; g.fillText(b.name, (X(b.x0) + X(b.x1)) / 2, B + 11); }
  const S = perf.stations.filter((s) => xs[s.id] !== undefined && !s.id.startsWith("1") || s.id === "1" && xs["1"] !== undefined).filter((s) => s.id !== "13" && s.id !== "19");
  const pts = S.map((s) => ({ x: xs[s.id], s })).sort((a, b) => a.x - b.x);
  if (pts.length < 2) return;
  const Tmax = Math.max(...pts.map((p) => p.s.T)) * 1.1, Pmax = Math.max(...pts.map((p) => p.s.Pt)) * 1.1, Vmax = Math.max(...pts.map((p) => p.s.V)) * 1.1;
  const line = (f: (s: (typeof pts)[0]["s"]) => number, max: number, col: string) => {
    g.strokeStyle = col; g.lineWidth = 2.2; g.beginPath();
    pts.forEach((p, i) => { const y = B - (f(p.s) / max) * (B - T); i ? g.lineTo(X(p.x), y) : g.moveTo(X(p.x), y); }); g.stroke();
    g.fillStyle = col; pts.forEach((p) => { g.beginPath(); g.arc(X(p.x), B - (f(p.s) / max) * (B - T), 2.6, 0, Math.PI * 2); g.fill(); });
  };
  line((s) => s.Pt, Pmax, "#58b6ff"); line((s) => s.T, Tmax, "#ff8a5a"); line((s) => s.V, Vmax, "#5dff8a");
  g.textAlign = "left"; g.fillStyle = "#58b6ff"; g.fillText(`전압 (최대 ${(Pmax / 1.1 / 1000).toFixed(0)} kPa)`, L, T - 4);
  g.fillStyle = "#ff8a5a"; g.fillText(`온도 (최대 ${(Tmax / 1.1 - 273).toFixed(0)} °C)`, L + 120, T - 4);
  g.fillStyle = "#5dff8a"; g.textAlign = "right"; g.fillText(`속도 (최대 ${(Vmax / 1.1).toFixed(0)} m/s)`, R, T - 4);
  g.textAlign = "center"; g.fillStyle = "rgba(230,244,255,.6)"; g.fillText("앞 (흡입) → 뒤 (배기)", (L + R) / 2, h - 2);
}

export function drawTS(g: CanvasRenderingContext2D, w: number, h: number, perf: Perf) {
  g.clearRect(0, 0, w, h);
  const S = perf.stations.filter((s) => s.id !== "13" && s.id !== "19");
  const L = 40, R = w - 12, T = 16, B = h - 24;
  const smin = Math.min(...S.map((s) => s.s)) - 50, smax = Math.max(...S.map((s) => s.s)) + 50, Tmax = Math.max(...S.map((s) => s.T)) * 1.1, Tmin = Math.min(...S.map((s) => s.T)) * 0.85;
  const X = (s: number) => L + ((s - smin) / (smax - smin)) * (R - L), Y = (t: number) => B - ((t - Tmin) / (Tmax - Tmin)) * (B - T);
  g.strokeStyle = "rgba(255,255,255,.22)"; g.beginPath(); g.moveTo(L, T); g.lineTo(L, B); g.lineTo(R, B); g.stroke();
  g.strokeStyle = "#ffb347"; g.lineWidth = 2.4; g.beginPath(); S.forEach((s, i) => (i ? g.lineTo(X(s.s), Y(s.T)) : g.moveTo(X(s.s), Y(s.T)))); g.lineTo(X(S[0].s), Y(S[0].T)); g.stroke();
  g.font = "10px system-ui, sans-serif"; g.fillStyle = "#e6f6ff"; g.textAlign = "left";
  for (const s of S) { g.beginPath(); g.arc(X(s.s), Y(s.T), 3, 0, Math.PI * 2); g.fill(); g.fillText(s.id, X(s.s) + 5, Y(s.T) - 4); }
  g.fillStyle = "rgba(230,244,255,.75)"; g.fillText("온도 T (K)", L + 4, T - 4); g.textAlign = "right"; g.fillText("엔트로피 s →", R, h - 6);
  g.textAlign = "left"; g.fillText("0→3 압축(위로)  3→4 연소(오른쪽 위)  4→9 팽창(아래로)", L + 4, B - 6);
}

export function drawIsp(g: CanvasRenderingContext2D, w: number, h: number, M: number, isp: number, label: string) {
  g.clearRect(0, 0, w, h);
  const L = 40, R = w - 8, T = 16, B = h - 22, X = (m: number) => L + (m / 15) * (R - L), Y = (v: number) => B - (Math.log10(Math.max(200, v)) - Math.log10(200)) / (Math.log10(8000) - Math.log10(200)) * (B - T);
  g.strokeStyle = "rgba(255,255,255,.22)"; g.beginPath(); g.moveTo(L, T); g.lineTo(L, B); g.lineTo(R, B); g.stroke();
  g.font = "10px system-ui, sans-serif"; g.fillStyle = "rgba(230,244,255,.7)"; g.textAlign = "right";
  for (const v of [300, 1000, 3000, 7000]) { g.fillText(String(v), L - 3, Y(v) + 3); g.strokeStyle = "rgba(255,255,255,.07)"; g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(R, Y(v)); g.stroke(); }
  g.textAlign = "center"; for (let m = 0; m <= 15; m += 3) g.fillText(String(m), X(m), B + 12);
  let ly = T + 2;
  for (const c of ISP_CURVES) {
    g.strokeStyle = c.color; g.lineWidth = 2; g.beginPath();
    const m0 = c.pts[0][0], m1 = c.pts[c.pts.length - 1][0];
    for (let m = m0; m <= m1 + 1e-6; m += 0.05) { const y = Y(lerpPts(c.pts, m)); m === m0 ? g.moveTo(X(m), y) : g.lineTo(X(m), y); }
    g.stroke(); g.fillStyle = c.color; g.textAlign = "right"; g.fillText(c.name, R - 2, ly + 8); ly += 11;
  }
  if (isp > 0) { g.fillStyle = "#ffe14a"; g.strokeStyle = "#000"; g.beginPath(); g.arc(X(M), Y(isp), 5.5, 0, Math.PI * 2); g.fill(); g.stroke(); g.textAlign = "left"; g.fillText(`지금 ${label} ${isp.toFixed(0)} s`, X(M) + 8, Y(isp) - 6); }
  g.fillStyle = "rgba(230,244,255,.75)"; g.textAlign = "left"; g.fillText("비추력 (초, 로그 눈금)", L + 4, T - 4); g.textAlign = "right"; g.fillText("마하수", R, h - 2);
}
