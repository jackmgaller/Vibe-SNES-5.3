import { SCREEN_HEIGHT, SCREEN_WIDTH } from "./util.js";

const VRAM_BYTES = 64 * 1024;
const OAM_BYTES = 544;

const SOURCE_BACKDROP = 0;
const SOURCE_BG1 = 1;
const SOURCE_BG2 = 2;
const SOURCE_BG3 = 3;
const SOURCE_BG4 = 4;
const SOURCE_OBJ = 5;

function bgr555ToRgba32(color, brightness = 0x0F) {
  const r5 = color & 0x1F;
  const g5 = (color >>> 5) & 0x1F;
  const b5 = (color >>> 10) & 0x1F;
  const br = brightness & 0x0F;
  const sr = br === 0x0F ? r5 : Math.floor((r5 * br) / 0x0F);
  const sg = br === 0x0F ? g5 : Math.floor((g5 * br) / 0x0F);
  const sb = br === 0x0F ? b5 : Math.floor((b5 * br) / 0x0F);
  const r = (sr << 3) | (sr >>> 2);
  const g = (sg << 3) | (sg >>> 2);
  const b = (sb << 3) | (sb >>> 2);
  return (0xFF << 24) | (b << 16) | (g << 8) | r;
}

function signed16(v) {
  return (v & 0x8000) ? (v - 0x10000) : v;
}

function signed13(v) {
  const s = v & 0x1FFF;
  return (s & 0x1000) ? (s - 0x2000) : s;
}

function clip5(v) {
  if (v < 0) {
    return 0;
  }
  if (v > 0x1F) {
    return 0x1F;
  }
  return v;
}

function applyColorMath(mainColor, subColor, subtract, half) {
  const mr = mainColor & 0x1F;
  const mg = (mainColor >>> 5) & 0x1F;
  const mb = (mainColor >>> 10) & 0x1F;
  const sr = subColor & 0x1F;
  const sg = (subColor >>> 5) & 0x1F;
  const sb = (subColor >>> 10) & 0x1F;

  let r;
  let g;
  let b;
  if (subtract) {
    r = mr - sr;
    g = mg - sg;
    b = mb - sb;
    if (half) {
      r = Math.floor(r / 2);
      g = Math.floor(g / 2);
      b = Math.floor(b / 2);
    }
  } else {
    r = mr + sr;
    g = mg + sg;
    b = mb + sb;
    if (half) {
      r = Math.floor(r / 2);
      g = Math.floor(g / 2);
      b = Math.floor(b / 2);
    }
  }

  return clip5(r) | (clip5(g) << 5) | (clip5(b) << 10);
}

export class PPU {
  constructor() {
    this.vram = new Uint8Array(VRAM_BYTES);
    this.cgram = new Uint16Array(256);
    this.oam = new Uint8Array(OAM_BYTES);

    this.framebuffer = new Uint32Array(SCREEN_WIDTH * SCREEN_HEIGHT);

    this.reset();
  }

  reset() {
    this.vram.fill(0);
    this.cgram.fill(0);
    this.oam.fill(0);

    this.inidisp = 0x8F;
    this.obsel = 0;
    this.bgmode = 0;
    this.bgsc = [0, 0, 0, 0];
    this.bg12nba = 0;
    this.bg34nba = 0;
    this.tm = 0;
    this.ts = 0;
    this.tmw = 0;
    this.tsw = 0;

    this.w12sel = 0;
    this.w34sel = 0;
    this.wobjsel = 0;
    this.wbglog = 0;
    this.wobjlog = 0;
    this.wh0 = 0;
    this.wh1 = 0;
    this.wh2 = 0;
    this.wh3 = 0;

    this.cgwsel = 0;
    this.cgadsub = 0;
    this.coldata = 0;
    this.setini = 0;

    this.vmain = 0;
    this.vmaddr = 0;

    this.cgadd = 0;
    this.cgLatch = 0;
    this.cgSecond = false;

    this.oamReload = 0;
    this.oamAddr = 0;
    this.oamWriteLatch = 0;

    this.scrollX = [0, 0, 0, 0];
    this.scrollY = [0, 0, 0, 0];
    this.bgOld = 0;

    this.m7 = {
      a: 0,
      b: 0,
      c: 0,
      d: 0,
      x: 0,
      y: 0,
      hofs: 0,
      vofs: 0,
      sel: 0,
      old: 0,
    };

    this.hCounter = 0;
    this.vCounter = 0;
    this.vblank = false;
    this.hblank = false;

    this.vramReadLatch = 0;
    this.cgramReadSecond = false;
    this.hReadSecond = false;
    this.vReadSecond = false;

    this.status77 = 0x01;
    this.status78 = 0x00;

    this.renderMask = 0;
    this.renderWindowDisableMask = 0;
    this.renderColorBuffer = null;
    this.renderPriorityBuffer = null;
    this.renderSourceBuffer = null;
    this.renderObjHighPaletteBuffer = null;
    this.renderOpaqueBuffer = null;
    this.renderBackdropOpaque = true;

    this.mainColorBuffer = null;
    this.mainPriorityBuffer = null;
    this.mainSourceBuffer = null;
    this.mainObjHighPaletteBuffer = null;

    this.subColorBuffer = null;
    this.subPriorityBuffer = null;
    this.subSourceBuffer = null;
    this.subObjHighPaletteBuffer = null;
    this.subOpaqueBuffer = null;

    this.windowBgMask = null;
    this.windowObjMask = null;
    this.windowMathMask = null;

    this.m7LineA = null;
    this.m7LineB = null;
    this.m7LineC = null;
    this.m7LineD = null;
    this.m7LineHofs = null;
    this.m7LineVofs = null;
    this.m7LineX = null;
    this.m7LineY = null;
    this.m7LineSel = null;
    this.m7LineValid = null;

    this.m7CaptureA = null;
    this.m7CaptureB = null;
    this.m7CaptureC = null;
    this.m7CaptureD = null;
    this.m7CaptureHofs = null;
    this.m7CaptureVofs = null;
    this.m7CaptureX = null;
    this.m7CaptureY = null;
    this.m7CaptureSel = null;
    this.m7CaptureValid = null;

    this.lineBgmode = null;
    this.captureBgmode = null;
    this.lineBgmodeValid = null;
    this.captureBgmodeValid = null;
    this.lineTm = null;
    this.captureTm = null;
    this.lineTs = null;
    this.captureTs = null;
    this.lineScrollX = null;
    this.captureScrollX = null;
    this.lineScrollY = null;
    this.captureScrollY = null;
    this.lineInidisp = null;
    this.captureInidisp = null;
    this.lineCgwsel = null;
    this.captureCgwsel = null;
    this.lineCgadsub = null;
    this.captureCgadsub = null;
    this.lineColdata = null;
    this.captureColdata = null;

    this.renderUseSubscreen = false;
    this.renderUseLineState = false;

    this.beginFrameCapture();
  }

  setHV(hCounter, vCounter, hblank, vblank) {
    this.hCounter = hCounter & 0x1FF;
    this.vCounter = vCounter & 0x1FF;
    this.hblank = !!hblank;
    this.vblank = !!vblank;
  }

  getVramIncrement() {
    const stepCode = this.vmain & 0x03;
    if (stepCode === 1) {
      return 32;
    }
    if (stepCode >= 2) {
      return 128;
    }
    return 1;
  }

  incrementVmaddr(afterHighByte) {
    const incAfterHigh = ((this.vmain >>> 7) & 1) !== 0;
    if (incAfterHigh === afterHighByte) {
      this.vmaddr = (this.vmaddr + this.getVramIncrement()) & 0x7FFF;
    }
  }

