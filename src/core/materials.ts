import { Color3, Scene, StandardMaterial } from "@babylonjs/core";
import { C3 } from "./util";

export interface MatOpts {
  color?: string;
  metal?: boolean;
  spec?: number;
  power?: number;
  emissive?: string;
  alpha?: number;
  double?: boolean;
  unlit?: boolean;
  unique?: boolean;
}

/** 이름으로 재질을 만들고 같은 이름은 다시 쓴다 (unique 면 늘 새로) */
export function makeMaterials(scene: Scene) {
  const cache = new Map<string, StandardMaterial>();
  const mat = (name: string, o: MatOpts = {}) => {
    const hit = cache.get(name);
    if (hit && !o.unique) return hit;
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = C3(o.color ?? "#9aa4ae");
    m.specularColor = new Color3(1, 1, 1).scale(o.metal ? 0.6 : o.spec ?? 0.12);
    m.specularPower = o.metal ? 56 : o.power ?? 24;
    if (o.emissive) m.emissiveColor = C3(o.emissive);
    if (o.alpha !== undefined && o.alpha < 1) {
      m.alpha = o.alpha; m.backFaceCulling = false; m.separateCullingPass = true; m.twoSidedLighting = true;
    }
    if (o.double) { m.backFaceCulling = false; m.twoSidedLighting = true; }
    if (o.unlit) { m.disableLighting = true; m.diffuseColor = Color3.Black(); m.emissiveColor = C3(o.color ?? "#ffffff"); }
    if (!o.unique) cache.set(name, m);
    return m;
  };
  return {
    mat,
    steel: mat("steel", { color: "#b5bec7", metal: true }),
    darkSteel: mat("darkSteel", { color: "#5d6873", metal: true }),
    forged: mat("forged", { color: "#7f8a95", metal: true }),
    alu: mat("alu", { color: "#c9cfd4", spec: 0.45, power: 40, double: true }),
    iron: mat("iron", { color: "#6f777e", spec: 0.25, double: true }),
    piston: mat("pistonMat", { color: "#d3d8dc", metal: true }),
    brass: mat("brass", { color: "#c9a43c", metal: true }),
    copper: mat("copper", { color: "#c8773a", metal: true }),
    rubber: mat("rubber", { color: "#22262a", spec: 0.1 }),
    ceramic: mat("ceramic", { color: "#f2f0ea", spec: 0.5 }),
    glass: mat("glassCut", { color: "#cfe8ff", alpha: 0.16, spec: 0.9, power: 96 }),
    red: mat("redPaint", { color: "#c0392b", spec: 0.4 }),
    black: mat("blackPaint", { color: "#1b1f24", spec: 0.3 }),
  };
}
export type Mats = ReturnType<typeof makeMaterials>;
