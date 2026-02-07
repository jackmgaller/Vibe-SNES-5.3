import assert from "node:assert/strict";
import { Joypad } from "../js/emu/joypad.js";

function testAutoReadActiveHigh() {
  const joy = new Joypad();
  joy.runAutoRead();
  assert.equal(joy.getAutoLow(), 0x00, "No buttons pressed should read as 0 bits");
  assert.equal(joy.getAutoHigh(), 0x00, "No buttons pressed should read as 0 bits");

  joy.setButton("start", true);
  joy.setButton("a", true);
  joy.runAutoRead();
  assert.equal((joy.getAutoLow() & 0x80) !== 0, true, "A should set JOY1L bit7");
  assert.equal((joy.getAutoHigh() & 0x10) !== 0, true, "Start should set JOY1H bit4");
}

function testSerialReadOrder() {
  const joy = new Joypad();
  joy.setButton("start", true);
  joy.writeStrobe(1);
  joy.writeStrobe(0);

  const b = joy.read4016() & 1;      // B
  const y = joy.read4016() & 1;      // Y
  const select = joy.read4016() & 1; // Select
  const start = joy.read4016() & 1;  // Start

  assert.equal(b, 0);
  assert.equal(y, 0);
  assert.equal(select, 0);
  assert.equal(start, 1, "Serial read should expose pressed Start as a set joy bit");
}

function testNoPhantomPressFromExcessReads() {
  const joy = new Joypad();
  joy.writeStrobe(1);
  joy.writeStrobe(0);

  for (let i = 0; i < 24; i += 1) {
    const bit = joy.read4016() & 1;
    assert.equal(bit, 0, "Unpressed controller should stay clear on serial line");
  }
}

function run() {
  testAutoReadActiveHigh();
  testSerialReadOrder();
  testNoPhantomPressFromExcessReads();
  console.log("Joypad tests passed.");
}

run();