  readVramByteAtWordAddr(wordAddr, highByte) {
    const base = ((this.translateVramWordAddr(wordAddr) & 0x7FFF) << 1) & 0xFFFF;
    return this.vram[(base + (highByte ? 1 : 0)) & 0xFFFF];
  }

  writeVramByteAtWordAddr(wordAddr, highByte, value) {
    const base = ((this.translateVramWordAddr(wordAddr) & 0x7FFF) << 1) & 0xFFFF;
    this.vram[(base + (highByte ? 1 : 0)) & 0xFFFF] = value & 0xFF;
  }

  translateVramWordAddr(wordAddr) {
    const addr = wordAddr & 0x7FFF;
    const mode = (this.vmain >>> 2) & 0x03;
    if (mode === 0) {
      return addr;
    }

    const rotateBits = mode + 7; // 1->8, 2->9, 3->10
    const mask = (1 << rotateBits) - 1;
    const low = addr & mask;
    const rotated = ((low << 3) | (low >>> (rotateBits - 3))) & mask;
    return ((addr & (~mask)) | rotated) & 0x7FFF;
  }

  writeBgHofs(bgIndex, value) {
    const current = value & 0xFF;
    const reg = this.scrollX[bgIndex] & 0xFFFF;
    // Hardware uses shared BG_old latch and preserves low 3 fine bits from old HOFS.
    this.scrollX[bgIndex] = ((current << 8) | (this.bgOld & 0xF8) | ((reg >>> 8) & 0x07)) & 0xFFFF;
    this.bgOld = current;
  }

  writeBgVofs(bgIndex, value) {
    const current = value & 0xFF;
    // Hardware uses shared BG_old latch for VOFS pair writes.
    this.scrollY[bgIndex] = ((current << 8) | this.bgOld) & 0xFFFF;
    this.bgOld = current;
  }

  writeMode7Reg(name, value) {
    const v = value & 0xFF;
    // Mode 7 write-twice registers latch low byte first, then high byte.
    this.m7[name] = ((this.m7.old) | (v << 8)) & 0xFFFF;
    this.m7.old = v;
  }

  writeColdata(value) {
    const v = value & 0xFF;
    const intensity = v & 0x1F;
    if (v & 0x20) {
      this.coldata = (this.coldata & ~0x001F) | intensity;
    }
    if (v & 0x40) {
      this.coldata = (this.coldata & ~0x03E0) | (intensity << 5);
    }
    if (v & 0x80) {
      this.coldata = (this.coldata & ~0x7C00) | (intensity << 10);
    }
    this.coldata &= 0x7FFF;
  }

  writeRegister(addr, value) {
    const v = value & 0xFF;

    switch (addr & 0xFF) {
      case 0x00: this.inidisp = v; break;
      case 0x01: this.obsel = v; break;
      case 0x02:
        this.oamReload = (this.oamReload & 0x100) | v;
        this.oamAddr = (this.oamReload << 1) & 0x3FF;
        break;
      case 0x03:
        this.oamReload = ((v & 1) << 8) | (this.oamReload & 0xFF);
        this.oamAddr = (this.oamReload << 1) & 0x3FF;
        break;
      case 0x04:
        this.writeOamData(v);
        break;
      case 0x05: this.bgmode = v; break;
      case 0x06: break;
      case 0x07: this.bgsc[0] = v; break;
      case 0x08: this.bgsc[1] = v; break;
      case 0x09: this.bgsc[2] = v; break;
      case 0x0A: this.bgsc[3] = v; break;
      case 0x0B: this.bg12nba = v; break;
      case 0x0C: this.bg34nba = v; break;
      case 0x0D:
        this.writeBgHofs(0, v);
        this.writeMode7Reg("hofs", v);
        break;
      case 0x0E:
        this.writeBgVofs(0, v);
        this.writeMode7Reg("vofs", v);
        break;
      case 0x0F: this.writeBgHofs(1, v); break;
      case 0x10: this.writeBgVofs(1, v); break;
      case 0x11: this.writeBgHofs(2, v); break;
      case 0x12: this.writeBgVofs(2, v); break;
      case 0x13: this.writeBgHofs(3, v); break;
      case 0x14: this.writeBgVofs(3, v); break;
      case 0x15: this.vmain = v; break;
      case 0x16: this.vmaddr = (this.vmaddr & 0x7F00) | v; break;
      case 0x17: this.vmaddr = (this.vmaddr & 0x00FF) | ((v & 0x7F) << 8); break;
      case 0x18:
        this.writeVramByteAtWordAddr(this.vmaddr, false, v);
        this.incrementVmaddr(false);
        break;
      case 0x19:
        this.writeVramByteAtWordAddr(this.vmaddr, true, v);
        this.incrementVmaddr(true);
        break;
      case 0x1A: this.m7.sel = v; break;
      case 0x1B: this.writeMode7Reg("a", v); break;
      case 0x1C: this.writeMode7Reg("b", v); break;
      case 0x1D: this.writeMode7Reg("c", v); break;
      case 0x1E: this.writeMode7Reg("d", v); break;
      case 0x1F: this.writeMode7Reg("x", v); break;
      case 0x20: this.writeMode7Reg("y", v); break;
      case 0x21:
        this.cgadd = v;
        this.cgSecond = false;
        break;
      case 0x22:
        if (!this.cgSecond) {
          this.cgLatch = v;
          this.cgSecond = true;
        } else {
          this.cgram[this.cgadd] = (this.cgLatch | ((v & 0x7F) << 8)) & 0x7FFF;
          this.cgadd = (this.cgadd + 1) & 0xFF;
          this.cgSecond = false;
        }
        break;
      case 0x23: this.w12sel = v; break;
      case 0x24: this.w34sel = v; break;
      case 0x25: this.wobjsel = v; break;
      case 0x26: this.wh0 = v; break;
      case 0x27: this.wh1 = v; break;
      case 0x28: this.wh2 = v; break;
      case 0x29: this.wh3 = v; break;
      case 0x2A: this.wbglog = v; break;
      case 0x2B: this.wobjlog = v; break;
      case 0x2C: this.tm = v; break;
      case 0x2D: this.ts = v; break;
      case 0x2E: this.tmw = v; break;
      case 0x2F: this.tsw = v; break;
      case 0x30: this.cgwsel = v; break;
      case 0x31: this.cgadsub = v; break;
      case 0x32:
        this.writeColdata(v);
        break;
      case 0x33:
        this.setini = v;
        break;
      default:
        break;
    }
  }

  readRegister(addr) {
    switch (addr & 0xFF) {
      case 0x34: return this.m7.a & 0xFF;
      case 0x35: return (this.m7.a >>> 8) & 0xFF;
      case 0x36: return this.m7.b & 0xFF;
      case 0x38: {
        const value = this.readOamData();
        return value;
      }
      case 0x39: {
        const value = this.readVramByteAtWordAddr(this.vmaddr, false);
        this.incrementVmaddr(false);
        return value;
      }
      case 0x3A: {
        const value = this.readVramByteAtWordAddr(this.vmaddr, true);
        this.incrementVmaddr(true);
        return value;
      }
      case 0x3B: {
        const c = this.cgram[this.cgadd];
        let out;
        if (!this.cgramReadSecond) {
          out = c & 0xFF;
          this.cgramReadSecond = true;
        } else {
          out = (c >>> 8) & 0x7F;
          this.cgadd = (this.cgadd + 1) & 0xFF;
          this.cgramReadSecond = false;
        }
        return out;
      }
      case 0x3C: {
        const value = this.hReadSecond ? ((this.hCounter >>> 8) & 1) : (this.hCounter & 0xFF);
        this.hReadSecond = !this.hReadSecond;
        return value;
      }
      case 0x3D: {
        const value = this.vReadSecond ? ((this.vCounter >>> 8) & 1) : (this.vCounter & 0xFF);
        this.vReadSecond = !this.vReadSecond;
        return value;
      }
      case 0x3E:
        return this.status77;
      case 0x3F:
        return this.status78 | (this.vblank ? 0x80 : 0x00);
      default:
        return 0x00;
    }
  }

