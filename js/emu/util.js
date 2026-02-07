export const SCREEN_WIDTH = 256;
export const SCREEN_HEIGHT = 224;

export function toHex(value, width = 2) {
  return `$${(value >>> 0).toString(16).toUpperCase().padStart(width, "0")}`;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function sign8(v) {
  return (v & 0x80) ? (v - 0x100) : v;
}

export function sign16(v) {
  return (v & 0x8000) ? (v - 0x10000) : v;
}

export function u8(v) {
  return v & 0xFF;
}

export function u16(v) {
  return v & 0xFFFF;
}

export function u24(v) {
  return v & 0xFFFFFF;
}
