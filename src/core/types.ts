import type { ArcRotateCamera, DirectionalLight, Engine, GlowLayer, HemisphericLight, HighlightLayer, Material, Mesh, Scene, ShadowGenerator } from "@babylonjs/core";
import type { EngineAudio } from "./audio";
import type { Label, LabelOpts, Labels } from "./labels";
import type { Mats } from "./materials";
import type { Vector3 } from "@babylonjs/core";

export type Value = number | string | boolean;

export type Control =
  | { id: string; label: string; min: number; max: number; step?: number; value: number; unit?: string; hint?: string; fmt?: (v: number) => string; type?: "range"; _sync?: (v: number) => void }
  | { id: string; type: "check"; label: string; value: boolean; hint?: string }
  | { id: string; type: "select"; label: string; value: string; options: [string, string][] }
  | { type: "button"; label: string; action: string; cls?: string };

/** 겉면: shell 은 늘 보이는 뒤쪽, cut 은 '잘라 보기'에서 숨기는 앞쪽 */
export interface Shell { shell: Mesh; cut: Mesh; fullMat: Material }

export interface Ctx {
  scene: Scene;
  engine: Engine;
  M: Mats;
  cam: ArcRotateCamera;
  hemi: HemisphericLight;
  sun: DirectionalLight;
  sg: ShadowGenerator;
  glow: GlowLayer;
  hl?: HighlightLayer;
  shells: Shell[];
  values: Record<string, Value>;
  labels: Labels;
  /** 엔진 소리 (폭발음) */
  audio: EngineAudio;
  num(id: string): number;
  val(id: string): Value;
  set(id: string, v: Value): void;
  label(text: string, pos: Vector3, o?: LabelOpts): Label;
}

export interface CamPreset { label: string; target: [number, number, number]; alpha: number; beta: number; radius: number }

export interface ModelApi {
  cams: Record<string, CamPreset>;
  defaultCam?: string;
  graphNote?: string;
  update(dt: number, dtReal: number): void;
  readouts?(): [string, string, string?][];
  draw?(g: CanvasRenderingContext2D, w: number, h: number): void;
  action?(a: string): void;
  /** 0 흡입 · 1 압축 · 2 폭발(팽창) · 3 배기 — 행정 띠에 표시 */
  stroke?(): number;
  /** '작동만 보기': 기체 색·흐름 알갱이 같은 설명용 표시를 감춘다 */
  setPure?(on: boolean): void;
}

export interface Model {
  id: string;
  name: string;
  short: string;
  icon: string;
  sub: string;
  chain: string[];
  controls: Control[];
  explain: string;
  build(ctx: Ctx): ModelApi;
}
