import assert from "node:assert/strict";
import { APU } from "../js/emu/apu.js";

function runUntil(label, apu, predicate, maxSteps = 200000) {
  for (let i = 0; i < maxSteps; i += 1) {
    if (predicate()) {
      return;
    }
    apu.step(16);
  }
  assert.fail(`Timeout while waiting for: ${label}`);
}

function runBootToReady(apu) {
  runUntil("boot signature AA/BB", apu, () => apu.readPort(0) === 0xAA && apu.readPort(1) === 0xBB);
}

function beginUploadBlock(apu, dest, command, kick) {
  apu.writePort(2, dest & 0xFF);
  apu.writePort(3, (dest >>> 8) & 0xFF);
  apu.writePort(1, command & 0xFF);
  apu.writePort(0, kick & 0xFF);
  runUntil(`upload ack ${kick.toString(16)}`, apu, () => apu.readPort(0) === (kick & 0xFF));
}

function sendUploadBytes(apu, bytes) {
  for (let i = 0; i < bytes.length; i += 1) {
    const index = i & 0xFF;
    apu.writePort(1, bytes[i] & 0xFF);
    apu.writePort(0, index);
    runUntil(`byte ack ${index.toString(16)}`, apu, () => apu.readPort(0) === index);
  }
}

function launchUploadedProgram(apu, entry, lastIndex) {
  let kick = ((lastIndex + 2) | 1) & 0xFF;
  if (kick === 0) {
    kick = 1;
  }
  beginUploadBlock(apu, entry, 0x00, kick);
}

function uploadProgram(apu, addr, bytes) {
  beginUploadBlock(apu, addr, 0x01, 0xCC);
  sendUploadBytes(apu, bytes);
  launchUploadedProgram(apu, addr, bytes.length - 1);
}

function testBootSignature() {
  const apu = new APU();
  runBootToReady(apu);
  assert.equal(apu.readPort(0), 0xAA);
  assert.equal(apu.readPort(1), 0xBB);
}

function testUploadAndExecuteProgram() {
  const apu = new APU();
  runBootToReady(apu);

  // MOV [F4],#5A ; BRA -2
  const program = [0x8F, 0x5A, 0xF4, 0x2F, 0xFE];
  uploadProgram(apu, 0x0300, program);

  runUntil("program writes APUIO0=0x5A", apu, () => apu.readPort(0) === 0x5A);
  assert.equal(apu.readPort(0), 0x5A);
}

function run() {
  testBootSignature();
  testUploadAndExecuteProgram();
  console.log("APU handshake tests passed.");
}

run();
