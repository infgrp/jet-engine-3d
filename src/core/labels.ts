import { Engine, Matrix, Ray, Scene, TransformNode, Vector3 } from "@babylonjs/core";

export interface LabelOpts { cls?: string; node?: TransformNode; off?: number; maxDist?: number; title?: string }
export interface Label {
  el: HTMLDivElement; line: HTMLDivElement; dot: HTMLDivElement;
  pos: Vector3; node: TransformNode | null; off: number; maxDist: number;
  w: number; h: number; occ: boolean; hidden?: boolean;
  ax?: number; ay?: number; depth?: number;
  set(text: string): void;
}

/** 이름표: 부품에서 비켜 위쪽에 띄우고 가는 지시선으로 가리킨다. 겹치면 위로 밀고, 가려진 부품의 이름표는 감춘다 */
export class Labels {
  items: Label[] = [];
  visible = true;
  private occT = 0;
  constructor(private scene: Scene, private host: HTMLElement) { host.innerHTML = ""; }

  add(text: string, pos: Vector3, o: LabelOpts = {}): Label {
    const el = document.createElement("div");
    el.className = "tag" + (o.cls ? " " + o.cls : "");
    el.textContent = text;
    if (o.title) el.title = o.title;
    const line = document.createElement("div"); line.className = "tag-line";
    const dot = document.createElement("div"); dot.className = "tag-dot";
    this.host.append(line, dot, el);
    const it: Label = {
      el, line, dot, pos, node: o.node ?? null, off: o.off ?? 34, maxDist: o.maxDist ?? 0, w: 0, h: 0, occ: false,
      set: (t: string) => { if (el.textContent !== t) { el.textContent = t; it.w = 0; } },
    };
    this.items.push(it);
    return it;
  }

  update(engine: Engine) {
    const cam = this.scene.activeCamera;
    if (!cam) return;
    const w = engine.getRenderWidth(), h = engine.getRenderHeight();
    const cw = this.host.clientWidth, ch = this.host.clientHeight;
    const vp = cam.viewport.toGlobal(w, h);
    const tm = this.scene.getTransformMatrix();
    const tmp = new Vector3();
    const now = performance.now();
    const doOcc = now - this.occT > 250;
    if (doOcc) this.occT = now;
    const camPos = cam.globalPosition;
    const show = (it: Label, ok: boolean) => { it.el.style.display = it.line.style.display = it.dot.style.display = ok ? "" : "none"; };
    const vis: Label[] = [];
    for (const it of this.items) {
      const wp = it.node ? Vector3.TransformCoordinates(it.pos, it.node.getWorldMatrix()) : it.pos;
      if (doOcc && this.visible) {
        const dir = wp.subtract(camPos), dist = dir.length();
        const ray = new Ray(camPos, dir.scaleInPlace(1 / dist), dist - 0.6);
        const hit = this.scene.pickWithRay(ray, (m) => m.isVisible && m.isEnabled() && m.isPickable && (!m.material || m.material.alpha >= 1) && !(m.metadata && m.metadata.noOcclude), true);
        it.occ = !!(hit && hit.hit);
      }
      Vector3.ProjectToRef(wp, Matrix.IdentityReadOnly, tm, vp, tmp);
      const far = it.maxDist > 0 && Vector3.Distance(camPos, wp) > it.maxDist;
      const ok = this.visible && tmp.z > 0 && tmp.z < 1 && !it.hidden && !it.occ && !far;
      show(it, ok);
      if (!ok) continue;
      it.ax = (tmp.x * cw) / w; it.ay = (tmp.y * ch) / h; it.depth = tmp.z;
      if (it.ax < 0 || it.ax > cw || it.ay < 0 || it.ay > ch) { show(it, false); continue; }
      if (!it.w) { it.w = it.el.offsetWidth; it.h = it.el.offsetHeight; }
      vis.push(it);
    }
    vis.sort((a, b) => (a.depth ?? 0) - (b.depth ?? 0));
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    for (const it of vis) {
      const ax = it.ax!, ay = it.ay!;
      const x = Math.min(Math.max(4, ax - it.w / 2), cw - it.w - 4);
      let y = ay - it.off - it.h;
      for (let k = 0; k < 12; k++) {
        const hit = placed.find((r) => x < r.x + r.w + 4 && x + it.w + 4 > r.x && y < r.y + r.h + 3 && y + it.h + 3 > r.y);
        if (!hit) break;
        y = hit.y - it.h - 4;
      }
      if (y < 2) { show(it, false); continue; }
      placed.push({ x, y, w: it.w, h: it.h });
      it.el.style.transform = `translate(${x}px, ${y}px)`;
      const bx = x + it.w / 2, by = y + it.h;
      const dx = ax - bx, dy = ay - by, len = Math.hypot(dx, dy);
      it.line.style.width = len + "px";
      it.line.style.transform = `translate(${bx}px, ${by}px) rotate(${Math.atan2(dy, dx)}rad)`;
      it.dot.style.transform = `translate(${ax - 3}px, ${ay - 3}px)`;
    }
  }
}
