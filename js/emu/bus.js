import { u24 } from "./util.js";

function makeDmaChannel() {
  return {
    dmap: 0xFF,
    bbad: 0xFF,
    a1t: 0xFFFF,
    a1b: 0xFF,
    das: 0xFFFF,
    dasb: 0xFF,
    a2a: 0xFFFF,
    ntrl: 0xFF,
    hdmaActive: false,
    hdmaLineCounter: 0,
    hdmaRepeat: false,
    hdmaDoTransfer: false,
  };
}

export class Bus {
  constructor(ppu, apu, joypad) {
    this.ppu = ppu;
    this.apu = apu;
    this.joypad = joypad;

    this.cartridge = null;
    this.cpu = null;

    this.wram = new Uint8Array(128 * 1024);
    this.openBus = 0x00;

    this.wmadd = 0;

    this.nmitimen = 0x00;
    this.wrio = 0xFF;

    this.wrmpya = 0xFF;
    this.wrmpyb = 0xFF;
    this.rdmpy = 0x0000;

    this.wrdiv = 0xFFFF;
    this.wrdivb = 0xFF;
    this.rddiv = 0x0000;

    this.rdnmi = 0;
    this.timeup = 0;
    this.hvbjoy = 0;

    this.htime = 0;
    this.vtime = 0;

    this.mdmaen = 0;
    this.hdmaen = 0;

    this.joyAuto = new Uint8Array(8);

    this.hCounter = 0;
    this.vCounter = 0;
    this.frame = 0;

    this.dma = Array.from({ length: 8 }, () => makeDmaChannel());
    this.irqMatchPrev = false;
  }

  setCPU(cpu) {
    this.cpu = cpu;
  }

  setCartridge(cartridge) {
    this.cartridge = cartridge;
  }

  reset() {
    this.wram.fill(0);
    this.openBus = 0;
    this.wmadd = 0;

    this.nmitimen = 0;
    this.wrio = 0xFF;

    this.wrmpya = 0xFF;
    this.wrmpyb = 0xFF;
    this.rdmpy = 0;

    this.wrdiv = 0xFFFF;
    this.wrdivb = 0xFF;
    this.rddiv = 0;

    this.rdnmi = 0;
    this.timeup = 0;
    this.hvbjoy = 0;

    this.htime = 0;
    this.vtime = 0;

    this.mdmaen = 0;
    this.hdmaen = 0;

    this.joyAuto.fill(0x00);

    this.hCounter = 0;
    this.vCounter = 0;
    this.frame = 0;

    for (const ch of this.dma) {
      Object.assign(ch, makeDmaChannel());
    }

    this.irqMatchPrev = false;

    if (this.ppu && typeof this.ppu.beginFrameCapture === "function") {
      this.ppu.beginFrameCapture();
    }
  }

  read(addr) {
    const a = u24(addr);
    const bank = (a >>> 16) & 0xFF;
    const ofs = a & 0xFFFF;

    let value = 0xFF;

    if (bank === 0x7E || bank === 0x7F) {
      value = this.wram[((bank - 0x7E) << 16) | ofs];
      this.openBus = value;
      return value;
    }

    const lowBank = (bank <= 0x3F) || (bank >= 0x80 && bank <= 0xBF);
    if (lowBank) {
      if (ofs <= 0x1FFF) {
        value = this.wram[ofs & 0x1FFF];
        this.openBus = value;
        return value;
      }

      if (ofs >= 0x2000 && ofs <= 0x3FFF) {
        value = this.readBbus(0x2100 | (ofs & 0xFF));
        this.openBus = value;
        return value;
      }

      if (ofs >= 0x4000 && ofs <= 0x43FF) {
        value = this.readCpuIo(ofs);
        this.openBus = value;
        return value;
      }
    }

    if (this.cartridge) {
      value = this.cartridge.read(a);
    }

    this.openBus = value;
    return value;
  }

