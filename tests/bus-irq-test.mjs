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
  return bus;
}

function testHIrqEdgeAndTimeupLatch() {
  const bus = makeBus();
  let irqRequests = 0;
  bus.setCPU({
    requestIrq() {
      irqRequests += 1;
    },
  });

  // H-IRQ at hcounter=3.
  bus.write(0x004207, 0x03);
  bus.write(0x004208, 0x00);
  bus.write(0x004200, 0x10);

  bus.step(2);
  assert.equal(irqRequests, 0, "No H-IRQ should trigger before HTIME match");

  bus.step(1);
  assert.equal(irqRequests, 1, "H-IRQ should trigger on HTIME edge");
  assert.equal(bus.timeup, 1, "TIMEUP should latch on H-IRQ");

  // Staying off the edge should not retrigger immediately.
  bus.step(1);
  assert.equal(irqRequests, 1, "H-IRQ should be edge-triggered");

  const first = bus.read(0x004211);
  const second = bus.read(0x004211);
  assert.equal((first & 0x80) !== 0, true, "Reading $4211 should report latched TIMEUP");
  assert.equal((second & 0x80) !== 0, false, "Reading $4211 should clear TIMEUP latch");
}

function testVIrqAtLineStart() {
  const bus = makeBus();
  let irqRequests = 0;
  bus.setCPU({
    requestIrq() {
      irqRequests += 1;
    },
  });

  // V-IRQ at scanline 1.
  bus.write(0x004209, 0x01);
  bus.write(0x00420A, 0x00);
  bus.write(0x004200, 0x20);

  bus.step(341); // advance to v=1, h=0
  assert.equal(irqRequests, 1, "V-IRQ should trigger at start of matching scanline");
  assert.equal(bus.timeup, 1, "TIMEUP should latch on V-IRQ");
}

function run() {
  testHIrqEdgeAndTimeupLatch();
  testVIrqAtLineStart();
  console.log("Bus IRQ tests passed.");
}

run();