  ensureRenderBuffers() {
    const size = SCREEN_WIDTH * SCREEN_HEIGHT;
    if (!this.mainColorBuffer || this.mainColorBuffer.length !== size) {
      this.mainColorBuffer = new Uint16Array(size);
      this.mainPriorityBuffer = new Int16Array(size);
      this.mainSourceBuffer = new Uint8Array(size);
      this.mainObjHighPaletteBuffer = new Uint8Array(size);

      this.subColorBuffer = new Uint16Array(size);
      this.subPriorityBuffer = new Int16Array(size);
      this.subSourceBuffer = new Uint8Array(size);
      this.subObjHighPaletteBuffer = new Uint8Array(size);
      this.subOpaqueBuffer = new Uint8Array(size);
    }

    if (!this.windowBgMask || this.windowBgMask.length !== 4) {
      this.windowBgMask = [
        new Uint8Array(SCREEN_WIDTH),
        new Uint8Array(SCREEN_WIDTH),
        new Uint8Array(SCREEN_WIDTH),
        new Uint8Array(SCREEN_WIDTH),
      ];
      this.windowObjMask = new Uint8Array(SCREEN_WIDTH);
      this.windowMathMask = new Uint8Array(SCREEN_WIDTH);
    }
  }

  fillBackdrop() {
    this.framebuffer.fill(bgr555ToRgba32(this.cgram[0] & 0x7FFF, this.inidisp & 0x0F));
  }

  beginFrameCapture() {
    if (!this.m7LineA || this.m7LineA.length !== SCREEN_HEIGHT) {
      this.m7LineA = new Int32Array(SCREEN_HEIGHT);
      this.m7LineB = new Int32Array(SCREEN_HEIGHT);
      this.m7LineC = new Int32Array(SCREEN_HEIGHT);
      this.m7LineD = new Int32Array(SCREEN_HEIGHT);
      this.m7LineHofs = new Int32Array(SCREEN_HEIGHT);
      this.m7LineVofs = new Int32Array(SCREEN_HEIGHT);
      this.m7LineX = new Int32Array(SCREEN_HEIGHT);
      this.m7LineY = new Int32Array(SCREEN_HEIGHT);
      this.m7LineSel = new Uint8Array(SCREEN_HEIGHT);
      this.m7LineValid = new Uint8Array(SCREEN_HEIGHT);

      this.m7CaptureA = new Int32Array(SCREEN_HEIGHT);
      this.m7CaptureB = new Int32Array(SCREEN_HEIGHT);
      this.m7CaptureC = new Int32Array(SCREEN_HEIGHT);
      this.m7CaptureD = new Int32Array(SCREEN_HEIGHT);
      this.m7CaptureHofs = new Int32Array(SCREEN_HEIGHT);
      this.m7CaptureVofs = new Int32Array(SCREEN_HEIGHT);
      this.m7CaptureX = new Int32Array(SCREEN_HEIGHT);
      this.m7CaptureY = new Int32Array(SCREEN_HEIGHT);
      this.m7CaptureSel = new Uint8Array(SCREEN_HEIGHT);
      this.m7CaptureValid = new Uint8Array(SCREEN_HEIGHT);

      this.lineBgmode = new Uint8Array(SCREEN_HEIGHT);
      this.captureBgmode = new Uint8Array(SCREEN_HEIGHT);
      this.lineBgmodeValid = new Uint8Array(SCREEN_HEIGHT);
      this.captureBgmodeValid = new Uint8Array(SCREEN_HEIGHT);

      this.lineTm = new Uint8Array(SCREEN_HEIGHT);
      this.captureTm = new Uint8Array(SCREEN_HEIGHT);
      this.lineTs = new Uint8Array(SCREEN_HEIGHT);
      this.captureTs = new Uint8Array(SCREEN_HEIGHT);

      this.lineScrollX = [
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
      ];
      this.captureScrollX = [
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
      ];
      this.lineScrollY = [
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
      ];
      this.captureScrollY = [
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
        new Uint16Array(SCREEN_HEIGHT),
      ];

      this.lineInidisp = new Uint8Array(SCREEN_HEIGHT);
      this.captureInidisp = new Uint8Array(SCREEN_HEIGHT);
      this.lineCgwsel = new Uint8Array(SCREEN_HEIGHT);
      this.captureCgwsel = new Uint8Array(SCREEN_HEIGHT);
      this.lineCgadsub = new Uint8Array(SCREEN_HEIGHT);
      this.captureCgadsub = new Uint8Array(SCREEN_HEIGHT);
      this.lineColdata = new Uint16Array(SCREEN_HEIGHT);
      this.captureColdata = new Uint16Array(SCREEN_HEIGHT);
    }
    this.m7CaptureValid.fill(0);
    this.captureBgmodeValid.fill(0);
  }

  endFrameCapture() {
    if (!this.m7CaptureA || !this.m7LineA) {
      return;
    }
    [this.m7LineA, this.m7CaptureA] = [this.m7CaptureA, this.m7LineA];
    [this.m7LineB, this.m7CaptureB] = [this.m7CaptureB, this.m7LineB];
    [this.m7LineC, this.m7CaptureC] = [this.m7CaptureC, this.m7LineC];
    [this.m7LineD, this.m7CaptureD] = [this.m7CaptureD, this.m7LineD];
    [this.m7LineHofs, this.m7CaptureHofs] = [this.m7CaptureHofs, this.m7LineHofs];
    [this.m7LineVofs, this.m7CaptureVofs] = [this.m7CaptureVofs, this.m7LineVofs];
    [this.m7LineX, this.m7CaptureX] = [this.m7CaptureX, this.m7LineX];
    [this.m7LineY, this.m7CaptureY] = [this.m7CaptureY, this.m7LineY];
    [this.m7LineSel, this.m7CaptureSel] = [this.m7CaptureSel, this.m7LineSel];
    [this.m7LineValid, this.m7CaptureValid] = [this.m7CaptureValid, this.m7LineValid];
    [this.lineBgmode, this.captureBgmode] = [this.captureBgmode, this.lineBgmode];
    [this.lineBgmodeValid, this.captureBgmodeValid] = [this.captureBgmodeValid, this.lineBgmodeValid];
    [this.lineTm, this.captureTm] = [this.captureTm, this.lineTm];
    [this.lineTs, this.captureTs] = [this.captureTs, this.lineTs];
    for (let i = 0; i < 4; i += 1) {
      [this.lineScrollX[i], this.captureScrollX[i]] = [this.captureScrollX[i], this.lineScrollX[i]];
      [this.lineScrollY[i], this.captureScrollY[i]] = [this.captureScrollY[i], this.lineScrollY[i]];
    }
    [this.lineInidisp, this.captureInidisp] = [this.captureInidisp, this.lineInidisp];
    [this.lineCgwsel, this.captureCgwsel] = [this.captureCgwsel, this.lineCgwsel];
    [this.lineCgadsub, this.captureCgadsub] = [this.captureCgadsub, this.lineCgadsub];
    [this.lineColdata, this.captureColdata] = [this.captureColdata, this.lineColdata];
  }