  write(addr, value) {
    const a = u24(addr);
    const bank = (a >>> 16) & 0xFF;
    const ofs = a & 0xFFFF;
    const v = value & 0xFF;

    this.openBus = v;

    if (bank === 0x7E || bank === 0x7F) {
      this.wram[((bank - 0x7E) << 16) | ofs] = v;
      return;
    }

    const lowBank = (bank <= 0x3F) || (bank >= 0x80 && bank <= 0xBF);
    if (lowBank) {
      if (ofs <= 0x1FFF) {
        this.wram[ofs & 0x1FFF] = v;
        return;
      }

      if (ofs >= 0x2000 && ofs <= 0x3FFF) {
        this.writeBbus(0x2100 | (ofs & 0xFF), v);
        return;
      }

      if (ofs >= 0x4000 && ofs <= 0x43FF) {
        this.writeCpuIo(ofs, v);
        return;
      }
    }

    if (this.cartridge) {
      this.cartridge.write(a, v);
    }
  }

  readBbus(port) {
    if (port >= 0x2100 && port <= 0x213F) {
      return this.ppu.readRegister(port);
    }

    if (port >= 0x2140 && port <= 0x217F) {
      return this.apu.readPort(port & 3);
    }

    if (port === 0x2180) {
      const value = this.wram[this.wmadd & 0x1FFFF];
      this.wmadd = (this.wmadd + 1) & 0x1FFFF;
      return value;
    }

    return this.openBus;
  }

  writeBbus(port, value) {
    if (port >= 0x2100 && port <= 0x213F) {
      this.ppu.writeRegister(port, value);
      return;
    }

    if (port >= 0x2140 && port <= 0x217F) {
      this.apu.writePort(port & 3, value);
      return;
    }

    if (port === 0x2180) {
      this.wram[this.wmadd & 0x1FFFF] = value & 0xFF;
      this.wmadd = (this.wmadd + 1) & 0x1FFFF;
      return;
    }

    if (port === 0x2181) {
      this.wmadd = (this.wmadd & 0x1FF00) | (value & 0xFF);
      return;
    }

    if (port === 0x2182) {
      this.wmadd = (this.wmadd & 0x100FF) | ((value & 0xFF) << 8);
      return;
    }

    if (port === 0x2183) {
      this.wmadd = (this.wmadd & 0x0FFFF) | ((value & 1) << 16);
    }
  }

  readCpuIo(ofs) {
    switch (ofs) {
      case 0x4016: return this.joypad.read4016();
      case 0x4017: return this.joypad.read4017();

      case 0x4210: {
        const out = (this.rdnmi ? 0x80 : 0x00) | 0x02;
        this.rdnmi = 0;
        return out;
      }
      case 0x4211: {
        const out = this.timeup ? 0x80 : 0x00;
        this.timeup = 0;
        return out;
      }
      case 0x4212:
        return (this.hvbjoy & 0xC0) | (this.hvbjoy & 0x01);
      case 0x4213:
        return this.wrio;

      case 0x4214: return this.rddiv & 0xFF;
      case 0x4215: return (this.rddiv >>> 8) & 0xFF;
      case 0x4216: return this.rdmpy & 0xFF;
      case 0x4217: return (this.rdmpy >>> 8) & 0xFF;

      case 0x4218: return this.joyAuto[0];
      case 0x4219: return this.joyAuto[1];
      case 0x421A: return this.joyAuto[2];
      case 0x421B: return this.joyAuto[3];
      case 0x421C: return this.joyAuto[4];
      case 0x421D: return this.joyAuto[5];
      case 0x421E: return this.joyAuto[6];
      case 0x421F: return this.joyAuto[7];
      default:
        if (ofs >= 0x4300 && ofs <= 0x437F) {
          return this.readDmaReg(ofs);
        }
        return this.openBus;
    }
  }

