import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { SNES } from "../js/emu/snes.js";

const ROOT = resolve(process.cwd());
const OUT_DIR = resolve(ROOT, "debug_frames");

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length < 2) {
    throw new Error("Usage: node tests/dump-frames-png.mjs <rom-path> <sec1> [sec2 ...]");
  }
  const romPath = args[0];
  const seconds = args.slice(1).map((s) => {
    const n = Number(s);
    if (!Number.isFinite(n) || n <= 0 || Math.floor(n) !== n) {
      throw new Error(`Invalid second value: ${s}`);
    }
    return n;
  }).sort((a, b) => a - b);
  return { romPath, seconds };
}

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xEDB88320 & mask);
    }
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function u32be(v) {
  return Buffer.from([
    (v >>> 24) & 0xFF,
    (v >>> 16) & 0xFF,
    (v >>> 8) & 0xFF,
    v & 0xFF,
  ]);
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = u32be(data.length);
  const crc = u32be(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function rgba32FrameToPng(frame, width, height) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  let out = 0;

  for (let y = 0; y < height; y += 1) {
    raw[out++] = 0x00; // no filter
    const rowBase = y * width;
    for (let x = 0; x < width; x += 1) {
      const px = frame[rowBase + x] >>> 0;
      raw[out++] = px & 0xFF; // R
      raw[out++] = (px >>> 8) & 0xFF; // G
      raw[out++] = (px >>> 16) & 0xFF; // B
      raw[out++] = (px >>> 24) & 0xFF; // A
    }
  }

  const ihdr = Buffer.concat([
    u32be(width),
    u32be(height),
    Buffer.from([8, 6, 0, 0, 0]), // 8-bit RGBA
  ]);
  const idat = deflateSync(raw);

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", idat),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function countNonBlack(frame) {
  let nonBlack = 0;
  for (let i = 0; i < frame.length; i += 1) {
    if (((frame[i] >>> 0) & 0x00FFFFFF) !== 0) {
      nonBlack += 1;
    }
  }
  return nonBlack;
}

async function run() {
  const { romPath, seconds } = parseArgs(process.argv);
  const romAbs = resolve(ROOT, romPath);
  const rom = readFileSync(romAbs);
  const romArrayBuffer = rom.buffer.slice(rom.byteOffset, rom.byteOffset + rom.byteLength);

  const snes = new SNES();
  await snes.loadRomFromBuffer(romArrayBuffer, romPath);

  mkdirSync(OUT_DIR, { recursive: true });

  const stem = basename(romPath, extname(romPath)).replace(/[^a-zA-Z0-9._-]/g, "_");
  const targetFrames = new Set(seconds.map((s) => s * 60));
  const maxFrame = Math.max(...targetFrames);

  for (let frameNo = 1; frameNo <= maxFrame; frameNo += 1) {
    const frame = snes.stepFrame();
    if (!targetFrames.has(frameNo)) {
      continue;
    }

    const png = rgba32FrameToPng(frame, 256, 224);
    const sec = Math.floor(frameNo / 60);
    const outPath = resolve(OUT_DIR, `${stem}_s${sec}.png`);
    writeFileSync(outPath, png);

    const gm = snes.bus.read(0x0100);
    const nonBlack = countNonBlack(frame);
    console.log(`${outPath}  frame=${frameNo} sec=${sec} gm=${gm.toString(16)} nonBlack=${nonBlack}`);
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
