import { Color3, Vector3 } from "@babylonjs/core";

export const TAU = Math.PI * 2;
export const V3 = (x: number, y: number, z: number) => new Vector3(x, y, z);
export const C3 = (hex: string) => Color3.FromHexString(hex);
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); };
/** 각도(도)를 0 ~ m 범위로 */
export const wrap = (deg: number, m = 720) => ((deg % m) + m) % m;
export const rad = (deg: number) => (deg * Math.PI) / 180;
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
