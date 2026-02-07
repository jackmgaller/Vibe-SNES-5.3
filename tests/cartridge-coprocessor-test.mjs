import assert from "node:assert/strict";
import { Cartridge } from "../js/emu/cartridge.js";

function makeTestRom({ mapMode, romType, title }) {
  const rom = new Uint8Array(0x8000);
  const h = 0x7FC0;

  for (let i = 0; i < Math.min(21, title.length); i += 1) {
    rom[h + i] = title.charCodeAt(i) & 0x7F;
  }

  rom[h + 0x15] = mapMode & 0xFF;
  rom[h + 0x16] = romType & 0xFF;
  rom[h + 0x17] = 0x0A;
  rom[h + 0x18] = 0x03;

  // Plausible checksum pair.
  rom[h + 0x1C] = 0xCB;
  rom[h + 0x1D] = 0xED;
  rom[h + 0x1E] = 0x34;
  rom[h + 0x1F] = 0x12;

  // Plausible reset vectors.
  rom[h + 0x3C] = 0x00;
  rom[h + 0x3D] = 0x80;
  rom[h + 0x3E] = 0x00;
  rom[h + 0x3F] = 0x80;

  return rom.buffer;
}

function testNoCoprocessorDetectedAsSupported() {
  const cart = new Cartridge(makeTestRom({
    mapMode: 0x20,
    romType: 0x00,
    title: "TEST NO COPROCESSOR",
  }), "no-coproc.sfc");
  const info = cart.getInfo();

  assert.equal(info.coprocessor, "None");
  assert.equal(info.coprocessorSupported, true);
}

function testDspDetectedAsUnsupported() {
  const cart = new Cartridge(makeTestRom({
    mapMode: 0x20,
    romType: 0x03,
    title: "TEST DSP",
  }), "dsp.sfc");
  const info = cart.getInfo();

  assert.equal(info.coprocessor, "DSP-n");
  assert.equal(info.coprocessorSupported, false);
}

function testSa1DetectedAsUnsupported() {
  const cart = new Cartridge(makeTestRom({
    mapMode: 0x23,
    romType: 0x35,
    title: "TEST SA1",
  }), "sa1.sfc");
  const info = cart.getInfo();

  assert.equal(info.coprocessor, "SA-1");
  assert.equal(info.coprocessorSupported, false);
}

function run() {
  testNoCoprocessorDetectedAsSupported();
  testDspDetectedAsUnsupported();
  testSa1DetectedAsUnsupported();
  console.log("Cartridge coprocessor tests passed.");
}

run();