  writeCpuIo(ofs, v) {
    switch (ofs) {
      case 0x4016:
        this.joypad.writeStrobe(v);
        break;

      case 0x4200: {
        const prev = this.nmitimen;
        this.nmitimen = v;
        if (((prev & 0x80) === 0) && ((v & 0x80) !== 0) && this.rdnmi && this.cpu) {
          this.cpu.requestNmi();
        }
        break;
      }
      case 0x4201:
        this.wrio = v;
        break;

      case 0x4202:
        this.wrmpya = v;
        break;
      case 0x4203:
        this.wrmpyb = v;
        this.rdmpy = (this.wrmpya * this.wrmpyb) & 0xFFFF;
        break;

      case 0x4204:
        this.wrdiv = (this.wrdiv & 0xFF00) | v;
        break;
      case 0x4205:
        this.wrdiv = (this.wrdiv & 0x00FF) | (v << 8);
        break;
      case 0x4206:
        this.wrdivb = v;
        if (v === 0) {
          this.rddiv = 0xFFFF;
          this.rdmpy = this.wrdiv;
        } else {
          this.rddiv = Math.floor(this.wrdiv / v) & 0xFFFF;
          this.rdmpy = (this.wrdiv % v) & 0xFFFF;
        }
        break;

      case 0x4207:
        this.htime = (this.htime & 0x100) | v;
        break;
      case 0x4208:
        this.htime = (this.htime & 0x0FF) | ((v & 1) << 8);
        break;
      case 0x4209:
        this.vtime = (this.vtime & 0x100) | v;
        break;
      case 0x420A:
        this.vtime = (this.vtime & 0x0FF) | ((v & 1) << 8);
        break;

      case 0x420B:
        this.mdmaen = v;
        this.runDma(v);
        this.mdmaen = 0;
        break;
      case 0x420C:
        this.hdmaen = v;
        break;

      case 0x420D:
        break;

      default:
        if (ofs >= 0x4300 && ofs <= 0x437F) {
          this.writeDmaReg(ofs, v);
        }
        break;
    }
  }
  readDmaReg(ofs) {
    const ch = (ofs >>> 4) & 0x07;
    const reg = ofs & 0x0F;
    const c = this.dma[ch];

    switch (reg) {
      case 0x0: return c.dmap;
      case 0x1: return c.bbad;
      case 0x2: return c.a1t & 0xFF;
      case 0x3: return (c.a1t >>> 8) & 0xFF;
      case 0x4: return c.a1b;
      case 0x5: return c.das & 0xFF;
      case 0x6: return (c.das >>> 8) & 0xFF;
      case 0x7: return c.dasb;
      case 0x8: return c.a2a & 0xFF;
      case 0x9: return (c.a2a >>> 8) & 0xFF;
      case 0xA: return c.ntrl;
      default: return this.openBus;
    }
  }

  writeDmaReg(ofs, v) {
    const ch = (ofs >>> 4) & 0x07;
    const reg = ofs & 0x0F;
    const c = this.dma[ch];

    switch (reg) {
      case 0x0: c.dmap = v; break;
      case 0x1: c.bbad = v; break;
      case 0x2: c.a1t = (c.a1t & 0xFF00) | v; break;
      case 0x3: c.a1t = (c.a1t & 0x00FF) | (v << 8); break;
      case 0x4: c.a1b = v; break;
      case 0x5: c.das = (c.das & 0xFF00) | v; break;
      case 0x6: c.das = (c.das & 0x00FF) | (v << 8); break;
      case 0x7: c.dasb = v; break;
      case 0x8: c.a2a = (c.a2a & 0xFF00) | v; break;
      case 0x9: c.a2a = (c.a2a & 0x00FF) | (v << 8); break;
      case 0xA: c.ntrl = v; break;
      default: break;
    }
  }

  dmaBbusOffset(mode, index) {
    switch (mode & 7) {
      case 0: return 0;
      case 1: return index & 1;
      case 2: return 0;
      case 3: return (index >>> 1) & 1;
      case 4: return index & 3;
      case 5: return index & 1;
      case 6: return 0;
      case 7: return (index >>> 1) & 1;
      default: return 0;
    }
  }

  runDma(mask) {
    for (let ch = 0; ch < 8; ch += 1) {
      if (((mask >>> ch) & 1) === 0) {
        continue;
      }

      const c = this.dma[ch];
      let count = c.das & 0xFFFF;
      if (count === 0) {
        count = 0x10000;
      }

      let aAddr = ((c.a1b & 0xFF) << 16) | (c.a1t & 0xFFFF);
      const direction = (c.dmap & 0x80) !== 0;
      const step = (c.dmap >>> 3) & 0x03;
      const mode = c.dmap & 0x07;
      const bBase = c.bbad & 0xFF;

      for (let i = 0; i < count; i += 1) {
        const bAddr = 0x2100 | ((bBase + this.dmaBbusOffset(mode, i)) & 0xFF);

        if (!direction) {
          const value = this.read(aAddr);
          this.writeBbus(bAddr, value);
        } else {
          const value = this.readBbus(bAddr);
          this.write(aAddr, value);
        }

        if (step === 0) {
          aAddr = u24(aAddr + 1);
        } else if (step === 2) {
          aAddr = u24(aAddr - 1);
        }
      }

      c.a1t = aAddr & 0xFFFF;
      c.a1b = (aAddr >>> 16) & 0xFF;
      c.das = 0;
    }
  }