  captureScanlineState(line) {
    if (line < 0 || line >= SCREEN_HEIGHT) {
      return;
    }
    this.m7CaptureA[line] = this.m7.a & 0xFFFF;
    this.m7CaptureB[line] = this.m7.b & 0xFFFF;
    this.m7CaptureC[line] = this.m7.c & 0xFFFF;
    this.m7CaptureD[line] = this.m7.d & 0xFFFF;
    this.m7CaptureHofs[line] = this.m7.hofs & 0xFFFF;
    this.m7CaptureVofs[line] = this.m7.vofs & 0xFFFF;
    this.m7CaptureX[line] = this.m7.x & 0xFFFF;
    this.m7CaptureY[line] = this.m7.y & 0xFFFF;
    this.m7CaptureSel[line] = this.m7.sel & 0xFF;
    this.m7CaptureValid[line] = 1;
    this.captureBgmode[line] = this.bgmode & 0xFF;
    this.captureBgmodeValid[line] = 1;
    this.captureTm[line] = this.tm & 0x1F;
    this.captureTs[line] = this.ts & 0x1F;
    for (let i = 0; i < 4; i += 1) {
      this.captureScrollX[i][line] = this.scrollX[i] & 0xFFFF;
      this.captureScrollY[i][line] = this.scrollY[i] & 0xFFFF;
    }
    this.captureInidisp[line] = this.inidisp & 0xFF;
    this.captureCgwsel[line] = this.cgwsel & 0xFF;
    this.captureCgadsub[line] = this.cgadsub & 0xFF;
    this.captureColdata[line] = this.coldata & 0x7FFF;
  }

  initRenderTargetBuffers(colorBuffer, priorityBuffer, sourceBuffer, objHighPaletteBuffer, opaqueBuffer, color, opaque) {
    colorBuffer.fill(color & 0x7FFF);
    priorityBuffer.fill(0);
    sourceBuffer.fill(SOURCE_BACKDROP);
    objHighPaletteBuffer.fill(0);
    if (opaqueBuffer) {
      opaqueBuffer.fill(opaque ? 1 : 0);
    }
  }

  beginRenderTarget(mask, windowDisableMask, colorBuffer, priorityBuffer, sourceBuffer, objHighPaletteBuffer, opaqueBuffer, backdropOpaque, useSubscreen = false) {
    this.renderMask = mask & 0x1F;
    this.renderWindowDisableMask = windowDisableMask & 0x1F;
    this.renderColorBuffer = colorBuffer;
    this.renderPriorityBuffer = priorityBuffer;
    this.renderSourceBuffer = sourceBuffer;
    this.renderObjHighPaletteBuffer = objHighPaletteBuffer;
    this.renderOpaqueBuffer = opaqueBuffer;
    this.renderBackdropOpaque = !!backdropOpaque;
    this.renderUseSubscreen = !!useSubscreen;
  }

  clearRenderTarget() {
    this.renderMask = 0;
    this.renderWindowDisableMask = 0;
    this.renderColorBuffer = null;
    this.renderPriorityBuffer = null;
    this.renderSourceBuffer = null;
    this.renderObjHighPaletteBuffer = null;
    this.renderOpaqueBuffer = null;
    this.renderBackdropOpaque = true;
    this.renderUseSubscreen = false;
    this.renderUseLineState = false;
  }

  lineStateValid(y) {
    return this.renderUseLineState && this.lineBgmodeValid && (this.lineBgmodeValid[y] & 1) !== 0;
  }

  getRenderMaskForLine(y) {
    if (!this.lineStateValid(y)) {
      return this.renderMask & 0x1F;
    }
    if (this.renderUseSubscreen) {
      return (this.lineTs[y] ?? this.ts) & 0x1F;
    }
    return (this.lineTm[y] ?? this.tm) & 0x1F;
  }

  getBgScrollXForLine(bgIndex, y) {
    if (!this.lineStateValid(y)) {
      return this.scrollX[bgIndex] & 0xFFFF;
    }
    return this.lineScrollX[bgIndex][y] & 0xFFFF;
  }

  getBgScrollYForLine(bgIndex, y) {
    if (!this.lineStateValid(y)) {
      return this.scrollY[bgIndex] & 0xFFFF;
    }
    return this.lineScrollY[bgIndex][y] & 0xFFFF;
  }

  isInsideWindowRange(x, left, right) {
    if (left > right) {
      return false;
    }
    return x >= left && x <= right;
  }

  evaluateWindowSlot(setting, inside) {
    const enabled = (setting & 0x01) !== 0;
    if (!enabled) {
      return { enabled: false, value: false };
    }
    const invert = (setting & 0x02) !== 0;
    return { enabled: true, value: invert ? !inside : inside };
  }

  combineWindowValues(a, b, logic) {
    switch (logic & 0x03) {
      case 0: return a || b;
      case 1: return a && b;
      case 2: return a !== b;
      case 3: return a === b;
      default: return false;
    }
  }

  evaluateWindowPair(setting1, setting2, logic, inside1, inside2) {
    const w1 = this.evaluateWindowSlot(setting1, inside1);
    const w2 = this.evaluateWindowSlot(setting2, inside2);
    if (w1.enabled && w2.enabled) {
      return this.combineWindowValues(w1.value, w2.value, logic);
    }
    if (w1.enabled) {
      return w1.value;
    }
    if (w2.enabled) {
      return w2.value;
    }
    return false;
  }

  updateWindowMasks() {
    for (let x = 0; x < SCREEN_WIDTH; x += 1) {
      const inside1 = this.isInsideWindowRange(x, this.wh0, this.wh1);
      const inside2 = this.isInsideWindowRange(x, this.wh2, this.wh3);

      this.windowBgMask[0][x] = this.evaluateWindowPair(
        this.w12sel & 0x03,
        (this.w12sel >>> 2) & 0x03,
        this.wbglog & 0x03,
        inside1,
        inside2
      ) ? 1 : 0;

      this.windowBgMask[1][x] = this.evaluateWindowPair(
        (this.w12sel >>> 4) & 0x03,
        (this.w12sel >>> 6) & 0x03,
        (this.wbglog >>> 2) & 0x03,
        inside1,
        inside2
      ) ? 1 : 0;

      this.windowBgMask[2][x] = this.evaluateWindowPair(
        this.w34sel & 0x03,
        (this.w34sel >>> 2) & 0x03,
        (this.wbglog >>> 4) & 0x03,
        inside1,
        inside2
      ) ? 1 : 0;

      this.windowBgMask[3][x] = this.evaluateWindowPair(
        (this.w34sel >>> 4) & 0x03,
        (this.w34sel >>> 6) & 0x03,
        (this.wbglog >>> 6) & 0x03,
        inside1,
        inside2
      ) ? 1 : 0;

      this.windowObjMask[x] = this.evaluateWindowPair(
        this.wobjsel & 0x03,
        (this.wobjsel >>> 2) & 0x03,
        this.wobjlog & 0x03,
        inside1,
        inside2
      ) ? 1 : 0;

      this.windowMathMask[x] = this.evaluateWindowPair(
        (this.wobjsel >>> 4) & 0x03,
        (this.wobjsel >>> 6) & 0x03,
        (this.wobjlog >>> 2) & 0x03,
        inside1,
        inside2
      ) ? 1 : 0;
    }
  }

  layerWindowDisabled(layerBit, x, isObj = false) {
    // Window clipping is gated off for now; many games rely on HDMA-updated
    // window registers, and HDMA is not implemented yet in this core.
    return false;
  }

  getBgCharBaseBytes(bgIndex) {
    if (bgIndex === 0) {
      return (this.bg12nba & 0x0F) * 0x2000;
    }
    if (bgIndex === 1) {
      return ((this.bg12nba >>> 4) & 0x0F) * 0x2000;
    }
    if (bgIndex === 2) {
      return (this.bg34nba & 0x0F) * 0x2000;
    }
    return ((this.bg34nba >>> 4) & 0x0F) * 0x2000;
  }

  getBgMapInfo(bgIndex) {
    const reg = this.bgsc[bgIndex] & 0xFF;
    const base = ((reg >>> 2) & 0x3F) * 0x800;
    const sizeCode = reg & 0x03;

    let widthTiles = 32;
    let heightTiles = 32;
    if (sizeCode & 0x01) {
      widthTiles = 64;
    }
    if (sizeCode & 0x02) {
      heightTiles = 64;
    }

    return { base, widthTiles, heightTiles };
  }

