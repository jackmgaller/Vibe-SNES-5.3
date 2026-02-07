import { APU } from "./apu.js";
import { Bus } from "./bus.js";
import { Cartridge } from "./cartridge.js";
import { CPU65C816 } from "./cpu65c816.js";
import { Joypad } from "./joypad.js";
import { PPU } from "./ppu.js";

export class SNES {
  constructor() {
    this.ppu = new PPU();
    this.apu = new APU();
    this.joypad = new Joypad();
    this.bus = new Bus(this.ppu, this.apu, this.joypad);
    this.cpu = new CPU65C816(this.bus);
    this.bus.setCPU(this.cpu);

    this.cartridge = null;
    this.lastFrameBuffer = this.ppu.framebuffer;
  }

  async loadRomFromBuffer(arrayBuffer, name = "ROM") {
    this.cartridge = new Cartridge(arrayBuffer, name);
    this.bus.setCartridge(this.cartridge);
    this.reset();
    return this.cartridge.getInfo();
  }

  async loadRomFromUrl(url) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to load ROM: ${response.status}`);
    }

    const buffer = await response.arrayBuffer();
    return this.loadRomFromBuffer(buffer, url.split("/").pop() || "ROM");
  }

  reset() {
    this.ppu.reset();
    this.apu.reset();
    this.bus.reset();
    this.bus.setCartridge(this.cartridge);
    this.cpu.reset();
    this.bus.setCPU(this.cpu);
  }

  runCpuCycles(cycleBudget) {
    let spent = 0;

    while (spent < cycleBudget) {
      const cycles = this.cpu.step();
      this.bus.step(cycles);
      spent += cycles;
    }
  }

  stepFrame() {
    const startFrame = this.bus.frame;
    let safetyCycles = 0;
    while (this.bus.frame === startFrame) {
      const cycles = this.cpu.step();
      this.bus.step(cycles);
      safetyCycles += cycles;
      if (safetyCycles > 2000000) {
        break;
      }
    }
    this.lastFrameBuffer = this.ppu.renderFrame();
    return this.lastFrameBuffer;
  }

  pressButton(name, pressed) {
    this.joypad.setButton(name, pressed);
  }

  getStatus() {
    const cartInfo = this.cartridge ? this.cartridge.getInfo() : null;
    const cpu = this.cpu.getState();
    const timing = this.bus.getTimingState();

    return {
      cartInfo,
      cpu,
      timing,
    };
  }
}
