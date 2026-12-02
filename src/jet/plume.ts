/* 배기 제트 (부피 렌더링): 상자 하나 속을 광선 진행(ray marching)으로 훑으며 빛을 쌓는다
 *  · 퍼텐셜 코어: 노즐 바로 뒤, 바깥 공기와 아직 섞이지 않은 뜨거운 가스 원뿔
 *  · 혼합층 · 퍼짐: 뒤로 갈수록 바깥 공기를 끌어들여 넓어지고 식는다 (난류 = 흐름 따라 흘러가는 3차원 잡음)
 *  · 충격 다이아몬드: 노즐 출구 압력이 바깥과 다르면 충격파 · 팽창파가 번갈아 반사되어 밝은 마디가 줄지어 생긴다
 *    마디 간격 ≈ 1.3 · 지름 · √(M² − 1)
 *  · 열 아지랑이: 식은 배기(터보팬)는 거의 보이지 않고 흐릿한 일렁임만 */
import { Color3, Constants, Effect, MeshBuilder, ShaderMaterial, Vector3 } from "@babylonjs/core";
import type { Ctx } from "../core/types";

Effect.ShadersStore["jetPlumeVertexShader"] = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vPos;
void main() { vPos = position; gl_Position = worldViewProjection * vec4(position, 1.0); }`;

Effect.ShadersStore["jetPlumeFragmentShader"] = `
precision highp float;
varying vec3 vPos;
uniform vec3 camLocal;
uniform float time, L, R, r0, spread, coreLen, intensity, diamond, cell, speed, flatZ, turb, haze;
uniform vec3 cCore, cHot, cTail;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * noise(p); p = p * 2.07 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s; }
vec2 boxHit(vec3 ro, vec3 rd) {
  vec3 inv = 1.0 / rd, t0 = (vec3(0.0, -0.5, -0.5) - ro) * inv, t1 = (vec3(1.0, 0.5, 0.5) - ro) * inv;
  vec3 a = min(t0, t1), b = max(t0, t1);
  return vec2(max(max(a.x, a.y), a.z), min(min(b.x, b.y), b.z));
}
void main() {
  vec3 ro = camLocal, rd = normalize(vPos - ro);
  vec2 h = boxHit(ro, rd);
  float ta = max(h.x, 0.0), tb = h.y;
  if (tb <= ta) discard;
  const int N = 28;
  float dt = (tb - ta) / float(N);
  vec3 dims = vec3(L, 2.0 * R, 2.0 * R);
  float stepPhys = length(rd * dims) * dt;
  float jit = hash(vec3(gl_FragCoord.xy, fract(time)));
  vec3 col = vec3(0.0);
  for (int i = 0; i < N; i++) {
    vec3 q = (ro + rd * (ta + (float(i) + jit) * dt)) * dims;
    float x = q.x, u = x / L;
    if (x < 0.0) continue;
    float rj = r0 + spread * x;
    float rr = length(vec2(q.y, q.z / flatZ));
    if (rr > rj * 1.9 + 0.3) continue;   // 제트 밖 빈 공간은 잡음 계산을 건너뛴다 (속도)
    // 흐름 따라 흘러가는 난류 (뒤로 갈수록 크고 거칠다)
    float n = fbm(vec3(x * 0.32 - time * speed, q.y * 0.55 + time * 0.3, q.z * 0.55));
    float n2 = noise(vec3(x * 1.1 - time * speed * 2.2, q.y * 1.4, q.z * 1.4));
    float edge = rr / rj + (n - 0.5) * turb * clamp(u * 2.2 + 0.2, 0.0, 1.0);
    float body = exp(-edge * edge * 3.2);
    float hot = exp(-u * 2.6);
    // 퍼텐셜 코어
    float coreR = r0 * max(0.0, 1.0 - x / coreLen);
    float core = (1.0 - smoothstep(coreR * 0.55, coreR + 0.05, rr)) * step(x, coreLen);
    // 충격 다이아몬드 (렌즈 모양의 밝은 마디)
    float cp = fract(x / cell);
    float rD = r0 * 0.62 * (1.0 - 0.55 * u);
    float dmd = exp(-pow((cp - 0.5) / 0.16, 2.0)) * exp(-pow(rr / max(0.05, rD), 2.0) * 2.0) * exp(-x / (cell * 5.5));
    float ring = exp(-pow((cp - 0.5) / 0.05, 2.0)) * exp(-pow((rr - rD * 0.9) / (0.18 * r0), 2.0)) * exp(-x / (cell * 4.0));
    float e = body * (0.18 + 0.82 * hot) * (0.55 + 0.9 * n * (0.7 + 0.6 * n2)) + core * 1.1;
    vec3 c = mix(cTail, cHot, clamp(hot * 1.4 - 0.1, 0.0, 1.0));
    c = mix(c, cCore, clamp(core * 0.55, 0.0, 1.0));
    col += c * e * stepPhys;
    col += vec3(1.0, 0.78, 0.42) * (dmd * 2.4 + ring * 1.2) * diamond * stepPhys;
    // 열 아지랑이: 아주 흐릿한 일렁임
    col += vec3(0.55, 0.6, 0.66) * haze * body * (n2 - 0.35) * stepPhys;
  }
  col = max(col * intensity, 0.0);
  col = col / (1.0 + max(col.r, max(col.g, col.b)) * 0.45);   // 밝아도 색이 하얗게 날아가지 않게 (색 비율 유지)
  gl_FragColor = vec4(col, 1.0);
}`;

export interface PlumeParams {
  intensity: number; diamond: number; cell: number; r0: number; coreLen: number; spread: number;
  cCore: Color3; cHot: Color3; cTail: Color3; speed: number; turb: number; haze: number;
}

export function createPlume(ctx: Ctx, name: string, o: { x0: number; len: number; rMax: number; flatZ?: number; tilt?: number; y?: number }) {
  const { scene } = ctx;
  const box = MeshBuilder.CreateBox(name, { size: 1 }, scene);
  box.position.x = 0.5; box.bakeCurrentTransformIntoVertices();          // 상자: x 0 ~ 1, y · z −0.5 ~ 0.5
  const flatZ = o.flatZ ?? 1;
  box.scaling.set(o.len, 2 * o.rMax, 2 * o.rMax * flatZ);
  box.position.set(o.x0, o.y ?? 0, 0); box.rotation.z = o.tilt ?? 0;
  const mat = new ShaderMaterial(name + "Mat", scene, { vertex: "jetPlume", fragment: "jetPlume" }, {
    attributes: ["position"],
    uniforms: ["worldViewProjection", "camLocal", "time", "L", "R", "r0", "spread", "coreLen", "intensity", "diamond", "cell", "speed", "flatZ", "turb", "haze", "cCore", "cHot", "cTail"],
    needAlphaBlending: true,
  });
  mat.alphaMode = Constants.ALPHA_ADD; mat.disableDepthWrite = true; mat.backFaceCulling = true; mat.cullBackFaces = false;   // 뒷면만 그려 카메라가 안에 있어도 보이게
  box.material = mat; box.isPickable = false; box.alwaysSelectAsActiveMesh = true; box.metadata = { noShadow: true, noOcclude: true };
  ctx.glow.addExcludedMesh(box);
  let t = 0;
  const inv = new Vector3();
  return {
    mesh: box,
    update(dt: number, p: PlumeParams) {
      t += dt;
      box.setEnabled(p.intensity > 0.002);
      if (p.intensity <= 0.002) return;
      const cam = scene.activeCamera!;
      box.computeWorldMatrix(true);
      Vector3.TransformCoordinatesToRef(cam.globalPosition, box.getWorldMatrix().clone().invert(), inv);
      mat.setVector3("camLocal", inv);
      mat.setFloat("time", t); mat.setFloat("L", o.len); mat.setFloat("R", o.rMax); mat.setFloat("flatZ", flatZ);
      mat.setFloat("r0", p.r0); mat.setFloat("spread", p.spread); mat.setFloat("coreLen", p.coreLen); mat.setFloat("intensity", p.intensity);
      mat.setFloat("diamond", p.diamond); mat.setFloat("cell", Math.max(0.5, p.cell)); mat.setFloat("speed", p.speed); mat.setFloat("turb", p.turb); mat.setFloat("haze", p.haze);
      mat.setColor3("cCore", p.cCore); mat.setColor3("cHot", p.cHot); mat.setColor3("cTail", p.cTail);
    },
  };
}

/** 엔진 종류별 배기 모습: T(노즐 출구 정온 K) · 마하수 · 출구 반지름으로 색 · 밝기 · 다이아몬드를 정한다 */
export function makeJet(ctx: Ctx, name: string, x0: number, r0: number, len: number, o: { flatZ?: number; tilt?: number; y?: number } = {}) {
  const P = createPlume(ctx, name, { x0, len, rMax: r0 * 3.2 + len * 0.06, ...o });
  const C = (r: number, g: number, b: number) => new Color3(r, g, b);
  return {
    mesh: P.mesh,
    /** kind: "dry" 터빈 배기 · "ab" 애프터버너 · 램제트 · "h2" 수소 */
    update(dt: number, s: { on: boolean; T: number; M: number; rExit: number; kind: "dry" | "ab" | "h2"; power: number; flowSpeed: number }) {
      if (!s.on) { P.update(dt, { intensity: 0, diamond: 0, cell: 1, r0, coreLen: 1, spread: 0.1, cCore: C(0, 0, 0), cHot: C(0, 0, 0), cTail: C(0, 0, 0), speed: 0, turb: 0, haze: 0 }); return; }
      const sup = s.M > 1.03, cell = sup ? 1.3 * 2 * s.rExit * Math.sqrt(s.M * s.M - 1) : 1;
      const heat = Math.min(1, Math.max(0, (s.T - 650) / 1300));
      let p: PlumeParams;
      if (s.kind === "ab") p = { intensity: 0.11 + 0.08 * s.power, diamond: sup ? 0.6 : 0, cell, r0: s.rExit, coreLen: s.rExit * 6, spread: 0.075, cCore: C(0.45, 0.42, 1.0), cHot: C(1.0, 0.5, 0.1), cTail: C(0.75, 0.13, 0.02), speed: s.flowSpeed, turb: 0.9, haze: 0.2 };
      else if (s.kind === "h2") p = { intensity: 0.12 + 0.1 * s.power, diamond: sup ? 0.5 : 0, cell, r0: s.rExit, coreLen: s.rExit * 5, spread: 0.06, cCore: C(0.55, 0.55, 1.0), cHot: C(0.72, 0.5, 1.0), cTail: C(0.3, 0.2, 0.6), speed: s.flowSpeed, turb: 0.8, haze: 0.3 };
      else p = { intensity: 0.035 + 0.12 * heat * heat * s.power, diamond: sup ? 0.25 * heat : 0, cell, r0: s.rExit, coreLen: s.rExit * 6, spread: 0.08, cCore: C(1.0, 0.75, 0.45), cHot: C(1.0, 0.55, 0.22), cTail: C(0.45, 0.2, 0.08), speed: s.flowSpeed, turb: 1.0, haze: 2.4 };
      P.update(dt, p);
    },
  };
}
