import {
  ArcRotateCamera, Color3, Color4, DirectionalLight, Engine, GlowLayer, HemisphericLight, HighlightLayer, PointerEventTypes,
  SSAO2RenderingPipeline, Scene, ShadowGenerator, Vector3, type AbstractMesh, type Material, type StandardMaterial,
} from "@babylonjs/core";
import { EngineAudio } from "./audio";
import { Labels } from "./labels";
import { makeMaterials } from "./materials";
import type { CamPreset, Ctx, Model, ModelApi, Value } from "./types";
import { $, clamp, lerp } from "./util";

interface CamAnim { from: { t: Vector3; a: number; b: number; r: number }; to: { t: Vector3; a: number; b: number; r: number }; k: number }

const STROKES = ["흡입", "압축", "폭발 (팽창)", "배기"];

export function startApp(models: Model[]) {
  const canvas = $<HTMLCanvasElement>("canvas");
  let engine: Engine;
  try {
    engine = new Engine(canvas, true, { stencil: true, antialias: true }, true);
  } catch {
    $("unavailable").hidden = false;
    $("unavailable").textContent = "이 브라우저에서는 3차원 그래픽(WebGL)을 쓸 수 없습니다.";
    return;
  }
  engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));
  const audio = new EngineAudio();

  const state = {
    model: null as Model | null, scene: null as Scene | null, api: null as ModelApi | null, ctx: null as Ctx | null,
    paused: false, speed: 1, shellMode: "cut", labels: true, pure: false, quality: true, spin: false, camAnim: null as CamAnim | null,
  };

  function baseScene(scene: Scene) {
    scene.clearColor = new Color4(0, 0, 0, 0);
    scene.ambientColor = new Color3(0.25, 0.28, 0.32);
    const cam = new ArcRotateCamera("cam", -Math.PI / 2 - 0.5, 1.1, 60, Vector3.Zero(), scene);
    cam.attachControl(canvas, true);
    cam.wheelDeltaPercentage = 0.02;
    cam.zoomToMouseLocation = true;
    cam.angularSensibilityX = cam.angularSensibilityY = 900;
    cam.useNaturalPinchZoom = true;
    cam.lowerRadiusLimit = 3; cam.upperRadiusLimit = 400;
    cam.lowerBetaLimit = 0.05; cam.upperBetaLimit = Math.PI - 0.05;
    cam.minZ = 0.1; cam.maxZ = 3000;
    cam.panningSensibility = 40;
    cam.inertia = 0.85;
    const hemi = new HemisphericLight("hemi", new Vector3(0.2, 1, -0.3), scene);
    hemi.intensity = 0.7; hemi.groundColor = new Color3(0.3, 0.32, 0.36); hemi.specular = new Color3(0.2, 0.2, 0.2);
    const sun = new DirectionalLight("sun", new Vector3(-0.4, -1, 0.5), scene);
    sun.position = new Vector3(60, 140, -90); sun.intensity = 1.05;
    const sg = new ShadowGenerator(2048, sun);
    sg.usePercentageCloserFiltering = true; sg.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
    sg.bias = 0.0006; sg.normalBias = 0.02;
    const glow = new GlowLayer("glow", scene, { mainTextureSamples: 2, blurKernelSize: 40 });
    glow.intensity = 0.8;
    return { cam, hemi, sun, sg, glow };
  }

  function load(id: string) {
    const model = models.find((p) => p.id === id) ?? models[0];
    state.scene?.dispose();
    $("tags").innerHTML = "";
    const scene = new Scene(engine);
    const base = baseScene(scene);
    const values: Record<string, Value> = {};
    for (const c of model.controls) if ("id" in c) values[c.id] = c.value;
    const ctx: Ctx = {
      scene, engine, M: makeMaterials(scene), shells: [], values, labels: new Labels(scene, $("tags")), audio, ...base,
      num: (k) => Number(values[k]), val: (k) => values[k], set: (k, v) => { values[k] = v; },
      label: (t, p, o) => ctx.labels.add(t, p, o),
    };
    const api = model.build(ctx);
    state.model = model; state.scene = scene; state.api = api; state.ctx = ctx;
    for (const m of scene.meshes) {
      const a = m.material ? m.material.alpha : 1;
      if (m.metadata?.noShadow || a < 1 || !m.isVisible || m.getTotalVertices() === 0) continue;
      base.sg.addShadowCaster(m, false);
      m.receiveShadows = true;
    }
    try {
      const ssao = new SSAO2RenderingPipeline("ssao", scene, { ssaoRatio: 0.6, blurRatio: 0.6 }, [base.cam]);
      ssao.radius = 2.2; ssao.totalStrength = 1.1; ssao.base = 0.12; ssao.samples = 16; ssao.maxZ = 400; ssao.expensiveBlur = true;
      (ctx as Ctx & { ssao?: SSAO2RenderingPipeline }).ssao = ssao;
    } catch { /* 지원하지 않으면 생략 */ }
    scene.imageProcessingConfiguration.contrast = 1.12;
    scene.imageProcessingConfiguration.exposure = 1.05;
    const hl = new HighlightLayer("hl", scene, { isStroke: true, mainTextureRatio: 0.5 });
    hl.innerGlow = false; ctx.hl = hl;
    scene.onPointerObservable.add((pi) => {
      if (pi.type === PointerEventTypes.POINTERDOUBLETAP) {
        const pk = scene.pick(scene.pointerX, scene.pointerY, (m) => m.isPickable && m.isEnabled() && m.isVisible);
        if (pk?.hit && pk.pickedPoint) {
          const cam = scene.activeCamera as ArcRotateCamera;
          state.camAnim = { from: { t: cam.target.clone(), a: cam.alpha, b: cam.beta, r: cam.radius }, to: { t: pk.pickedPoint.clone(), a: cam.alpha, b: cam.beta, r: Math.max(cam.lowerRadiusLimit ?? 3, cam.radius * 0.55) }, k: 0 };
        }
        return;
      }
      if (pi.type !== PointerEventTypes.POINTERTAP) return;
      const pick = scene.pick(scene.pointerX, scene.pointerY, (m) => m.isPickable && m.isEnabled() && m.isVisible && !!m.metadata?.info);
      if (pick?.hit && pick.pickedMesh) showInfo(pick.pickedMesh);
    });
    document.body.dataset.scene = model.id;
    for (const b of document.querySelectorAll<HTMLButtonElement>("#tabs button")) b.setAttribute("aria-selected", String(b.dataset.id === model.id));
    $("p-title").textContent = model.name;
    $("p-sub").textContent = model.sub;
    $("chain").innerHTML = model.chain.map((c, i) => `${i ? '<span class="arrow">→</span>' : ""}<span class="chip">${c}</span>`).join("");
    $("strokes").innerHTML = api.stroke ? STROKES.map((s, k) => `<span data-k="${k}">${k + 1}. ${s}</span>`).join("") : "";
    $("explain").innerHTML = model.explain;
    lastStroke = -1;
    $("info").textContent = "3차원 모형에서 부품을 누르면 여기에 설명이 나옵니다.";
    $("info-title").textContent = "부품 설명";
    drawControls(model, ctx);
    drawCams(api);
    $("shell-mode").hidden = !ctx.shells.length;
    $("graph-note").textContent = api.graphNote ?? "";
    applyShellMode(); applyQuality();
    applyLabels();
    api.setPure?.(state.pure);
    setCam(api.cams[api.defaultCam ?? Object.keys(api.cams)[0]], true);
    if (location.hash.slice(1) !== model.id) history.replaceState(null, "", "#" + model.id);
  }

  let hlTimer = 0;
  function showInfo(mesh: AbstractMesh) {
    const inf = mesh.metadata.info as { title: string; text: string };
    $("info-title").textContent = inf.title;
    $("info").textContent = inf.text;
    const card = $("info-card"); card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash");
    const hl = state.ctx!.hl!;
    hl.removeAllMeshes();
    try { hl.addMesh(mesh as never, Color3.FromHexString("#ffd84a")); } catch { /* 강조할 수 없는 메시 */ }
    clearTimeout(hlTimer);
    hlTimer = window.setTimeout(() => hl.removeAllMeshes(), 2200);
    if (window.matchMedia("(max-width: 900px)").matches) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function drawControls(model: Model, ctx: Ctx) {
    const host = $("controls");
    host.innerHTML = "";
    const syncs = new Map<string, (v: Value) => void>();
    for (const c of model.controls) {
      if (c.type === "button") {
        const b = document.createElement("button");
        b.type = "button"; b.className = "btn" + (c.cls ? " " + c.cls : ""); b.textContent = c.label;
        b.addEventListener("click", () => state.api?.action?.(c.action));
        host.appendChild(b); continue;
      }
      if (c.type === "check") {
        const l = document.createElement("label"); l.className = "check";
        l.innerHTML = `<input type="checkbox" ${c.value ? "checked" : ""}> <span>${c.label}</span>`;
        const inp = l.querySelector("input")!;
        inp.addEventListener("change", () => { ctx.values[c.id] = inp.checked; });
        syncs.set(c.id, (v) => { inp.checked = !!v; });
        if (c.hint) l.title = c.hint;
        host.appendChild(l); continue;
      }
      if (c.type === "select") {
        const l = document.createElement("label"); l.className = "sel";
        l.innerHTML = `<span>${c.label}</span><select>${c.options.map(([v, t]) => `<option value="${v}" ${v === c.value ? "selected" : ""}>${t}</option>`).join("")}</select>`;
        const sel = l.querySelector("select")!;
        sel.addEventListener("change", () => { ctx.values[c.id] = sel.value; });
        syncs.set(c.id, (v) => { sel.value = String(v); });
        host.appendChild(l); continue;
      }
      const row = document.createElement("div"); row.className = "slider";
      const fmt = c.fmt ?? ((v: number) => `${v}${c.unit ?? ""}`);
      row.innerHTML = `<div class="slider-top"><label for="c-${c.id}">${c.label}</label><output id="o-${c.id}">${fmt(c.value)}</output></div>
        <input id="c-${c.id}" type="range" min="${c.min}" max="${c.max}" step="${c.step ?? 1}" value="${c.value}">
        ${c.hint ? `<small>${c.hint}</small>` : ""}`;
      const inp = row.querySelector("input")!, out = row.querySelector("output")!;
      inp.addEventListener("input", () => { ctx.values[c.id] = +inp.value; out.textContent = fmt(+inp.value); });
      syncs.set(c.id, (v) => { inp.value = String(v); out.textContent = fmt(Number(v)); });
      host.appendChild(row);
    }
    ctx.set = (k, v) => { ctx.values[k] = v; syncs.get(k)?.(v); };
  }

  function drawCams(api: ModelApi) {
    const host = $("cams");
    host.innerHTML = "";
    for (const [k, c] of Object.entries(api.cams)) {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = c.label; b.dataset.k = k;
      b.addEventListener("click", () => setCam(c));
      host.appendChild(b);
    }
  }
  function setCam(c: CamPreset, instant = false) {
    const cam = state.scene!.activeCamera as ArcRotateCamera;
    const to = { t: new Vector3(...c.target), a: c.alpha, b: c.beta, r: c.radius };
    if (instant) { cam.target.copyFrom(to.t); cam.alpha = to.a; cam.beta = to.b; cam.radius = to.r; state.camAnim = null; return; }
    let a0 = cam.alpha;
    while (to.a - a0 > Math.PI) a0 += 2 * Math.PI;
    while (a0 - to.a > Math.PI) a0 -= 2 * Math.PI;
    cam.alpha = a0;
    state.camAnim = { from: { t: cam.target.clone(), a: a0, b: cam.beta, r: cam.radius }, to, k: 0 };
  }
  function stepCam(dt: number) {
    const an = state.camAnim;
    if (!an) return;
    an.k = Math.min(1, an.k + dt / 1.4);
    const e = an.k < 0.5 ? 4 * an.k ** 3 : 1 - (-2 * an.k + 2) ** 3 / 2;
    const cam = state.scene!.activeCamera as ArcRotateCamera;
    Vector3.LerpToRef(an.from.t, an.to.t, e, cam.target);
    cam.alpha = lerp(an.from.a, an.to.a, e); cam.beta = lerp(an.from.b, an.to.b, e); cam.radius = lerp(an.from.r, an.to.r, e);
    if (an.k >= 1) state.camAnim = null;
  }
  canvas.addEventListener("pointerdown", () => { state.camAnim = null; });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", () => { state.camAnim = null; }, { passive: true });
  const zoomBy = (f: number) => {
    const cam = state.scene!.activeCamera as ArcRotateCamera;
    state.camAnim = { from: { t: cam.target.clone(), a: cam.alpha, b: cam.beta, r: cam.radius }, to: { t: cam.target.clone(), a: cam.alpha, b: cam.beta, r: clamp(cam.radius * f, cam.lowerRadiusLimit ?? 3, cam.upperRadiusLimit ?? 400) }, k: 0.35 };
  };
  $("zoom-in").addEventListener("click", () => zoomBy(0.7));
  $("zoom-out").addEventListener("click", () => zoomBy(1.4));
  $("spin").addEventListener("click", () => { state.spin = !state.spin; $("spin").setAttribute("aria-pressed", String(state.spin)); });
  const togglePause = () => {
    state.paused = !state.paused;
    $("pause").textContent = state.paused ? "▶ 계속" : "❚❚ 멈춤";
    $("pause").setAttribute("aria-pressed", String(state.paused));
  };
  window.addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement).closest?.("input, select, textarea, button")) return;
    if (e.key === "+" || e.key === "=") zoomBy(0.8);
    else if (e.key === "-") zoomBy(1.25);
    else if (e.key.toLowerCase() === "l") toggleLabels();
    else if (e.key.toLowerCase() === "p") togglePure();
    else if (e.key === "Escape" && state.pure) togglePure();
    else if (e.key === " ") { e.preventDefault(); togglePause(); }
  });

  const glassCache = new WeakMap<Material, Material>();
  function glassOf(mat: Material) {
    let g = glassCache.get(mat);
    if (!g) {
      const c = mat.clone(mat.name + "-see") as StandardMaterial;
      c.alpha = 0.2; c.backFaceCulling = false; c.separateCullingPass = true; c.twoSidedLighting = true; c.specularColor = new Color3(0.9, 0.9, 0.9);
      g = c; glassCache.set(mat, g);
    }
    return g;
  }
  function applyShellMode() {
    const m = state.shellMode;
    for (const s of state.ctx!.shells) {
      if (m === "cut") { s.shell.material = s.fullMat; s.cut.isVisible = false; }
      else if (m === "glass") { const g = glassOf(s.fullMat); s.shell.material = g; s.cut.isVisible = true; s.cut.material = g; }
      else { s.shell.material = s.fullMat; s.cut.isVisible = true; s.cut.material = s.fullMat; }
    }
    for (const b of document.querySelectorAll<HTMLButtonElement>("#shell-mode button")) b.setAttribute("aria-pressed", String(b.dataset.m === m));
  }
  function applyQuality() {
    const ctx = state.ctx!;
    const map = ctx.sg.getShadowMap(); if (map) map.refreshRate = state.quality ? 1 : 0;
    ctx.sun.shadowEnabled = state.quality;
    const ssao = (ctx as Ctx & { ssao?: SSAO2RenderingPipeline }).ssao;
    if (ssao) ssao.totalStrength = state.quality ? 1.1 : 0;
    $<HTMLInputElement>("show-quality").checked = state.quality;
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>("#shell-mode button"))
    b.addEventListener("click", () => { state.shellMode = b.dataset.m!; applyShellMode(); });
  function applyLabels() {
    const b = $("show-labels");
    if (state.ctx) state.ctx.labels.visible = state.labels && !state.pure;
    b.setAttribute("aria-pressed", String(state.labels));
    b.textContent = state.labels ? "🏷 부품 이름 숨기기" : "🏷 부품 이름 보이기";
  }
  function toggleLabels() { state.labels = !state.labels; applyLabels(); }
  function togglePure() {
    state.pure = !state.pure;
    document.body.classList.toggle("pure", state.pure);
    $("pure").setAttribute("aria-pressed", String(state.pure));
    $("pure").textContent = state.pure ? "↩ 설명 보기로" : "🎬 작동만 보기";
    applyLabels();
    state.api?.setPure?.(state.pure);
    setTimeout(() => { engine.resize(); sizeGraph(); }, 60);
  }
  $("show-labels").addEventListener("click", toggleLabels);
  const soundBtn = $("sound");
  soundBtn.addEventListener("click", async () => {
    const on = !audio.enabled;
    soundBtn.setAttribute("aria-pressed", String(on));
    soundBtn.textContent = on ? "🔊 엔진 소리 끄기" : "🔇 엔진 소리 켜기";
    $("vol-wrap").hidden = !on;
    await audio.enable(on);
  });
  $<HTMLInputElement>("vol").addEventListener("input", (e) => audio.setVolume(+(e.target as HTMLInputElement).value));
  $("pure").addEventListener("click", togglePure);
  $<HTMLInputElement>("show-quality").addEventListener("change", (e) => { state.quality = (e.target as HTMLInputElement).checked; applyQuality(); });
  $("pause").addEventListener("click", togglePause);
  $<HTMLInputElement>("speed").addEventListener("input", (e) => {
    const v = +(e.target as HTMLInputElement).value; state.speed = v; $("speed-out").textContent = "×" + v.toFixed(2).replace(/\.?0+$/, "");
  });
  $("fullscreen").addEventListener("click", () => { const el = $("stage"); if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen?.(); });
  document.addEventListener("fullscreenchange", () => setTimeout(() => engine.resize(), 60));

  const tabs = $("tabs");
  for (const p of models) {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.id = p.id; b.setAttribute("role", "tab");
    b.innerHTML = `<span class="ico" aria-hidden="true">${p.icon}</span><span>${p.short}</span>`;
    b.addEventListener("click", () => load(p.id));
    tabs.appendChild(b);
  }
  window.addEventListener("hashchange", () => { const id = location.hash.slice(1); if (state.model && id !== state.model.id && models.some((p) => p.id === id)) load(id); });

  const graph = $<HTMLCanvasElement>("graph");
  const gctx = graph.getContext("2d")!;
  function sizeGraph() {
    const r = graph.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
    graph.width = Math.max(10, Math.round(r.width * d)); graph.height = Math.max(10, Math.round(r.height * d));
    gctx.setTransform(d, 0, 0, d, 0, 0);
  }
  window.addEventListener("resize", () => { engine.resize(); sizeGraph(); });
  sizeGraph();
  let tRead = 0, tGraph = 0, lastStroke = -1;
  const drawReadouts = () => {
    const rows = state.api?.readouts?.() ?? [];
    $("readouts").innerHTML = rows.map(([k, v, cls]) => `<div class="ro${cls ? " " + cls : ""}"><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  };

  const initial = location.hash.slice(1);
  load(models.some((p) => p.id === initial) ? initial : models[0].id);

  engine.runRenderLoop(() => {
    const dtReal = Math.min(0.05, engine.getDeltaTime() / 1000);
    const dt = state.paused ? 0 : dtReal * state.speed;
    stepCam(dtReal);
    const cam = state.scene!.activeCamera as ArcRotateCamera;
    if (state.spin && !state.camAnim) cam.alpha += dtReal * 0.18;
    state.api!.update(dt, dtReal);
    state.scene!.render();
    state.ctx!.labels.update(engine);
    if (state.api!.stroke) {
      const k = state.api!.stroke();
      if (k !== lastStroke) { lastStroke = k; for (const s of document.querySelectorAll<HTMLElement>("#strokes span")) s.classList.toggle("on", Number(s.dataset.k) === k); }
    }
    tRead += dtReal; tGraph += dtReal;
    if (tRead > 0.2) { tRead = 0; drawReadouts(); }
    if (tGraph > 1 / 30) {
      tGraph = 0;
      const r = graph.getBoundingClientRect();
      state.api!.draw?.(gctx, r.width, r.height);
    }
  });
  (window as unknown as { EngineApp: typeof state }).EngineApp = state;
}