  isBg16x16(bgIndex) {
    return ((this.bgmode >>> (4 + bgIndex)) & 1) !== 0;
  }

  decodeBgTile(entry, worldX, worldY, tileSize) {
    const baseTile = entry & 0x03FF;
    const hFlip = (entry & 0x4000) !== 0;
    const vFlip = (entry & 0x8000) !== 0;
    const palette = (entry >>> 10) & 0x07;
    const priority = (entry & 0x2000) !== 0;

    if (tileSize === 8) {
      const px = hFlip ? (7 - (worldX & 7)) : (worldX & 7);
      const py = vFlip ? (7 - (worldY & 7)) : (worldY & 7);
      return {
        tileNum: baseTile,
        px,
        py,
        palette,
        priority,
      };
    }

    // 16x16 tiles are composed of four 8x8 tiles. Sub-tile selection follows
    // effective (post-flip) pixel coordinates.
    const localX = hFlip ? (15 - (worldX & 15)) : (worldX & 15);
    const localY = vFlip ? (15 - (worldY & 15)) : (worldY & 15);
    const subX = (localX >>> 3) & 1;
    const subY = (localY >>> 3) & 1;
    const px = localX & 7;
    const py = localY & 7;

    const tileNum = (baseTile + subX + (subY ? 16 : 0)) & 0x03FF;
    return {
      tileNum,
      px,
      py,
      palette,
      priority,
    };
  }

  getBgMapEntryWord(bgIndex, tileX, tileY) {
    const reg = this.bgsc[bgIndex] & 0xFF;
    const base = ((reg >>> 2) & 0x3F) * 0x800;
    const sizeCode = reg & 0x03;

    const screenX = (tileX >>> 5) & 1;
    const screenY = (tileY >>> 5) & 1;
    const inX = tileX & 31;
    const inY = tileY & 31;

    let screen = 0;
    if (sizeCode === 1) {
      // 64x32
      screen = screenX;
    } else if (sizeCode === 2) {
      // 32x64
      screen = screenY;
    } else if (sizeCode === 3) {
      // 64x64
      screen = (screenY << 1) | screenX;
    }

    const mapAddr = (base + (screen * 0x800) + ((inY * 32 + inX) * 2)) & 0xFFFF;
    return this.readVramWord(mapAddr);
  }

  readVramWord(byteAddress) {
    const addr = byteAddress & 0xFFFF;
    const lo = this.vram[addr];
    const hi = this.vram[(addr + 1) & 0xFFFF];
    return lo | (hi << 8);
  }

  mapOamAddress(addr10) {
    const a = addr10 & 0x3FF;
    if (a < 0x220) {
      return a;
    }
    return 0x200 + (a & 0x1F);
  }

  writeOamData(value) {
    const v = value & 0xFF;
    const addr = this.oamAddr & 0x3FF;

    if (addr < 0x200) {
      if ((addr & 1) === 0) {
        this.oamWriteLatch = v;
      } else {
        this.oam[addr - 1] = this.oamWriteLatch;
        this.oam[addr] = v;
      }
    } else {
      this.oam[this.mapOamAddress(addr)] = v;
    }

    this.oamAddr = (this.oamAddr + 1) & 0x3FF;
  }

  readOamData() {
    const addr = this.oamAddr & 0x3FF;
    const value = this.oam[this.mapOamAddress(addr)];
    this.oamAddr = (this.oamAddr + 1) & 0x3FF;
    return value;
  }

  getTilePixel4bpp(charBase, tile, px, py) {
    const tileBase = (charBase + ((tile & 0x3FF) * 32)) & 0xFFFF;
    const row = py & 7;
    const bit = 7 - (px & 7);

    const p0 = this.vram[(tileBase + (row * 2)) & 0xFFFF];
    const p1 = this.vram[(tileBase + (row * 2) + 1) & 0xFFFF];
    const p2 = this.vram[(tileBase + 16 + (row * 2)) & 0xFFFF];
    const p3 = this.vram[(tileBase + 16 + (row * 2) + 1) & 0xFFFF];

    return ((p0 >>> bit) & 1)
      | (((p1 >>> bit) & 1) << 1)
      | (((p2 >>> bit) & 1) << 2)
      | (((p3 >>> bit) & 1) << 3);
  }

  getTilePixel8bpp(charBase, tile, px, py) {
    const tileBase = (charBase + ((tile & 0x3FF) * 64)) & 0xFFFF;
    const row = py & 7;
    const bit = 7 - (px & 7);

    const p0 = this.vram[(tileBase + (row * 2)) & 0xFFFF];
    const p1 = this.vram[(tileBase + (row * 2) + 1) & 0xFFFF];
    const p2 = this.vram[(tileBase + 16 + (row * 2)) & 0xFFFF];
    const p3 = this.vram[(tileBase + 16 + (row * 2) + 1) & 0xFFFF];
    const p4 = this.vram[(tileBase + 32 + (row * 2)) & 0xFFFF];
    const p5 = this.vram[(tileBase + 32 + (row * 2) + 1) & 0xFFFF];
    const p6 = this.vram[(tileBase + 48 + (row * 2)) & 0xFFFF];
    const p7 = this.vram[(tileBase + 48 + (row * 2) + 1) & 0xFFFF];

    return ((p0 >>> bit) & 1)
      | (((p1 >>> bit) & 1) << 1)
      | (((p2 >>> bit) & 1) << 2)
      | (((p3 >>> bit) & 1) << 3)
      | (((p4 >>> bit) & 1) << 4)
      | (((p5 >>> bit) & 1) << 5)
      | (((p6 >>> bit) & 1) << 6)
      | (((p7 >>> bit) & 1) << 7);
  }

  getObjTilePixel4bpp(base, nameSelOffset, tileIndex9, px, py) {
    const tileLow = tileIndex9 & 0xFF;
    // Tile bit8 selects OBJ tiles 100h-1FFh. OBSEL[4:3] adds an extra gap
    // between 0FFh and 100h (in 8K-byte steps).
    const bankOffset = (tileIndex9 & 0x100) ? (0x2000 + nameSelOffset) : 0;
    const tileBase = (base + bankOffset + (tileLow * 32)) & 0xFFFF;
    const row = py & 7;
    const bit = 7 - (px & 7);

    const p0 = this.vram[(tileBase + (row * 2)) & 0xFFFF];
    const p1 = this.vram[(tileBase + (row * 2) + 1) & 0xFFFF];
    const p2 = this.vram[(tileBase + 16 + (row * 2)) & 0xFFFF];
    const p3 = this.vram[(tileBase + 16 + (row * 2) + 1) & 0xFFFF];

    return ((p0 >>> bit) & 1)
      | (((p1 >>> bit) & 1) << 1)
      | (((p2 >>> bit) & 1) << 2)
      | (((p3 >>> bit) & 1) << 3);
  }

  getTilePixel2bpp(charBase, tile, px, py) {
    const tileBase = (charBase + ((tile & 0x3FF) * 16)) & 0xFFFF;
    const row = py & 7;
    const bit = 7 - (px & 7);

    const p0 = this.vram[(tileBase + (row * 2)) & 0xFFFF];
    const p1 = this.vram[(tileBase + (row * 2) + 1) & 0xFFFF];

    return ((p0 >>> bit) & 1) | (((p1 >>> bit) & 1) << 1);
  }