  hdmaTransferByteCount(mode) {
    switch (mode & 7) {
      case 0: return 1;
      case 1: return 2;
      case 2: return 2;
      case 3: return 4;
      case 4: return 4;
      case 5: return 4;
      case 6: return 2;
      case 7: return 4;
      default: return 1;
    }
  }

  initHdmaChannel(ch) {
    const c = this.dma[ch];
    if (((this.hdmaen >>> ch) & 1) === 0) {
      c.hdmaActive = false;
      c.hdmaLineCounter = 0;
      c.hdmaRepeat = false;
      c.hdmaDoTransfer = false;
      return;
    }

    c.hdmaActive = true;
    c.hdmaLineCounter = 0;
    c.hdmaRepeat = false;
    c.hdmaDoTransfer = false;
    c.a2a = c.a1t & 0xFFFF;

    const tableBase = (c.a1b & 0xFF) << 16;
    const line = this.read(tableBase | c.a2a) & 0xFF;
    c.a2a = (c.a2a + 1) & 0xFFFF;
    c.ntrl = line;

    if (line === 0) {
      c.hdmaActive = false;
      return;
    }

    c.hdmaLineCounter = line & 0x7F;
    if (c.hdmaLineCounter === 0) {
      c.hdmaLineCounter = 0x80;
    }
    c.hdmaRepeat = (line & 0x80) !== 0;
    c.hdmaDoTransfer = true;

    if ((c.dmap & 0x40) !== 0) {
      const lo = this.read(tableBase | c.a2a) & 0xFF;
      c.a2a = (c.a2a + 1) & 0xFFFF;
      const hi = this.read(tableBase | c.a2a) & 0xFF;
      c.a2a = (c.a2a + 1) & 0xFFFF;
      c.das = lo | (hi << 8);
    }
  }

  initHdmaFrame() {
    for (let ch = 0; ch < 8; ch += 1) {
      this.initHdmaChannel(ch);
    }
  }

  hdmaSourceAddress(c) {
    if ((c.dmap & 0x40) !== 0) {
      return ((c.dasb & 0xFF) << 16) | (c.das & 0xFFFF);
    }
    return ((c.a1b & 0xFF) << 16) | (c.a2a & 0xFFFF);
  }

  hdmaAdvanceSource(c) {
    if ((c.dmap & 0x40) !== 0) {
      c.das = (c.das + 1) & 0xFFFF;
    } else {
      c.a2a = (c.a2a + 1) & 0xFFFF;
    }
  }

  hdmaLoadNextBlock(c) {
    const tableBase = (c.a1b & 0xFF) << 16;
    const line = this.read(tableBase | c.a2a) & 0xFF;
    c.a2a = (c.a2a + 1) & 0xFFFF;
    c.ntrl = line;

    if (line === 0) {
      c.hdmaActive = false;
      c.hdmaLineCounter = 0;
      c.hdmaRepeat = false;
      c.hdmaDoTransfer = false;
      return;
    }

    c.hdmaLineCounter = line & 0x7F;
    if (c.hdmaLineCounter === 0) {
      c.hdmaLineCounter = 0x80;
    }
    c.hdmaRepeat = (line & 0x80) !== 0;
    c.hdmaDoTransfer = true;

    if ((c.dmap & 0x40) !== 0) {
      const lo = this.read(tableBase | c.a2a) & 0xFF;
      c.a2a = (c.a2a + 1) & 0xFFFF;
      const hi = this.read(tableBase | c.a2a) & 0xFF;
      c.a2a = (c.a2a + 1) & 0xFFFF;
      c.das = lo | (hi << 8);
    }
  }

