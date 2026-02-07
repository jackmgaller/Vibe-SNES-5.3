import { SNES } from "./emu/snes.js";
import { toHex } from "./emu/util.js";

const screen = document.getElementById("screen");
const ctx = screen.getContext("2d", { alpha: false });
const status = document.getElementById("status");

const romFile = document.getElementById("romFile");
const romSelect = document.getElementById("romSelect");
const loadSelected = document.getElementById("loadSelected");

const runBtn = document.getElementById("runBtn");
const pauseBtn = document.getElementById("pauseBtn");
const stepBtn = document.getElementById("stepBtn");
const resetBtn = document.getElementById("resetBtn");

const snes = new SNES();

const imageData = ctx.createImageData(256, 224);
const imageU32 = new Uint32Array(imageData.data.buffer);

let running = false;
let rafId = 0;
let statusTimer = 0;
const pressedButtons = new Set();

const keyMap = new Map([
  ["ArrowUp", "up"],
  ["ArrowDown", "down"],
  ["ArrowLeft", "left"],
  ["ArrowRight", "right"],
  ["Enter", "start"],
  ["Shift", "select"],
  ["z", "b"],
  ["x", "a"],
  ["a", "y"],
  ["s", "x"],
  ["q", "l"],
  ["w", "r"],
]);

const codeMap = new Map([
  ["ArrowUp", "up"],
  ["ArrowDown", "down"],
  ["ArrowLeft", "left"],
  ["ArrowRight", "right"],
  ["Enter", "start"],
  ["ShiftLeft", "select"],
  ["ShiftRight", "select"],
  ["KeyZ", "b"],
  ["KeyX", "a"],
  ["KeyA", "y"],
  ["KeyS", "x"],
  ["KeyQ", "l"],
  ["KeyW", "r"],
]);

function resolveButton(event) {
  if (codeMap.has(event.code)) {
    return codeMap.get(event.code);
  }
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return keyMap.get(key);
}

function setButtonPressed(button, pressed) {
  if (!button) {
    return;
  }

  snes.pressButton(button, pressed);
  if (pressed) {
    pressedButtons.add(button);
  } else {
    pressedButtons.delete(button);
  }
}

function releaseAllButtons() {
  for (const button of pressedButtons) {
    snes.pressButton(button, false);
  }
  pressedButtons.clear();
}

function drawFrame(buffer) {
  imageU32.set(buffer);
  ctx.putImageData(imageData, 0, 0);
}

function updateStatus() {
  const st = snes.getStatus();

  if (!st.cartInfo) {
    status.textContent = "No ROM loaded.";
    return;
  }

  status.textContent = [
    `ROM: ${st.cartInfo.fileName}`,
    `Title: ${st.cartInfo.title || "(unknown)"}`,
    `Mapper: ${st.cartInfo.mapper} mapMode=${toHex(st.cartInfo.mapMode, 2)} romType=${toHex(st.cartInfo.romType ?? 0, 2)} score=${st.cartInfo.score}`,
    `Coprocessor: ${st.cartInfo.coprocessor || "Unknown"} (${st.cartInfo.coprocessorSupported ? "supported" : "not supported"})`,
    `ROM bytes: ${st.cartInfo.romBytes}  SRAM bytes: ${st.cartInfo.sramBytes}  CopierHeader: ${st.cartInfo.hasCopierHeader}`,
    `Reset vectors: native=${toHex(st.cartInfo.nativeResetVector, 4)} emu=${toHex(st.cartInfo.emuResetVector, 4)}`,
    (!st.cartInfo.coprocessorSupported ? "WARNING: This ROM needs a cartridge coprocessor that is not implemented yet." : ""),
    "",
    `CPU: PB=${toHex(st.cpu.pb, 2)} PC=${toHex(st.cpu.pc, 4)} A=${toHex(st.cpu.a, 4)} X=${toHex(st.cpu.x, 4)} Y=${toHex(st.cpu.y, 4)}`,
    `P=${toHex(st.cpu.p, 2)} E=${st.cpu.e ? 1 : 0} SP=${toHex(st.cpu.s, 4)} D=${toHex(st.cpu.d, 4)} DB=${toHex(st.cpu.db, 2)}`,
    `Executed: ${st.cpu.executed}  Unimplemented opcodes hit: ${st.cpu.unimplementedOpcodes}`,
    "",
    `Frame: ${st.timing.frame} V=${st.timing.vCounter} H=${st.timing.hCounter} VBlank=${st.timing.vblank ? 1 : 0}`,
    `Input: ${pressedButtons.size ? Array.from(pressedButtons).join(",") : "(none)"}`,
    `Running: ${running ? "yes" : "no"}`,
  ].join("\n");
}

function stepOneFrame() {
  if (!snes.cartridge) {
    return;
  }

  const frame = snes.stepFrame();
  drawFrame(frame);
}

function loop() {
  if (!running) {
    return;
  }

  stepOneFrame();

  const now = performance.now();
  if (now - statusTimer >= 250) {
    updateStatus();
    statusTimer = now;
  }

  rafId = requestAnimationFrame(loop);
}

function start() {
  if (!snes.cartridge || running) {
    return;
  }

  screen.focus();
  running = true;
  rafId = requestAnimationFrame(loop);
  updateStatus();
}

function pause() {
  running = false;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  updateStatus();
}

async function loadRomFromFile(file) {
  const buffer = await file.arrayBuffer();
  const info = await snes.loadRomFromBuffer(buffer, file.name);
  drawFrame(snes.ppu.renderFrame());
  updateStatus();
  return info;
}

async function loadRomFromUrl(url) {
  const info = await snes.loadRomFromUrl(url);
  drawFrame(snes.ppu.renderFrame());
  updateStatus();
  return info;
}

romFile.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) {
    return;
  }

  pause();
  try {
    await loadRomFromFile(file);
    start();
  } catch (err) {
    status.textContent = `Failed to load ROM file: ${err.message}`;
  }
});

loadSelected.addEventListener("click", async () => {
  const selected = romSelect.value;
  if (!selected) {
    return;
  }

  pause();
  try {
    await loadRomFromUrl(selected);
    start();
  } catch (err) {
    status.textContent = `Failed to load selected ROM: ${err.message}\nUse a local HTTP server instead of file:// for fetch.`;
  }
});

runBtn.addEventListener("click", () => start());
pauseBtn.addEventListener("click", () => pause());
stepBtn.addEventListener("click", () => {
  pause();
  stepOneFrame();
  updateStatus();
});

resetBtn.addEventListener("click", () => {
  if (!snes.cartridge) {
    return;
  }

  pause();
  snes.reset();
  drawFrame(snes.ppu.renderFrame());
  updateStatus();
});

screen.tabIndex = 0;
screen.addEventListener("click", () => {
  screen.focus();
});

window.addEventListener("keydown", (event) => {
  const button = resolveButton(event);
  if (!button) {
    return;
  }

  setButtonPressed(button, true);
  event.preventDefault();
  event.stopPropagation();
}, true);

window.addEventListener("keyup", (event) => {
  const button = resolveButton(event);
  if (!button) {
    return;
  }

  setButtonPressed(button, false);
  event.preventDefault();
  event.stopPropagation();
}, true);

window.addEventListener("blur", () => {
  releaseAllButtons();
});

drawFrame(snes.ppu.renderFrame());
updateStatus();
