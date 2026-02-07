import { SPC700 } from "./spc700.js";

const IPL_ROM = new Uint8Array([
  0xCD, 0xEF, 0xBD, 0xE8, 0x00, 0xC6, 0x1D, 0xD0,
  0xFC, 0x8F, 0xAA, 0xF4, 0x8F, 0xBB, 0xF5, 0x78,
  0xCC, 0xF4, 0xD0, 0xFB, 0x2F, 0x19, 0xEB, 0xF4,
  0xD0, 0xFC, 0x7E, 0xF4, 0xD0, 0x0B, 0xE4, 0xF5,
  0xCB, 0xF4, 0xD7, 0x00, 0xFC, 0xD0, 0xF3, 0xAB,
  0x01, 0x10, 0xEF, 0x7E, 0xF4, 0x10, 0xEB, 0xBA,
  0xF6, 0xDA, 0x00, 0xBA, 0xF4, 0xC4, 0xF4, 0xDD,
  0x5D, 0xD0, 0xDB, 0x1F, 0x00, 0x00, 0xC0, 0xFF,
]);

function makeTimer(stepCycles) {
  return {
    stepCycles,
    enabled: false,
    target: 0,
    divider: 0,
    out: 0,
    accum: 0,
  };
}

export class APU {
  constructor() {
    this.ram = new Uint8Array(0x10000);
    this.cpuToApu = new Uint8Array(4);
    this.apuToCpu = new Uint8Array(4);
    this.dspRegs = new Uint8Array(0x80);

    this.timer = [
      makeTimer(128),
      makeTimer(128),
      makeTimer(16),
    ];

    this.cpu = new SPC700(this);
    this.reset();
  }

  setSyntheticSpcTestMode(_enabled) {
    // Compatibility no-op: synthetic mode has been replaced by real SPC700 execution.
  }

  reset() {
    this.ram.fill(0x00);
    this.cpuToApu.fill(0x00);
    this.apuToCpu.fill(0x00);
    this.dspRegs.fill(0x00);

    this.testReg = 0x0A;
    this.controlReg = 0xB0;
    this.romEnabled = true;
    this.dspAddr = 0x00;
    this.aux4 = 0xFF;
    this.aux5 = 0xFF;
    this.cycleDebt = 0;

    for (const t of this.timer) {
      t.enabled = false;
      t.target = 0;
      t.divider = 0;
      t.out = 0;
      t.accum = 0;
    }

    this.ram[0x00F0] = this.testReg;
    this.ram[0x00F1] = this.controlReg;
    this.ram[0x00F8] = this.aux4;
    this.ram[0x00F9] = this.aux5;

    this.cpu.reset();
  }

  readPort(index) {
    return this.apuToCpu[index & 3] & 0xFF;
  }

  writePort(index, value) {
    const i = index & 3;
    const v = value & 0xFF;
    this.cpuToApu[i] = v;
    this.ram[0x00F4 + i] = v;
  }

  read(addr) {
    const a = addr & 0xFFFF;

    if (this.romEnabled && a >= 0xFFC0) {
      return IPL_ROM[a - 0xFFC0];
    }

    if (a >= 0x00F0 && a <= 0x00FF) {
      return this.readIo(a);
    }

    return this.ram[a];
  }

  write(addr, value) {
    const a = addr & 0xFFFF;
    const v = value & 0xFF;

    this.ram[a] = v;

    if (a >= 0x00F0 && a <= 0x00FF) {
      this.writeIo(a, v);
    }
  }

  readIo(addr) {
    switch (addr & 0xFF) {
      case 0xF2:
        return this.dspAddr;
      case 0xF3:
        return this.dspRegs[this.dspAddr & 0x7F];
      case 0xF4:
      case 0xF5:
      case 0xF6:
      case 0xF7:
        return this.cpuToApu[addr & 3];
      case 0xF8:
        return this.aux4;
      case 0xF9:
        return this.aux5;
      case 0xFD:
      case 0xFE:
      case 0xFF: {
        const i = (addr & 0xFF) - 0xFD;
        const out = this.timer[i].out & 0x0F;
        this.timer[i].out = 0;
        this.ram[addr & 0xFFFF] = 0;
        return out;
      }
      default:
        return this.ram[addr & 0xFFFF];
    }
  }

  writeIo(addr, value) {
    const reg = addr & 0xFF;
    const v = value & 0xFF;

    switch (reg) {
      case 0xF0:
        this.testReg = v;
        break;

      case 0xF1:
        this.applyControl(v);
        break;

      case 0xF2:
        this.dspAddr = v;
        break;

      case 0xF3:
        this.dspRegs[this.dspAddr & 0x7F] = v;
        break;

      case 0xF4:
      case 0xF5:
      case 0xF6:
      case 0xF7:
        this.apuToCpu[reg & 3] = v;
        break;

      case 0xF8:
        this.aux4 = v;
        break;

      case 0xF9:
        this.aux5 = v;
        break;

      case 0xFA:
      case 0xFB:
      case 0xFC:
        this.timer[reg - 0xFA].target = v;
        break;

      default:
        break;
    }
  }

  applyControl(value) {
    const prev = this.controlReg;
    this.controlReg = value & 0xFF;
    this.romEnabled = (this.controlReg & 0x80) !== 0;

    // Clear input latches from main CPU.
    if ((this.controlReg & 0x10) !== 0) {
      this.cpuToApu[0] = 0;
      this.cpuToApu[1] = 0;
      this.ram[0x00F4] = 0;
      this.ram[0x00F5] = 0;
    }
    if ((this.controlReg & 0x20) !== 0) {
      this.cpuToApu[2] = 0;
      this.cpuToApu[3] = 0;
      this.ram[0x00F6] = 0;
      this.ram[0x00F7] = 0;
    }

    for (let i = 0; i < 3; i += 1) {
      const wasEnabled = ((prev >>> i) & 1) !== 0;
      const nowEnabled = ((this.controlReg >>> i) & 1) !== 0;
      const t = this.timer[i];

      if (!nowEnabled) {
        t.enabled = false;
        t.divider = 0;
        t.out = 0;
      } else {
        if (!wasEnabled) {
          t.divider = 0;
        }
        t.enabled = true;
      }
    }
  }

  stepTimers(cycles) {
    for (const t of this.timer) {
      t.accum += cycles;

      while (t.accum >= t.stepCycles) {
        t.accum -= t.stepCycles;

        if (!t.enabled) {
          continue;
        }

        t.divider = (t.divider + 1) & 0xFF;
        const target = t.target === 0 ? 0x100 : t.target;
        if (t.divider >= target) {
          t.divider = 0;
          t.out = (t.out + 1) & 0x0F;
        }
      }
    }
  }

  step(cycles) {
    this.cycleDebt += cycles;

    let safety = 0;
    while (this.cycleDebt >= 1 && safety < 10000) {
      const spent = Math.max(1, this.cpu.step() | 0);
      this.stepTimers(spent);
      this.cycleDebt -= spent;
      safety += 1;
    }
  }
}