  runHdmaScanline() {
    if (this.hdmaen === 0) {
      return;
    }

    for (let ch = 0; ch < 8; ch += 1) {
      if (((this.hdmaen >>> ch) & 1) === 0) {
        continue;
      }

      const c = this.dma[ch];
      if (!c.hdmaActive) {
        continue;
      }

      const mode = c.dmap & 0x07;
      const direction = (c.dmap & 0x80) !== 0;
      const bBase = c.bbad & 0xFF;

      if (c.hdmaDoTransfer) {
        const bytes = this.hdmaTransferByteCount(mode);
        for (let i = 0; i < bytes; i += 1) {
          const bAddr = 0x2100 | ((bBase + this.dmaBbusOffset(mode, i)) & 0xFF);
          const aAddr = this.hdmaSourceAddress(c);
          if (!direction) {
            const value = this.read(aAddr);
            this.writeBbus(bAddr, value);
          } else {
            const value = this.readBbus(bAddr);
            this.write(aAddr, value);
          }
          this.hdmaAdvanceSource(c);
        }
      }

      c.hdmaLineCounter = (c.hdmaLineCounter - 1) & 0x7F;
      if (c.hdmaLineCounter === 0) {
        this.hdmaLoadNextBlock(c);
      } else {
        // NTRL bit7=1 means transfer unit repeats on each scanline in the block.
        c.hdmaDoTransfer = c.hdmaRepeat;
      }
    }
  }

  step(cycles) {
    this.apu.step(cycles);

    for (let i = 0; i < cycles; i += 1) {
      if (this.hCounter === 0 && this.vCounter < 225 && this.ppu && typeof this.ppu.captureScanlineState === "function") {
        this.ppu.captureScanlineState(this.vCounter);
      }

      this.hCounter += 1;

      const isHblank = this.hCounter >= 274;
      const isVblank = this.vCounter >= 225;

      this.hvbjoy = (isVblank ? 0x80 : 0) | (isHblank ? 0x40 : 0);

      // HDMA transfer point (start of HBlank for visible scanlines).
      if (this.hCounter === 274 && this.vCounter < 225) {
        this.runHdmaScanline();
      }

      if (this.hCounter >= 341) {
        this.hCounter = 0;
        this.vCounter += 1;

        if (this.vCounter === 225) {
          this.rdnmi = 1;
          this.hvbjoy |= 0x80;

          if ((this.nmitimen & 0x01) !== 0) {
            this.joypad.runAutoRead();
            this.joyAuto[0] = this.joypad.getAutoLow();
            this.joyAuto[1] = this.joypad.getAutoHigh();
            // Joypads 2-4 are not currently modeled; expose neutral (no buttons).
            this.joyAuto[2] = 0x00;
            this.joyAuto[3] = 0x00;
            this.joyAuto[4] = 0x00;
            this.joyAuto[5] = 0x00;
            this.joyAuto[6] = 0x00;
            this.joyAuto[7] = 0x00;
          }

          if ((this.nmitimen & 0x80) !== 0 && this.cpu) {
            this.cpu.requestNmi();
          }
        }

        if (this.vCounter >= 262) {
          this.vCounter = 0;
          this.frame += 1;
          this.rdnmi = 0;
          this.hvbjoy &= ~0x80;
          if (this.ppu && typeof this.ppu.endFrameCapture === "function") {
            this.ppu.endFrameCapture();
          }
          this.initHdmaFrame();
          if (this.ppu && typeof this.ppu.beginFrameCapture === "function") {
            this.ppu.beginFrameCapture();
          }
        }
      }

      const hIrqEnabled = (this.nmitimen & 0x10) !== 0;
      const vIrqEnabled = (this.nmitimen & 0x20) !== 0;
      let irqMatch = false;

      if (hIrqEnabled || vIrqEnabled) {
        const hMatch = this.hCounter === (this.htime & 0x1FF);
        const vMatch = this.vCounter === (this.vtime & 0x1FF);

        if (hIrqEnabled && vIrqEnabled) {
          irqMatch = hMatch && vMatch;
        } else if (hIrqEnabled) {
          irqMatch = hMatch;
        } else {
          // V-only IRQ is sampled at the start of the matching scanline.
          irqMatch = vMatch && this.hCounter === 0;
        }
      }

      if (irqMatch && !this.irqMatchPrev) {
        this.timeup = 1;
        if (this.cpu) {
          this.cpu.requestIrq();
        }
      }
      this.irqMatchPrev = irqMatch;
    }

    this.ppu.setHV(this.hCounter, this.vCounter, (this.hvbjoy & 0x40) !== 0, (this.hvbjoy & 0x80) !== 0);
  }

  getTimingState() {
    return {
      hCounter: this.hCounter,
      vCounter: this.vCounter,
      frame: this.frame,
      vblank: (this.hvbjoy & 0x80) !== 0,
      hblank: (this.hvbjoy & 0x40) !== 0,
    };
  }
}
