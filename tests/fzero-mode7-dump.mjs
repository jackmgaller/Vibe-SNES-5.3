import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SNES } from "../js/emu/snes.js";

function parseArgs(argv) {
  const args = argv.slice(2);
  const out = {
    rom: "roms/F-Zero (USA).sfc",
    sec: 3,
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--rom" && i + 1 < args.length) {
      out.rom = args[i + 1];
      i += 1;
      continue;
    }
    if (a === "--sec" && i + 1 < args.length) {
      out.sec = Number(args[i + 1]) | 0;
      i += 1;
      continue;
    }
  }
  return out;
}

function countNonBlack(frame) {
  let nonBlack = 0;
  for (let i = 0; i < frame.length; i += 1) {
    if ((frame[i] & 0x00FFFFFF) !== 0) {
      nonBlack += 1;
    }
  }
  return nonBlack;
}

function lineSummary(ppu, y) {
  const has = ppu.m7LineValid?.[y] ? "1" : "0";
  const a = (ppu.m7LineA?.[y] ?? ppu.m7.a) & 0xFFFF;
  const b = (ppu.m7LineB?.[y] ?? ppu.m7.b) & 0xFFFF;
  const c = (ppu.m7LineC?.[y] ?? ppu.m7.c) & 0xFFFF;
  const d = (ppu.m7LineD?.[y] ?? ppu.m7.d) & 0xFFFF;
  const h = (ppu.m7LineHofs?.[y] ?? ppu.m7.hofs) & 0xFFFF;
  const v = (ppu.m7LineVofs?.[y] ?? ppu.m7.vofs) & 0xFFFF;
  return `y=${y} has=${has} a=${a.toString(16).padStart(4, "0")} b=${b.toString(16).padStart(4, "0")} c=${c.toString(16).padStart(4, "0")} d=${d.toString(16).padStart(4, "0")} hofs=${h.toString(16).padStart(4, "0")} vofs=${v.toString(16).padStart(4, "0")}`;
}

async function run() {
  const { rom, sec } = parseArgs(process.argv);
  const romAbs = resolve(process.cwd(), rom);
  const buf = readFileSync(romAbs);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

  const snes = new SNES();
  await snes.loadRomFromBuffer(ab, rom);

  for (let i = 0; i < sec * 60; i += 1) {
    snes.stepFrame();
  }

  const p = snes.ppu;
  const frame = p.framebuffer;
  const nonBlack = countNonBlack(frame);

  console.log(`rom=${rom} sec=${sec} frame=${snes.bus.frame} mode=${p.bgmode & 7} inidisp=${p.inidisp.toString(16).padStart(2, "0")} tm=${p.tm.toString(16).padStart(2, "0")} ts=${p.ts.toString(16).padStart(2, "0")} nonBlack=${nonBlack}`);
  console.log(`m7 sel=${p.m7.sel.toString(16).padStart(2, "0")} a=${(p.m7.a & 0xFFFF).toString(16).padStart(4, "0")} b=${(p.m7.b & 0xFFFF).toString(16).padStart(4, "0")} c=${(p.m7.c & 0xFFFF).toString(16).padStart(4, "0")} d=${(p.m7.d & 0xFFFF).toString(16).padStart(4, "0")} hofs=${(p.m7.hofs & 0xFFFF).toString(16).padStart(4, "0")} vofs=${(p.m7.vofs & 0xFFFF).toString(16).padStart(4, "0")} x=${(p.m7.x & 0xFFFF).toString(16).padStart(4, "0")} y=${(p.m7.y & 0xFFFF).toString(16).padStart(4, "0")}`);

  const rows = [0, 16, 32, 48, 64, 80, 96, 112, 128, 160, 192, 223];
  for (const y of rows) {
    console.log(lineSummary(p, y));
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
