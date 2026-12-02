import { AbstractMesh, Color3, Mesh, MeshBuilder, Scene, StandardMaterial, Vector3, VertexData, type Material } from "@babylonjs/core";
import type { Ctx } from "./types";
import { TAU, V3 } from "./util";

/** 메시(와 자식)에 설명을 붙인다 — 누르면 오른쪽 '부품 설명'에 나온다 */
export function info(target: AbstractMesh | { getChildMeshes(): AbstractMesh[] }, title: string, text: string) {
  const list: AbstractMesh[] = target instanceof AbstractMesh ? [target, ...target.getChildMeshes()] : target.getChildMeshes();
  for (const m of list) { m.metadata = { ...(m.metadata || {}), info: { title, text } }; m.isPickable = true; }
}

/** 귀 자르기 삼각 분할 (단순 다각형) */
export function earclip(poly: [number, number][]): number[] {
  const n = poly.length, idx = [...Array(n).keys()], out: number[] = [];
  let area = 0;
  for (let i = 0; i < n; i++) { const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % n]; area += x0 * y1 - x1 * y0; }
  const ccw = area > 0;
  const cross = (a: number, b: number, c: number) => { const [ax, ay] = poly[a], [bx, by] = poly[b], [cx, cy] = poly[c]; return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); };
  const inside = (p: number, a: number, b: number, c: number) => {
    const [px, py] = poly[p];
    const s = (i: number, j: number) => { const [ix, iy] = poly[i], [jx, jy] = poly[j]; return (jx - ix) * (py - iy) - (jy - iy) * (px - ix); };
    const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
    return ccw ? d1 >= 0 && d2 >= 0 && d3 >= 0 : d1 <= 0 && d2 <= 0 && d3 <= 0;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      const cr = cross(a, b, c);
      if (ccw ? cr <= 1e-9 : cr >= -1e-9) continue;
      if (idx.some((p) => p !== a && p !== b && p !== c && inside(p, a, b, c))) continue;
      out.push(a, b, c); idx.splice(i, 1); cut = true; break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}

/** xz 평면의 다각형을 y0 ~ y1 로 세워 올린 입체 (옆면 + 위아래 덮개, 한 메시) */
export function extrudeY(scene: Scene, name: string, poly: [number, number][], y0: number, y1: number, mat?: Material) {
  const pos: number[] = [], ind: number[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % n], b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y1, z0);
    ind.push(b, b + 2, b + 1, b, b + 3, b + 2);
  }
  const tri = earclip(poly.map(([x, z]) => [x, z]));
  for (const [yy, up] of [[y0, false], [y1, true]] as [number, boolean][]) {
    const b = pos.length / 3;
    for (const [x, z] of poly) pos.push(x, yy, z);
    for (let k = 0; k < tri.length; k += 3) up ? ind.push(b + tri[k], b + tri[k + 1], b + tri[k + 2]) : ind.push(b + tri[k], b + tri[k + 2], b + tri[k + 1]);
  }
  const m = new Mesh(name, scene), vd = new VertexData(), nr: number[] = [];
  VertexData.ComputeNormals(pos, ind, nr);
  vd.positions = pos; vd.indices = ind; vd.normals = nr; vd.applyToMesh(m);
  if (mat) m.material = mat;
  return m;
}

/** xy 평면의 다각형을 z0 ~ z1 두께로 (옆면 + 앞뒤 덮개) */
export function extrudeZ(scene: Scene, name: string, poly: [number, number][], z0: number, z1: number, mat?: Material) {
  const m = extrudeY(scene, name, poly.map(([x, y]) => [x, -y] as [number, number]), z0, z1, mat);
  // extrudeY 는 (x, 높이, z) — 축을 바꿔 (x, y, z) 로: y ← −z, z ← 높이
  const pos = m.getVerticesData("position")!;
  for (let i = 0; i < pos.length; i += 3) { const h = pos[i + 1], zz = pos[i + 2]; pos[i + 1] = -zz; pos[i + 2] = h; }
  m.setVerticesData("position", pos);
  const ind = m.getIndices()!; const flipped: number[] = [];
  for (let i = 0; i < ind.length; i += 3) flipped.push(ind[i], ind[i + 2], ind[i + 1]);
  m.setIndices(flipped);
  const nr: number[] = []; VertexData.ComputeNormals(pos, flipped, nr); m.setVerticesData("normal", nr);
  return m;
}

/** 가운데에 원통 구멍이 난 사각 덩어리의 뒤쪽 반(z ≥ 0)과 앞쪽 반(z ≤ 0) 다각형.
 *  bores: 구멍 중심 x 들 (반지름 R). 블록 범위 x0~x1, 깊이 d */
export function slabWithBores(x0: number, x1: number, d: number, bores: number[], R: number, front: boolean, seg = 20): [number, number][] {
  const s = front ? -1 : 1;
  const pts: [number, number][] = [[x0, 0]];
  for (const cx of [...bores].sort((a, b) => a - b)) {
    for (let k = 0; k <= seg; k++) { const a = Math.PI - (k / seg) * Math.PI; pts.push([cx + R * Math.cos(a), s * R * Math.sin(a)]); }
  }
  pts.push([x1, 0], [x1, s * d], [x0, s * d]);
  return front ? pts.reverse() : pts;
}

/** 축(y)을 따라 도는 반쪽/전체 관 — arc: 0~1 */
export function tubeY(scene: Scene, name: string, r: number, h: number, arc = 1, mat?: Material, tess = 48) {
  const m = MeshBuilder.CreateCylinder(name, { diameter: 2 * r, height: h, arc, tessellation: tess, enclose: false, sideOrientation: Mesh.DOUBLESIDE, cap: Mesh.NO_CAP }, scene);
  if (mat) m.material = mat;
  return m;
}

/** 둥근 단면 관을 경로를 따라 */
export function pipe(scene: Scene, name: string, path: Vector3[], r: number, mat?: Material, cap = true) {
  const m = MeshBuilder.CreateTube(name, { path, radius: r, tessellation: 24, cap: cap ? Mesh.CAP_ALL : Mesh.NO_CAP, sideOrientation: Mesh.DOUBLESIDE }, scene);
  if (mat) m.material = mat;
  return m;
}

/** 부드러운 곡선 경로 (Catmull-Rom) */
export function spline(pts: Vector3[], n = 8) {
  const out: Vector3[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let k = 0; k < n; k++) out.push(Vector3.CatmullRom(p0, p1, p2, p3, k / n));
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** 원판 둘레를 따라 놓인 점들 (z 축 둘레) */
export const ringPts = (r: number, n: number, z = 0) => [...Array(n + 1).keys()].map((k) => V3(r * Math.cos((k / n) * TAU), r * Math.sin((k / n) * TAU), z));

/** 발광 재질 (색만 바꿔 쓰는 용도) */
export function glowMat(scene: Scene, name: string, hex: string, alpha = 1) {
  const m = new StandardMaterial(name, scene);
  m.disableLighting = true; m.diffuseColor = Color3.Black(); m.emissiveColor = Color3.FromHexString(hex);
  if (alpha < 1) { m.alpha = alpha; m.backFaceCulling = false; }
  return m;
}

/** 등록: 뒤쪽은 늘, 앞쪽(cut)은 '잘라 보기'에서 숨김 */
export function addShell(ctx: Ctx, shell: Mesh, cut: Mesh, mat: Material) {
  shell.material = mat; cut.material = mat; cut.isVisible = false;
  ctx.shells.push({ shell, cut, fullMat: mat });
}