  drawBgLayerMode1(bgIndex, bpp, prioLow = 0, prioHigh = 0, yStart = 0, yEnd = SCREEN_HEIGHT) {
    if (!this.renderUseLineState && ((this.renderMask >>> bgIndex) & 1) === 0) {
      return;
    }

    const charBase = this.getBgCharBaseBytes(bgIndex);
    const { widthTiles, heightTiles } = this.getBgMapInfo(bgIndex);
    const tileSize = this.isBg16x16(bgIndex) ? 16 : 8;
    const maskX = (widthTiles * tileSize) - 1;
    const maskY = (heightTiles * tileSize) - 1;
    const source = SOURCE_BG1 + bgIndex;

    for (let y = yStart; y < yEnd; y += 1) {
      if (((this.getRenderMaskForLine(y) >>> bgIndex) & 1) === 0) {
        continue;
      }
      const sx = this.getBgScrollXForLine(bgIndex, y);
      const sy = this.getBgScrollYForLine(bgIndex, y);
      const worldY = (y + sy) & maskY;
      const tileY = worldY >>> (tileSize === 16 ? 4 : 3);

      for (let x = 0; x < SCREEN_WIDTH; x += 1) {
        if (this.layerWindowDisabled(bgIndex, x, false)) {
          continue;
        }

        const worldX = (x + sx) & maskX;
        const tileX = worldX >>> (tileSize === 16 ? 4 : 3);
        const entry = this.getBgMapEntryWord(bgIndex, tileX, tileY);
        const t = this.decodeBgTile(entry, worldX, worldY, tileSize);

        const colorId = bpp === 4
          ? this.getTilePixel4bpp(charBase, t.tileNum, t.px, t.py)
          : (bpp === 8
            ? this.getTilePixel8bpp(charBase, t.tileNum, t.px, t.py)
            : this.getTilePixel2bpp(charBase, t.tileNum, t.px, t.py));

        if (colorId === 0) {
          continue;
        }

        let paletteIndex;
        if (bpp === 4) {
          paletteIndex = (t.palette * 16) + colorId;
        } else if (bpp === 8) {
          paletteIndex = colorId;
        } else {
          paletteIndex = (t.palette * 4) + colorId;
        }

        this.plotPixel(x, y, this.cgram[paletteIndex & 0xFF], t.priority ? prioHigh : prioLow, source, false, true);
      }
    }
  }

  drawBgLayerMode0(bgIndex, prioLow = 0, prioHigh = 0, yStart = 0, yEnd = SCREEN_HEIGHT) {
    if (!this.renderUseLineState && ((this.renderMask >>> bgIndex) & 1) === 0) {
      return;
    }

    const charBase = this.getBgCharBaseBytes(bgIndex);
    const { widthTiles, heightTiles } = this.getBgMapInfo(bgIndex);
    const tileSize = this.isBg16x16(bgIndex) ? 16 : 8;
    const maskX = (widthTiles * tileSize) - 1;
    const maskY = (heightTiles * tileSize) - 1;
    const source = SOURCE_BG1 + bgIndex;

    for (let y = yStart; y < yEnd; y += 1) {
      if (((this.getRenderMaskForLine(y) >>> bgIndex) & 1) === 0) {
        continue;
      }
      const sx = this.getBgScrollXForLine(bgIndex, y);
      const sy = this.getBgScrollYForLine(bgIndex, y);
      const worldY = (y + sy) & maskY;
      const tileY = worldY >>> (tileSize === 16 ? 4 : 3);

      for (let x = 0; x < SCREEN_WIDTH; x += 1) {
        if (this.layerWindowDisabled(bgIndex, x, false)) {
          continue;
        }

        const worldX = (x + sx) & maskX;
        const tileX = worldX >>> (tileSize === 16 ? 4 : 3);
        const entry = this.getBgMapEntryWord(bgIndex, tileX, tileY);
        const t = this.decodeBgTile(entry, worldX, worldY, tileSize);
        const colorId = this.getTilePixel2bpp(charBase, t.tileNum, t.px, t.py);
        if (colorId === 0) {
          continue;
        }

        // Mode 0 dedicates 32 palette entries per BG (8 palettes x 4 colors).
        const basePalette = bgIndex * 32;
        const paletteIndex = basePalette + (t.palette * 4) + colorId;
        this.plotPixel(x, y, this.cgram[paletteIndex & 0xFF], t.priority ? prioHigh : prioLow, source, false, true);
      }
    }
  }

  renderMode7Approx(yStart = 0, yEnd = SCREEN_HEIGHT) {
    // Mode 7 renderer using SNES map/tile layout and per-scanline matrix state.
    // Still simplified: no mosaic/EXTBG/hires and no cycle-accurate timing.
    if (!this.renderUseLineState && (this.renderMask & 0x01) === 0) {
      return;
    }

    // If per-scanline captures are sparse (because timing/HDMA isn't fully
    // modeled yet), fall back to frame-end state to avoid severe striping.
    let validLineCount = 0;
    if (this.m7LineValid) {
      for (let i = 0; i < SCREEN_HEIGHT; i += 1) {
        validLineCount += this.m7LineValid[i] ? 1 : 0;
      }
    }
    const useLineState = validLineCount >= (SCREEN_HEIGHT - 8);

    for (let y = yStart; y < yEnd; y += 1) {
      if ((this.getRenderMaskForLine(y) & 0x01) === 0) {
        continue;
      }
      const hasLine = useLineState && this.m7LineValid && this.m7LineValid[y] !== 0;
      const a = signed16(hasLine ? this.m7LineA[y] : this.m7.a);
      const b = signed16(hasLine ? this.m7LineB[y] : this.m7.b);
      const c = signed16(hasLine ? this.m7LineC[y] : this.m7.c);
      const d = signed16(hasLine ? this.m7LineD[y] : this.m7.d);
      const hofsRaw = hasLine ? this.m7LineHofs[y] : this.m7.hofs;
      const vofsRaw = hasLine ? this.m7LineVofs[y] : this.m7.vofs;
      const hofs = signed13(hofsRaw);
      const vofs = signed13(vofsRaw);
      const xCenter = signed13(hasLine ? this.m7LineX[y] : this.m7.x);
      const yCenter = signed13(hasLine ? this.m7LineY[y] : this.m7.y);
      const m7sel = hasLine ? this.m7LineSel[y] : (this.m7.sel & 0xFF);

      const xFlip = (m7sel & 0x01) !== 0;
      const yFlip = (m7sel & 0x02) !== 0;
      const overMode = (m7sel >>> 6) & 0x03;

      const screenY = yFlip ? (y ^ 0xFF) : (y + 1);
      const orgX = signed13(hofs - xCenter);
      const orgY = signed13(vofs - yCenter);

      let vramX = ((a * orgX) & ~0x3F) + ((b * orgY) & ~0x3F) + (xCenter << 8);
      let vramY = ((c * orgX) & ~0x3F) + ((d * orgY) & ~0x3F) + (yCenter << 8);
      vramX += (b * screenY) & ~0x3F;
      vramY += (d * screenY) & ~0x3F;

      const stepX = xFlip ? -a : a;
      const stepY = xFlip ? -c : c;
      const startScreenX = xFlip ? 0xFF : 0x00;
      let lineX = vramX + (a * startScreenX);
      let lineY = vramY + (c * startScreenX);

      for (let x = 0; x < SCREEN_WIDTH; x += 1) {
        if (this.layerWindowDisabled(0, x, false)) {
          lineX += stepX;
          lineY += stepY;
          continue;
        }

        let srcX = lineX >> 8;
        let srcY = lineY >> 8;

        const inRange = srcX >= 0 && srcX < 1024 && srcY >= 0 && srcY < 1024;
        let color = 0;
        if (inRange || overMode <= 1) {
          const xPix = srcX & 0x3FF;
          const yPix = srcY & 0x3FF;
          const tileX = (xPix >>> 3) & 0x7F;
          const tileY = (yPix >>> 3) & 0x7F;
          const mapIndex = ((tileY << 7) | tileX) & 0x3FFF;
          const tile = this.vram[(mapIndex << 1) & 0xFFFF];
          const px = xPix & 7;
          const py = yPix & 7;
          const tileAddr = ((tile << 7) + (py << 4) + (px << 1) + 1) & 0xFFFF;
          color = this.vram[tileAddr];
        } else if (overMode === 3) {
          const px = srcX & 7;
          const py = srcY & 7;
          const tileAddr = ((py << 4) + (px << 1) + 1) & 0xFFFF;
          color = this.vram[tileAddr];
        }

        if (color !== 0) {
          this.plotPixel(x, y, this.cgram[color & 0xFF], 7, SOURCE_BG1, false, true);
        }

        lineX += stepX;
        lineY += stepY;
      }
    }
  }

