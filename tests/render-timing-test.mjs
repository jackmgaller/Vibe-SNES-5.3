import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { SNES } from "../js/emu/snes.js";

const FRAMES_PER_SECOND = 60;
const SEC_1_FRAMES = 1 * FRAMES_PER_SECOND;
const SEC_10_FRAMES = 10 * FRAMES_PER_SECOND;

const ROOT = resolve(process.cwd());
const BASELINE_PATH = resolve(ROOT, "tests/render-timing-baselines.json");

const DEFAULT_ROMS = [
  "roms/Super Mario World.smc",
  "roms/Super Mario Kart.sfc",
];

function parseArgs(argv) {
  const args = argv.slice(2);
  const record = args.includes("--record");
  const roms = args.filter((a) => !a.startsWith("--"));
  return { record, roms: roms.length ? roms : DEFAULT_ROMS };
}

function frameHash(frame) {
  const bytes = Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength);
  return createHash("sha256").update(bytes).digest("hex");
}

function frameStats(frame) {
  let nonBlack = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  for (let i = 0; i < frame.length; i += 1) {
    const px = frame[i] >>> 0;
    const r = px & 0xFF;
    const g = (px >>> 8) & 0xFF;
    const b = (px >>> 16) & 0xFF;

    if (r !== 0 || g !== 0 || b !== 0) {
      nonBlack += 1;
    }

    sumR += r;
    sumG += g;
    sumB += b;
  }

  const total = frame.length;
  return {
    nonBlackPixels: nonBlack,
    avgRgb: {
      r: Number((sumR / total).toFixed(3)),
      g: Number((sumG / total).toFixed(3)),
      b: Number((sumB / total).toFixed(3)),
    },
  };
}

function stepFrames(snes, frames) {
  let frame = null;
  for (let i = 0; i < frames; i += 1) {
    frame = snes.stepFrame();
  }
  return frame;
}

function captureSnapshots(snes) {
  // stepFrame returns a reusable framebuffer view; snapshot copies are required.
  const frame1 = stepFrames(snes, SEC_1_FRAMES).slice();
  const frame10 = stepFrames(snes, SEC_10_FRAMES - SEC_1_FRAMES).slice();

  return {
    sec1: {
      hash: frameHash(frame1),
      ...frameStats(frame1),
    },
    sec10: {
      hash: frameHash(frame10),
      ...frameStats(frame10),
    },
  };
}

function loadBaselines() {
  return JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
}

function saveBaselines(doc) {
  writeFileSync(BASELINE_PATH, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
}

function compareSnapshot(actual, expected, label) {
  if (!expected) {
    throw new Error(`${label}: missing baseline snapshot.`);
  }

  if (actual.hash !== expected.hash) {
    throw new Error(
      `${label}: hash mismatch\nexpected ${expected.hash}\nactual   ${actual.hash}\n` +
      `expected nonBlack=${expected.nonBlackPixels}, actual nonBlack=${actual.nonBlackPixels}`
    );
  }
}

async function run() {
  const { record, roms } = parseArgs(process.argv);
  const baselineDoc = loadBaselines();
  baselineDoc.baselines ??= {};

  let hadError = false;

  for (const romPath of roms) {
    const romAbs = resolve(ROOT, romPath);
    const romBuf = readFileSync(romAbs);
    const romArrayBuffer = romBuf.buffer.slice(romBuf.byteOffset, romBuf.byteOffset + romBuf.byteLength);

    const snes = new SNES();
    await snes.loadRomFromBuffer(romArrayBuffer, romPath);

    const snapshots = captureSnapshots(snes);

    console.log(`ROM: ${romPath}`);
    console.log(`  1s  hash=${snapshots.sec1.hash} nonBlack=${snapshots.sec1.nonBlackPixels} avgRGB=${JSON.stringify(snapshots.sec1.avgRgb)}`);
    console.log(`  10s hash=${snapshots.sec10.hash} nonBlack=${snapshots.sec10.nonBlackPixels} avgRGB=${JSON.stringify(snapshots.sec10.avgRgb)}`);

    if (record) {
      baselineDoc.baselines[romPath] = snapshots;
      console.log("  baseline updated");
      continue;
    }

    try {
      const expected = baselineDoc.baselines[romPath];
      if (!expected) {
        throw new Error("missing baseline for ROM");
      }
      compareSnapshot(snapshots.sec1, expected.sec1, `${romPath} @1s`);
      compareSnapshot(snapshots.sec10, expected.sec10, `${romPath} @10s`);
      console.log("  PASS");
    } catch (err) {
      hadError = true;
      console.error(`  FAIL: ${err.message}`);
    }
  }

  if (record) {
    saveBaselines(baselineDoc);
    console.log(`\nRecorded baselines to ${BASELINE_PATH}`);
    return;
  }

  if (hadError) {
    process.exitCode = 1;
  } else {
    console.log("\nAll render timing snapshots matched baselines.");
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
