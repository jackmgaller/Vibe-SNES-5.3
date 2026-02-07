import assert from "node:assert/strict";
import { APU } from "../js/emu/apu.js";
import { Bus } from "../js/emu/bus.js";
import { Joypad } from "../js/emu/joypad.js";
import { PPU } from "../js/emu/ppu.js";

function makeBus() {
  const ppu = new PPU();
  const apu = new APU();
  const joypad = new Joypad();
  const bus = new Bus(ppu, apu, joypad);
  bus.reset();
  return { bus, ppu };
}

function testBasicHdmaTransferToPpuPort() {
  const { bus, ppu } = makeBus();

  // Channel 0: 1 register write per HDMA transfer, CPU->PPU, B-bus target 211B (M7A low/high writes).
  bus.write(0x004300, 0x00); // mode 0, direct table
  bus.write(0x004301, 0x1B); // B-bus = 211B
  bus.write(0x004302, 0x00); // table low
  bus.write(0x004303, 0x80); // table high
  bus.write(0x004304, 0x7E); // table bank

  // HDMA table at 7E:8000
  // line count=2 with repeat bit set (0x80) so transfer occurs on both scanlines.
  bus.write(0x7E8000, 0x82);
  bus.write(0x7E8001, 0x12);
  bus.write(0x7E8002, 0x34);
  bus.write(0x7E8003, 0x00);

  bus.write(0x00420C, 0x01); // enable HDMA ch0

  // Start next frame -> HDMA init occurs at frame boundary.
  bus.step(341 * 262);

  // First visible scanline enters HBlank -> transfer first byte.
  bus.step(274);
  assert.equal(ppu.m7.a & 0xFFFF, 0x1200, "First HDMA transfer should write first byte to 211B");

  // Advance one full scanline, then to next HBlank -> second transfer.
  bus.step((341 - 274) + 274);
  assert.equal(ppu.m7.a & 0xFFFF, 0x3412, "Second HDMA transfer should write second byte to 211B");
}

function run() {
  testBasicHdmaTransferToPpuPort();
  console.log("HDMA smoke test passed.");
}

run();
