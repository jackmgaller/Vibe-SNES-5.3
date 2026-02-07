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
  return { bus, joypad };
}

function testAutoJoyUpdatesAllPorts() {
  const { bus, joypad } = makeBus();

  joypad.setButton("start", true);

  // Enable auto-joy read during VBlank.
  bus.write(0x004200, 0x01);
  // Advance to first VBlank line.
  bus.step(341 * 225);

  assert.equal(bus.joyAuto[0], 0x00, "JOY1L should remain zero when only Start is pressed");
  assert.equal((bus.joyAuto[1] & 0x10) !== 0, true, "JOY1H should contain Start bit when pressed");
  for (let i = 2; i < 8; i += 1) {
    assert.equal(bus.joyAuto[i], 0x00, `JOY auto port ${i} should be neutral for unmodeled controllers`);
  }
}

function run() {
  testAutoJoyUpdatesAllPorts();
  console.log("Bus auto-joy tests passed.");
}

run();
