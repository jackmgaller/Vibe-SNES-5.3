import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SNES } from "../js/emu/snes.js";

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
  const romPath = "roms/Super Mario World.smc";
  const rom = readFileSync(romPath);
  const snes = new SNES();

  await snes.loadRomFromBuffer(rom.buffer.slice(rom.byteOffset, rom.byteOffset + rom.byteLength), romPath);

  let frame = null;
  for (let i = 0; i < 300; i += 1) {
    frame = snes.stepFrame();
  }

  const st = snes.getStatus();
  const nonBlack = countNonBlack(frame);

  assert.equal(st.cpu.unimplementedOpcodes, 0, "SMW boot should not hit unimplemented opcodes");
  assert.ok((st.timing.frame >= 299), "SMW boot should advance frames");
  assert.ok((snes.bus.nmitimen & 0x80) !== 0, "SMW should enable VBlank NMI during boot");
  assert.ok((snes.ppu.inidisp & 0x80) === 0, "SMW should leave forced blank after boot phase");
  assert.ok(nonBlack > 1000, "SMW should produce visible pixels after boot");

  console.log(`SMW boot/display test passed. nonBlack=${nonBlack}`);
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