  renderUnsupportedMode(mode) {
    for (let y = 0; y < SCREEN_HEIGHT; y += 1) {
      for (let x = 0; x < SCREEN_WIDTH; x += 1) {
        if (this.layerWindowDisabled(0, x, false)) {
          continue;
        }
        const checker = (((x >>> 3) ^ (y >>> 3)) & 1) ? 0x0E : 0x03;
        const color = this.cgram[checker] || ((checker << 10) | (checker << 5) | checker);
        this.plotPixel(x, y, color, 6, SOURCE_BG1, false, true);
      }
    }

    // Draw a small marker band showing current mode.
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < mode * 16 && x < SCREEN_WIDTH; x += 1) {
        this.plotPixel(x, y, 0x7FFF, 12, SOURCE_BG1, false, true);
      }
    }
  }

  renderDiagnosticFrame() {
    for (let y = 0; y < SCREEN_HEIGHT; y += 1) {
      for (let x = 0; x < SCREEN_WIDTH; x += 1) {
        const idx = (y * SCREEN_WIDTH) + x;
        const v = this.vram[((y << 8) + x) & 0xFFFF];
        const r = v;
        const g = ((x ^ y) & 0x1F) << 3;
        const b = ((v + x + y) & 0x1F) << 3;
        this.framebuffer[idx] = (0xFF << 24) | (b << 16) | (g << 8) | r;
      }
    }
  }

  getObjBaseBytes() {
    return (this.obsel & 0x07) * 0x4000;
  }

  getObjNameSelOffset() {
    return ((this.obsel >>> 3) & 0x03) * 0x2000;
  }

  getObjSizePair() {
    const mode = (this.obsel >>> 5) & 0x07;
    switch (mode) {
      case 0: return [[8, 8], [16, 16]];
      case 1: return [[8, 8], [32, 32]];
      case 2: return [[8, 8], [64, 64]];
      case 3: return [[16, 16], [32, 32]];
      case 4: return [[16, 16], [64, 64]];
      case 5: return [[32, 32], [64, 64]];
      case 6: return [[16, 32], [32, 64]]; // undocumented
      case 7: return [[16, 32], [32, 32]]; // undocumented
      default: return [[8, 8], [16, 16]];
    }
  }

  addObjTileNoCarry(tileIndex9, dx, dy) {
    const x = tileIndex9 & 0x0F;
    const y = (tileIndex9 >>> 4) & 0x0F;
    const yHigh = (tileIndex9 >>> 8) & 0x01;
    const nx = (x + dx) & 0x0F;
    const ny = (y + dy) & 0x0F;
    return (yHigh << 8) | (ny << 4) | nx;
  }

  drawObjLayer(prioMap = [0, 0, 0, 0], yStart = 0, yEnd = SCREEN_HEIGHT) {
    if (!this.renderUseLineState && (this.renderMask & 0x10) === 0) {
      return;
    }

    const base = this.getObjBaseBytes();
    const nameSelOffset = this.getObjNameSelOffset();

    // Draw low-priority OBJ first by iterating backwards (higher index behind lower index).
    for (let obj = 127; obj >= 0; obj -= 1) {
      const o = obj * 4;
      const xLow = this.oam[o];
      const y = this.oam[o + 1];
      const tile = this.oam[o + 2];
      const attr = this.oam[o + 3];

      const ext = this.oam[512 + (obj >>> 2)];
      const shift = (obj & 0x03) * 2;
      const xHigh = (ext >>> shift) & 0x01;
      const large = ((ext >>> (shift + 1)) & 0x01) !== 0;
      const xRaw = xLow | (xHigh << 8);
      const x = xRaw >= 256 ? xRaw - 512 : xRaw;

      const [smallSize, largeSize] = this.getObjSizePair();
      const [width, height] = large ? largeSize : smallSize;
      const tilesWide = width >>> 3;
      const tilesHigh = height >>> 3;

      const hFlip = (attr & 0x40) !== 0;
      const vFlip = (attr & 0x80) !== 0;
      const palette = (attr >>> 1) & 0x07;
      const prio = (attr >>> 4) & 0x03;
      const nameSel = attr & 0x01;
      const tileNum = tile & 0xFF;
      const tileStart = ((nameSel << 8) | tileNum) & 0x1FF;

      const charBase = base & 0xFFFF;

      for (let row = 0; row < tilesHigh; row += 1) {
        const srcRow = vFlip ? (tilesHigh - 1 - row) : row;
        for (let col = 0; col < tilesWide; col += 1) {
          const srcCol = hFlip ? (tilesWide - 1 - col) : col;
          const objTile = this.addObjTileNoCarry(tileStart, srcCol, srcRow) & 0x1FF;

          for (let py = 0; py < 8; py += 1) {
            const sy = (y + (row * 8) + py) & 0xFF;
            if (sy < yStart || sy >= yEnd || sy >= SCREEN_HEIGHT) {
              continue;
            }
            if ((this.getRenderMaskForLine(sy) & 0x10) === 0) {
              continue;
            }

            const ty = vFlip ? (7 - py) : py;

            for (let px = 0; px < 8; px += 1) {
              const sx = x + (col * 8) + px;
              if (sx < 0 || sx >= SCREEN_WIDTH) {
                continue;
              }
              if (this.layerWindowDisabled(4, sx, true)) {
                continue;
              }

              const tx = hFlip ? (7 - px) : px;
              const colorId = this.getObjTilePixel4bpp(charBase, nameSelOffset, objTile, tx, ty);
              if (colorId === 0) {
                continue;
              }

              const paletteIndex = 128 + (palette * 16) + colorId;
              this.plotPixel(
                sx,
                sy,
                this.cgram[paletteIndex & 0xFF],
                prioMap[prio] ?? 0,
                SOURCE_OBJ,
                palette >= 4,
                true
              );
            }
          }
        }
      }
    }
  }

  plotPixel(x, y, color, priority, source = SOURCE_BACKDROP, objHighPalette = false, opaque = true) {
    const i = (y * SCREEN_WIDTH) + x;
    if (priority >= this.renderPriorityBuffer[i]) {
      this.renderPriorityBuffer[i] = priority;
      this.renderColorBuffer[i] = color & 0x7FFF;
      this.renderSourceBuffer[i] = source & 0xFF;
      this.renderObjHighPaletteBuffer[i] = objHighPalette ? 1 : 0;
      if (this.renderOpaqueBuffer) {
        this.renderOpaqueBuffer[i] = opaque ? 1 : 0;
      }
    }
  }

  renderModeSegment(mode, yStart, yEnd, bgmodeReg) {
    if (mode === 0) {
      this.drawBgLayerMode0(3, 1, 8, yStart, yEnd);
      this.drawBgLayerMode0(2, 2, 9, yStart, yEnd);
      this.drawBgLayerMode0(1, 4, 10, yStart, yEnd);
      this.drawBgLayerMode0(0, 6, 11, yStart, yEnd);
      this.drawObjLayer([3, 5, 7, 12], yStart, yEnd);
      return;
    }

    if (mode === 1) {
      const bg3High = (bgmodeReg & 0x08) !== 0;
      // Approximate Mode 1 priority chart (Backdrop=0):
      // BG3.0b=1 BG3.0a=2 OBJ0=3 BG3.1b=4 OBJ1=5 BG2.0=6 BG1.0=7
      // OBJ2=8 BG2.1=9 BG1.1=10 OBJ3=11 BG3.1a(when enabled)=12
      this.drawBgLayerMode1(2, 2, 1, bg3High ? 12 : 4, yStart, yEnd);
      this.drawBgLayerMode1(1, 4, 6, 9, yStart, yEnd);
      this.drawBgLayerMode1(0, 4, 7, 10, yStart, yEnd);
      this.drawObjLayer([3, 5, 8, 11], yStart, yEnd);
      return;
    }

    if (mode === 7) {
      this.renderMode7Approx(yStart, yEnd);
      this.drawObjLayer([3, 5, 8, 11], yStart, yEnd);
      return;
    }

    this.renderUnsupportedMode(mode);
  }

  renderToActiveTarget() {
    let validLines = 0;
    if (this.lineBgmodeValid) {
      for (let y = 0; y < SCREEN_HEIGHT; y += 1) {
        if (this.lineBgmodeValid[y]) {
          validLines += 1;
        }
      }
    }
    this.renderUseLineState = !!this.lineBgmode && validLines >= (SCREEN_HEIGHT - 8);

    if (!this.renderUseLineState) {
      const mode = this.bgmode & 0x07;
      this.renderModeSegment(mode, 0, SCREEN_HEIGHT, this.bgmode & 0xFF);
      return;
    }

    let y = 0;
    while (y < SCREEN_HEIGHT) {
      if ((this.lineBgmodeValid[y] & 1) === 0) {
        y += 1;
        continue;
      }
      const bgmodeReg = this.lineBgmode[y] & 0xFF;
      const mode = bgmodeReg & 0x07;
      let yEnd = y + 1;
      while (yEnd < SCREEN_HEIGHT && (this.lineBgmodeValid[yEnd] & 1) !== 0 && (this.lineBgmode[yEnd] & 0xFF) === bgmodeReg) {
        yEnd += 1;
      }
      this.renderModeSegment(mode, y, yEnd, bgmodeReg);
      y = yEnd;
    }
  }

  colorMathControlEnabledAtX(x, cgwsel = this.cgwsel) {
    const mode = (cgwsel >>> 4) & 0x03;
    if (mode === 0) {
      return true;
    }
    if (mode === 3) {
      return false;
    }
    // Window-qualified color math modes are treated as enabled globally until
    // full window+HDMA timing support exists.
    return true;
  }

  forceMainBlackAtX(x, cgwsel = this.cgwsel) {
    const mode = (cgwsel >>> 6) & 0x03;
    if (mode === 0) {
      return false;
    }
    if (mode === 3) {
      return true;
    }
    // Window-qualified forced-black modes are ignored without window timing.
    return false;
  }

  sourceMathEnabled(source, objHighPalette, cgadsub = this.cgadsub) {
    switch (source) {
      case SOURCE_BG1:
        return (cgadsub & 0x01) !== 0;
      case SOURCE_BG2:
        return (cgadsub & 0x02) !== 0;
      case SOURCE_BG3:
        return (cgadsub & 0x04) !== 0;
      case SOURCE_BG4:
        return (cgadsub & 0x08) !== 0;
      case SOURCE_OBJ:
        return objHighPalette && ((cgadsub & 0x10) !== 0);
      case SOURCE_BACKDROP:
        return (cgadsub & 0x20) !== 0;
      default:
        return false;
    }
  }

  composeFrame() {
    let validLines = 0;
    if (this.lineBgmodeValid) {
      for (let y = 0; y < SCREEN_HEIGHT; y += 1) {
        if (this.lineBgmodeValid[y]) {
          validLines += 1;
        }
      }
    }
    const useLineState = !!this.lineBgmode && validLines >= (SCREEN_HEIGHT - 8);

    let i = 0;
    for (let y = 0; y < SCREEN_HEIGHT; y += 1) {
      const hasLine = useLineState && this.lineBgmodeValid && (this.lineBgmodeValid[y] & 1) !== 0;
      const inidisp = hasLine ? this.lineInidisp[y] : this.inidisp;
      const cgwsel = hasLine ? this.lineCgwsel[y] : this.cgwsel;
      const cgadsub = hasLine ? this.lineCgadsub[y] : this.cgadsub;
      const coldata = hasLine ? this.lineColdata[y] : this.coldata;
      const brightness = inidisp & 0x0F;
      const subtract = (cgadsub & 0x80) !== 0;
      const subBgObjEnabled = (cgwsel & 0x02) !== 0;

      for (let x = 0; x < SCREEN_WIDTH; x += 1, i += 1) {
        const forceBlack = this.forceMainBlackAtX(x, cgwsel);
        const mainColorRaw = this.mainColorBuffer[i] & 0x7FFF;
        const mainColor = forceBlack ? 0 : mainColorRaw;
        const mainSource = this.mainSourceBuffer[i];
        const mainObjHighPalette = this.mainObjHighPaletteBuffer[i] !== 0;

        let outColor = mainColor;
        if (this.colorMathControlEnabledAtX(x, cgwsel) && this.sourceMathEnabled(mainSource, mainObjHighPalette, cgadsub)) {
          let half = (cgadsub & 0x40) !== 0;
          if (forceBlack) {
            half = false;
          } else {
            const subOpaque = this.subOpaqueBuffer[i] !== 0;
            if (half && subBgObjEnabled && !subOpaque) {
              half = false;
            }
          }
          let subColor = this.subColorBuffer[i] & 0x7FFF;
          if (!subBgObjEnabled || this.subSourceBuffer[i] === SOURCE_BACKDROP) {
            subColor = coldata & 0x7FFF;
          }
          outColor = applyColorMath(mainColor, subColor, subtract, half);
        }

        this.framebuffer[i] = bgr555ToRgba32(outColor, brightness);
      }
    }
  }

  renderFrame() {
    if (this.inidisp & 0x80) {
      this.framebuffer.fill(0xFF000000);
      return this.framebuffer;
    }

    this.ensureRenderBuffers();
    this.updateWindowMasks();

    this.initRenderTargetBuffers(
      this.mainColorBuffer,
      this.mainPriorityBuffer,
      this.mainSourceBuffer,
      this.mainObjHighPaletteBuffer,
      null,
      this.cgram[0] & 0x7FFF,
      true
    );
    this.beginRenderTarget(
      this.tm,
      this.tmw,
      this.mainColorBuffer,
      this.mainPriorityBuffer,
      this.mainSourceBuffer,
      this.mainObjHighPaletteBuffer,
      null,
      true,
      false
    );
    this.renderToActiveTarget();
    this.clearRenderTarget();

    const subBgObjEnabled = (this.cgwsel & 0x02) !== 0;
    this.initRenderTargetBuffers(
      this.subColorBuffer,
      this.subPriorityBuffer,
      this.subSourceBuffer,
      this.subObjHighPaletteBuffer,
      this.subOpaqueBuffer,
      this.coldata & 0x7FFF,
      !subBgObjEnabled
    );
    this.beginRenderTarget(
      subBgObjEnabled ? this.ts : 0,
      this.tsw,
      this.subColorBuffer,
      this.subPriorityBuffer,
      this.subSourceBuffer,
      this.subObjHighPaletteBuffer,
      this.subOpaqueBuffer,
      !subBgObjEnabled,
      true
    );
    if (subBgObjEnabled) {
      this.renderToActiveTarget();
    }
    this.clearRenderTarget();

    this.composeFrame();
    return this.framebuffer;
  }
}
