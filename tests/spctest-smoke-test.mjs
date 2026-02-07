import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SNES } from "../js/emu/snes.js";

function read16(bus, addr) {
  return bus.read(addr) | (bus.read((addr + 1) & 0xFFFF) << 8);
}

async function run() {
  const romPath = "test_roms/spctest/spctest.sfc";
  const rom = readFileSync(romPath);
  const romArrayBuffer = rom.buffer.slice(rom.byteOffset, rom.byteOffset + rom.byteLength);

  const snes = new SNES();
  await snes.loadRomFromBuffer(romArrayBuffer, romPath);

  let reachedEnd = false;
  let failInfo = null;

  for (let frame = 1; frame <= 120; frame += 1) {
    snes.stepFrame();
    const p0 = snes.bus.read(0x2140);
    const last = read16(snes.bus, 0x0004);

    if (p0 === 0x03) {
      failInfo = {
        frame,
        last,
        a: snes.bus.read(0x2141),
        x: snes.bus.read(0x2142),
        y: snes.bus.read(0x2143),
      };
      break;
    }

    if (last === 0x0557) {
      reachedEnd = true;
      break;
    }
  }

  assert.equal(failInfo, null, failInfo
    ? `SPC test failed at ${failInfo.last.toString(16)} (A=${failInfo.a.toString(16)}, X=${failInfo.x.toString(16)}, Y=${failInfo.y.toString(16)})`
    : "");
  assert.equal(reachedEnd, true, "SPC smoke test did not reach final test 0x0557 in time");

  console.log("SPC smoke test passed.");
}

run();

