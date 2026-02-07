
import { sign8, sign16, u24 } from "./util.js";

const FLAG_N = 0x80;
const FLAG_V = 0x40;
const FLAG_M = 0x20;
const FLAG_X = 0x10;
const FLAG_D = 0x08;
const FLAG_I = 0x04;
const FLAG_Z = 0x02;
const FLAG_C = 0x01;

function wrap16(addr) {
  return addr & 0xFFFF;
}

function wrapPage(addr, add = 1) {
  return (addr & 0xFF00) | ((addr + add) & 0xFF);
}

function bcd8ToInt(v) {
  return (((v >>> 4) & 0x0F) * 10) + (v & 0x0F);
}

function intToBcd8(v) {
  const n = ((v % 100) + 100) % 100;
  return (((Math.floor(n / 10) % 10) << 4) | (n % 10)) & 0xFF;
}

function bcd16ToInt(v) {
  return (((v >>> 12) & 0x0F) * 1000)
    + (((v >>> 8) & 0x0F) * 100)
    + (((v >>> 4) & 0x0F) * 10)
    + (v & 0x0F);
}

function intToBcd16(v) {
  const n = ((v % 10000) + 10000) % 10000;
  const d3 = Math.floor(n / 1000) % 10;
  const d2 = Math.floor(n / 100) % 10;
  const d1 = Math.floor(n / 10) % 10;
  const d0 = n % 10;
  return ((d3 << 12) | (d2 << 8) | (d1 << 4) | d0) & 0xFFFF;
}

function adcBcdNibbles(a, b, carryIn, nibbles) {
  let carry = carryIn ? 1 : 0;
  let result = 0;
  let topA = 0;
  let topB = 0;
  let topR = 0;

  for (let i = 0; i < nibbles; i += 1) {
    const shift = i * 4;
    const an = (a >>> shift) & 0x0F;
    const bn = (b >>> shift) & 0x0F;
    let sum = an + bn + carry;

    if (i === nibbles - 1) {
      topA = an;
      topB = bn;
      topR = sum & 0x0F;
    }

    if (sum > 9) {
      sum += 6;
    }

    carry = sum > 0x0F ? 1 : 0;
    result |= (sum & 0x0F) << shift;
  }

  const width = nibbles * 4;
  const mask = (1 << width) - 1;
  const overflow = ((~(topA ^ topB) & (topA ^ topR)) & 0x08) !== 0;

  return {
    result: result & mask,
    carry: carry !== 0,
    overflow,
  };
}

function sbcBcdNibbles(a, b, carryIn, nibbles) {
  let borrow = carryIn ? 0 : 1;
  let result = 0;
  let topA = 0;
  let topB = 0;
  let topR = 0;

  for (let i = 0; i < nibbles; i += 1) {
    const shift = i * 4;
    const an = (a >>> shift) & 0x0F;
    const bn = (b >>> shift) & 0x0F;
    let diff = an - bn - borrow;

    if (i === nibbles - 1) {
      topA = an;
      topB = bn;
      topR = diff & 0x0F;
    }

    if (diff < 0) {
      diff -= 6;
      borrow = 1;
    } else {
      borrow = 0;
    }

    result |= (diff & 0x0F) << shift;
  }

  const width = nibbles * 4;
  const mask = (1 << width) - 1;
  const overflow = (((topA ^ topB) & (topA ^ topR)) & 0x08) !== 0;

  return {
    result: result & mask,
    carry: borrow === 0,
    overflow,
  };
}

export class CPU65C816 {
  constructor(bus) {
    this.bus = bus;
    this.reset();
  }

  reset() {
    this.a = 0;
    this.x = 0;
    this.y = 0;
    this.s = 0x01FF;
    this.d = 0;
    this.db = 0;
    this.pb = 0;
    this.p = FLAG_M | FLAG_X | FLAG_I;
    this.e = true;
    this.waiting = false;
    this.stopped = false;
    this.pendingNmi = false;
    this.pendingIrq = false;
    this.cycles = 0;
    this.executed = 0;
    this.unimplementedOpcodes = 0;
    this.pc = this.read16(0x00FFFC);
  }

  isM8() {
    return this.e || ((this.p & FLAG_M) !== 0);
  }

  isX8() {
    return this.e || ((this.p & FLAG_X) !== 0);
  }

  setFlag(mask, enabled) {
    if (enabled) {
      this.p |= mask;
    } else {
      this.p &= ~mask;
    }
  }

  getFlag(mask) {
    return (this.p & mask) !== 0;
  }

  setNZ8(value) {
    const v = value & 0xFF;
    this.setFlag(FLAG_Z, v === 0);
    this.setFlag(FLAG_N, (v & 0x80) !== 0);
  }

  setNZ16(value) {
    const v = value & 0xFFFF;
    this.setFlag(FLAG_Z, v === 0);
    this.setFlag(FLAG_N, (v & 0x8000) !== 0);
  }

  setP(value) {
    this.p = value & 0xFF;
    if (this.e) {
      this.p |= FLAG_M | FLAG_X;
      this.x &= 0x00FF;
      this.y &= 0x00FF;
      this.s = 0x0100 | (this.s & 0xFF);
    } else if (this.isX8()) {
      this.x &= 0x00FF;
      this.y &= 0x00FF;
    }
  }

  read8(addr) {
    return this.bus.read(u24(addr));
  }

  read16(addr) {
    const lo = this.read8(addr);
    const hi = this.read8(u24(addr + 1));
    return lo | (hi << 8);
  }

  write8(addr, value) {
    this.bus.write(u24(addr), value & 0xFF);
  }

  write16(addr, value) {
    this.write8(addr, value & 0xFF);
    this.write8(u24(addr + 1), (value >>> 8) & 0xFF);
  }

  fetch8() {
    const value = this.read8((this.pb << 16) | this.pc);
    this.pc = (this.pc + 1) & 0xFFFF;
    return value;
  }

  fetch16() {
    const lo = this.fetch8();
    const hi = this.fetch8();
    return lo | (hi << 8);
  }

  fetch24() {
    const lo = this.fetch8();
    const hi = this.fetch8();
    const bank = this.fetch8();
    return lo | (hi << 8) | (bank << 16);
  }

  push8(value) {
    if (this.e) {
      this.write8(0x0100 | (this.s & 0xFF), value);
      this.s = 0x0100 | ((this.s - 1) & 0xFF);
    } else {
      this.write8(this.s, value);
      this.s = (this.s - 1) & 0xFFFF;
    }
  }

  push16(value) {
    this.push8((value >>> 8) & 0xFF);
    this.push8(value & 0xFF);
  }

  push16WithEmuZeroPageTail(value) {
    if (!this.e) {
      this.push16(value);
      return;
    }
    this.write8(0x0100 | (this.s & 0xFF), (value >>> 8) & 0xFF);
    this.s = 0x0100 | ((this.s - 1) & 0xFF);
    this.write8(this.s & 0xFF, value & 0xFF);
    this.s = 0x0100 | ((this.s - 1) & 0xFF);
  }

  pull8() {
    if (this.e) {
      this.s = 0x0100 | ((this.s + 1) & 0xFF);
      return this.read8(0x0100 | (this.s & 0xFF));
    }
    this.s = (this.s + 1) & 0xFFFF;
    return this.read8(this.s);
  }

  pull16() {
    const lo = this.pull8();
    const hi = this.pull8();
    return lo | (hi << 8);
  }

  immediateM() {
    return this.isM8() ? this.fetch8() : this.fetch16();
  }

  immediateX() {
    return this.isX8() ? this.fetch8() : this.fetch16();
  }

  directAddress(offset, index = 0) {
    const off = offset & 0xFF;
    const idx = index & 0xFFFF;

    // In emulation mode with DL=0, indexed direct-page addressing wraps
    // within the direct page ($xx00-$xxFF).
    if (this.e && ((this.d & 0xFF) === 0)) {
      return (this.d & 0xFF00) | ((off + idx) & 0xFF);
    }

    return (this.d + off + idx) & 0xFFFF;
  }

  addrDp() {
    return this.directAddress(this.fetch8());
  }

  addrDpX() {
    return this.directAddress(this.fetch8(), this.x & (this.isX8() ? 0xFF : 0xFFFF));
  }

  addrDpY() {
    return this.directAddress(this.fetch8(), this.y & (this.isX8() ? 0xFF : 0xFFFF));
  }

  addrAbs() {
    const abs = this.fetch16();
    return (this.db << 16) | abs;
  }

  addrAbsX() {
    const abs = this.fetch16();
    const x = this.x & (this.isX8() ? 0xFF : 0xFFFF);
    const sum = abs + x;
    const bank = (this.db + ((sum >>> 16) & 1)) & 0xFF;
    return (bank << 16) | (sum & 0xFFFF);
  }

  addrAbsY() {
    const abs = this.fetch16();
    const y = this.y & (this.isX8() ? 0xFF : 0xFFFF);
    const sum = abs + y;
    const bank = (this.db + ((sum >>> 16) & 1)) & 0xFF;
    return (bank << 16) | (sum & 0xFFFF);
  }

  addrAbsLong() {
    return this.fetch24();
  }

  addrAbsLongX() {
    const addr = this.fetch24();
    return u24(addr + (this.x & (this.isX8() ? 0xFF : 0xFFFF)));
  }

  addrDpIndirect() {
    const dp = this.addrDp();
    const hiAddr = (this.e && ((this.d & 0xFF) !== 0))
      ? ((dp + 1) & 0xFFFF)
      : wrapPage(dp, 1);
    const lo = this.read8(dp);
    const hi = this.read8(hiAddr);
    return (this.db << 16) | (lo | (hi << 8));
  }

  addrDpIndirectLong() {
    const dp = this.addrDp();
    const lo = this.read8(dp);
    const hi = this.read8((dp + 1) & 0xFFFF);
    const bank = this.read8((dp + 2) & 0xFFFF);
    return lo | (hi << 8) | (bank << 16);
  }

  addrDpIndexedIndirectX() {
    const dp = this.directAddress(this.fetch8(), this.x & (this.isX8() ? 0xFF : 0xFFFF));
    const lo = this.read8(dp);
    const hi = this.read8(wrapPage(dp, 1));
    return (this.db << 16) | (lo | (hi << 8));
  }

  addrDpIndirectIndexedY() {
    const dp = this.addrDp();
    const hiAddr = (this.e && ((this.d & 0xFF) !== 0))
      ? ((dp + 1) & 0xFFFF)
      : wrapPage(dp, 1);
    const lo = this.read8(dp);
    const hi = this.read8(hiAddr);
    const base = lo | (hi << 8);
    const y = this.y & (this.isX8() ? 0xFF : 0xFFFF);
    const sum = base + y;
    const bank = (this.db + ((sum >>> 16) & 1)) & 0xFF;
    return (bank << 16) | (sum & 0xFFFF);
  }

  addrDpIndirectLongIndexedY() {
    const base = this.addrDpIndirectLong();
    return u24(base + (this.y & (this.isX8() ? 0xFF : 0xFFFF)));
  }

  addrStackRelative() {
    const disp = this.fetch8();
    return (this.s + disp) & 0xFFFF;
  }

  addrStackRelativeIndirectY() {
    const sr = this.addrStackRelative();
    const lo = this.read8(sr);
    const hi = this.read8(wrap16(sr + 1));
    const base = lo | (hi << 8);
    const y = this.y & (this.isX8() ? 0xFF : 0xFFFF);
    const sum = base + y;
    const bank = (this.db + ((sum >>> 16) & 1)) & 0xFF;
    return (bank << 16) | (sum & 0xFFFF);
  }

  addrAbsIndirectJmp() {
    const pointer = this.fetch16();
    const lo = this.read8(pointer);
    const hi = this.read8((pointer + 1) & 0xFFFF);
    return lo | (hi << 8);
  }

  addrAbsIndexedIndirectJmp() {
    const pointer = (this.fetch16() + (this.x & (this.isX8() ? 0xFF : 0xFFFF))) & 0xFFFF;
    const lo = this.read8((this.pb << 16) | pointer);
    const hi = this.read8((this.pb << 16) | ((pointer + 1) & 0xFFFF));
    return lo | (hi << 8);
  }

  addrAbsIndirectLongJmp() {
    const pointer = this.fetch16();
    const lo = this.read8(pointer);
    const hi = this.read8((pointer + 1) & 0xFFFF);
    const bank = this.read8((pointer + 2) & 0xFFFF);
    return lo | (hi << 8) | (bank << 16);
  }

  branchIf(condition) {
    const rel = sign8(this.fetch8());
    if (condition) {
      this.pc = (this.pc + rel) & 0xFFFF;
      return 3;
    }
    return 2;
  }

  branchLong() {
    const rel = sign16(this.fetch16());
    this.pc = (this.pc + rel) & 0xFFFF;
    return 4;
  }

  setA8(value) {
    this.a = (this.a & 0xFF00) | (value & 0xFF);
  }

  setA16(value) {
    this.a = value & 0xFFFF;
  }

  setX(value) {
    this.x = this.isX8() ? (value & 0xFF) : (value & 0xFFFF);
  }

  setY(value) {
    this.y = this.isX8() ? (value & 0xFF) : (value & 0xFFFF);
  }
  readMemM(addr) {
    return this.isM8() ? this.read8(addr) : this.read16(addr);
  }

  writeMemM(addr, value) {
    if (this.isM8()) {
      this.write8(addr, value);
    } else {
      this.write16(addr, value);
    }
  }

  readMemX(addr) {
    return this.isX8() ? this.read8(addr) : this.read16(addr);
  }

  writeMemX(addr, value) {
    if (this.isX8()) {
      this.write8(addr, value);
    } else {
      this.write16(addr, value);
    }
  }

  opLDA(value) {
    if (this.isM8()) {
      this.setA8(value);
      this.setNZ8(this.a);
    } else {
      this.setA16(value);
      this.setNZ16(this.a);
    }
  }

  opLDX(value) {
    this.setX(value);
    if (this.isX8()) {
      this.setNZ8(this.x);
    } else {
      this.setNZ16(this.x);
    }
  }

  opLDY(value) {
    this.setY(value);
    if (this.isX8()) {
      this.setNZ8(this.y);
    } else {
      this.setNZ16(this.y);
    }
  }

  opADC(value) {
    if (this.isM8()) {
      const a = this.a & 0xFF;
      const b = value & 0xFF;
      const c = this.getFlag(FLAG_C) ? 1 : 0;
      const bin = a + b + c;
      const outBin = bin & 0xFF;
      let out = outBin;

      if (this.getFlag(FLAG_D)) {
        const dec = adcBcdNibbles(a, b, c !== 0, 2);
        out = dec.result & 0xFF;
        this.setFlag(FLAG_C, dec.carry);
        this.setFlag(FLAG_V, dec.overflow);
      } else {
        this.setFlag(FLAG_C, bin > 0xFF);
        this.setFlag(FLAG_V, ((~(a ^ b) & (a ^ outBin)) & 0x80) !== 0);
      }

      this.setA8(out);
      this.setNZ8(out);
    } else {
      const a = this.a & 0xFFFF;
      const b = value & 0xFFFF;
      const c = this.getFlag(FLAG_C) ? 1 : 0;
      const bin = a + b + c;
      const outBin = bin & 0xFFFF;
      let out = outBin;

      if (this.getFlag(FLAG_D)) {
        const dec = adcBcdNibbles(a, b, c !== 0, 4);
        out = dec.result & 0xFFFF;
        this.setFlag(FLAG_C, dec.carry);
        this.setFlag(FLAG_V, dec.overflow);
      } else {
        this.setFlag(FLAG_C, bin > 0xFFFF);
        this.setFlag(FLAG_V, ((~(a ^ b) & (a ^ outBin)) & 0x8000) !== 0);
      }

      this.setA16(out);
      this.setNZ16(out);
    }
  }

  opSBC(value) {
    if (this.isM8()) {
      const a = this.a & 0xFF;
      const b = value & 0xFF;
      const borrow = this.getFlag(FLAG_C) ? 0 : 1;
      const bin = a - b - borrow;
      const outBin = bin & 0xFF;
      let out = outBin;

      if (this.getFlag(FLAG_D)) {
        const dec = sbcBcdNibbles(a, b, borrow === 0, 2);
        out = dec.result & 0xFF;
        this.setFlag(FLAG_C, dec.carry);
        this.setFlag(FLAG_V, dec.overflow);
      } else {
        this.setFlag(FLAG_C, bin >= 0);
        this.setFlag(FLAG_V, (((a ^ b) & (a ^ outBin)) & 0x80) !== 0);
      }

      this.setA8(out);
      this.setNZ8(out);
    } else {
      const a = this.a & 0xFFFF;
      const b = value & 0xFFFF;
      const borrow = this.getFlag(FLAG_C) ? 0 : 1;
      const bin = a - b - borrow;
      const outBin = bin & 0xFFFF;
      let out = outBin;

      if (this.getFlag(FLAG_D)) {
        const dec = sbcBcdNibbles(a, b, borrow === 0, 4);
        out = dec.result & 0xFFFF;
        this.setFlag(FLAG_C, dec.carry);
        this.setFlag(FLAG_V, dec.overflow);
      } else {
        this.setFlag(FLAG_C, bin >= 0);
        this.setFlag(FLAG_V, (((a ^ b) & (a ^ outBin)) & 0x8000) !== 0);
      }

      this.setA16(out);
      this.setNZ16(out);
    }
  }

  opCMP(registerValue, value, width8) {
    if (width8) {
      const a = registerValue & 0xFF;
      const b = value & 0xFF;
      const res = (a - b) & 0x1FF;
      this.setFlag(FLAG_C, a >= b);
      this.setNZ8(res & 0xFF);
    } else {
      const a = registerValue & 0xFFFF;
      const b = value & 0xFFFF;
      const res = (a - b) & 0x1FFFF;
      this.setFlag(FLAG_C, a >= b);
      this.setNZ16(res & 0xFFFF);
    }
  }

  opBIT(value) {
    if (this.isM8()) {
      const a = this.a & 0xFF;
      const v = value & 0xFF;
      this.setFlag(FLAG_Z, (a & v) === 0);
      this.setFlag(FLAG_N, (v & 0x80) !== 0);
      this.setFlag(FLAG_V, (v & 0x40) !== 0);
    } else {
      const a = this.a & 0xFFFF;
      const v = value & 0xFFFF;
      this.setFlag(FLAG_Z, (a & v) === 0);
      this.setFlag(FLAG_N, (v & 0x8000) !== 0);
      this.setFlag(FLAG_V, (v & 0x4000) !== 0);
    }
  }

  opTRB(addr) {
    const mem = this.readMemM(addr);
    const a = this.isM8() ? (this.a & 0xFF) : this.a;
    this.setFlag(FLAG_Z, (a & mem) === 0);
    this.writeMemM(addr, mem & (~a));
  }

  opTSB(addr) {
    const mem = this.readMemM(addr);
    const a = this.isM8() ? (this.a & 0xFF) : this.a;
    this.setFlag(FLAG_Z, (a & mem) === 0);
    this.writeMemM(addr, mem | a);
  }

  doInterrupt(vectorAddr, breakFlag) {
    if (this.e) {
      this.push8((this.pc >>> 8) & 0xFF);
      this.push8(this.pc & 0xFF);
      const p = ((this.p | FLAG_M | FLAG_X) & 0xEF) | (breakFlag ? 0x10 : 0);
      this.push8(p);
    } else {
      this.push8(this.pb);
      this.push8((this.pc >>> 8) & 0xFF);
      this.push8(this.pc & 0xFF);
      this.push8(this.p);
    }
    this.setFlag(FLAG_D, false);
    this.setFlag(FLAG_I, true);
    this.pb = 0;
    this.pc = this.read16(vectorAddr);
  }

  requestNmi() {
    this.pendingNmi = true;
  }

  requestIrq() {
    this.pendingIrq = true;
  }

  handleInterrupts() {
    if (this.pendingNmi) {
      this.pendingNmi = false;
      this.waiting = false;
      const vector = this.e ? 0x00FFFA : 0x00FFEA;
      this.doInterrupt(vector, false);
      return 7;
    }
    if (this.pendingIrq && !this.getFlag(FLAG_I)) {
      this.pendingIrq = false;
      this.waiting = false;
      const vector = this.e ? 0x00FFFE : 0x00FFEE;
      this.doInterrupt(vector, false);
      return 7;
    }
    return 0;
  }

  readMOperandByOpcodeAddressing(opcode) {
    switch (opcode) {
      case 0x09: case 0x29: case 0x49: case 0x69: case 0x89: case 0xA9: case 0xC9: case 0xE9:
        return this.immediateM();
      case 0x05: case 0x25: case 0x45: case 0x65: case 0xA5: case 0xC5: case 0xE5:
        return this.readMemM(this.addrDp());
      case 0x12: case 0x32: case 0x52: case 0x72: case 0x92: case 0xB2: case 0xD2: case 0xF2:
        return this.readMemM(this.addrDpIndirect());
      case 0x15: case 0x35: case 0x55: case 0x75: case 0x95: case 0xB5: case 0xD5: case 0xF5:
        return this.readMemM(this.addrDpX());
      case 0x0D: case 0x2D: case 0x4D: case 0x6D: case 0x8D: case 0xAD: case 0xCD: case 0xED:
        return this.readMemM(this.addrAbs());
      case 0x1D: case 0x3D: case 0x5D: case 0x7D: case 0x9D: case 0xBD: case 0xDD: case 0xFD:
        return this.readMemM(this.addrAbsX());
      case 0x19: case 0x39: case 0x59: case 0x79: case 0x99: case 0xB9: case 0xD9: case 0xF9:
        return this.readMemM(this.addrAbsY());
      case 0x0F: case 0x2F: case 0x4F: case 0x6F: case 0x8F: case 0xAF: case 0xCF: case 0xEF:
        return this.readMemM(this.addrAbsLong());
      case 0x1F: case 0x3F: case 0x5F: case 0x7F: case 0x9F: case 0xBF: case 0xDF: case 0xFF:
        return this.readMemM(this.addrAbsLongX());
      case 0x01: case 0x21: case 0x41: case 0x61: case 0x81: case 0xA1: case 0xC1: case 0xE1:
        return this.readMemM(this.addrDpIndexedIndirectX());
      case 0x11: case 0x31: case 0x51: case 0x71: case 0x91: case 0xB1: case 0xD1: case 0xF1:
        return this.readMemM(this.addrDpIndirectIndexedY());
      case 0x07: case 0x27: case 0x47: case 0x67: case 0x87: case 0xA7: case 0xC7: case 0xE7:
        return this.readMemM(this.addrDpIndirectLong());
      case 0x17: case 0x37: case 0x57: case 0x77: case 0x97: case 0xB7: case 0xD7: case 0xF7:
        return this.readMemM(this.addrDpIndirectLongIndexedY());
      case 0x03: case 0x23: case 0x43: case 0x63: case 0x83: case 0xA3: case 0xC3: case 0xE3:
        return this.readMemM(this.addrStackRelative());
      case 0x13: case 0x33: case 0x53: case 0x73: case 0x93: case 0xB3: case 0xD3: case 0xF3:
        return this.readMemM(this.addrStackRelativeIndirectY());
      default:
        return 0;
    }
  }

  writeMOperandByOpcodeAddressing(opcode, value) {
    switch (opcode) {
      case 0x85: this.writeMemM(this.addrDp(), value); break;
      case 0x92: this.writeMemM(this.addrDpIndirect(), value); break;
      case 0x95: this.writeMemM(this.addrDpX(), value); break;
      case 0x8D: this.writeMemM(this.addrAbs(), value); break;
      case 0x9D: this.writeMemM(this.addrAbsX(), value); break;
      case 0x99: this.writeMemM(this.addrAbsY(), value); break;
      case 0x8F: this.writeMemM(this.addrAbsLong(), value); break;
      case 0x9F: this.writeMemM(this.addrAbsLongX(), value); break;
      case 0x81: this.writeMemM(this.addrDpIndexedIndirectX(), value); break;
      case 0x91: this.writeMemM(this.addrDpIndirectIndexedY(), value); break;
      case 0x87: this.writeMemM(this.addrDpIndirectLong(), value); break;
      case 0x97: this.writeMemM(this.addrDpIndirectLongIndexedY(), value); break;
      case 0x83: this.writeMemM(this.addrStackRelative(), value); break;
      case 0x93: this.writeMemM(this.addrStackRelativeIndirectY(), value); break;
      default:
        break;
    }
  }

  step() {
    if (this.stopped) {
      this.cycles += 1;
      return 1;
    }

    const interruptCycles = this.handleInterrupts();
    if (interruptCycles > 0) {
      this.cycles += interruptCycles;
      return interruptCycles;
    }

    if (this.waiting) {
      this.cycles += 1;
      return 1;
    }

    const opcode = this.fetch8();
    this.executed += 1;
    let cycles = 2;

    switch (opcode) {
      case 0x00: {
        this.fetch8();
        const vector = this.e ? 0x00FFFE : 0x00FFE6;
        this.doInterrupt(vector, true);
        cycles = 8;
        break;
      }
      case 0x02: {
        this.fetch8();
        const vector = this.e ? 0x00FFF4 : 0x00FFE4;
        this.doInterrupt(vector, true);
        cycles = 8;
        break;
      }
      case 0x42:
        // WDM consumes an immediate signature byte.
        this.fetch8();
        cycles = 2;
        break;
      case 0xEA:
        cycles = 2;
        break;

      case 0x09: case 0x05: case 0x12: case 0x15: case 0x0D: case 0x1D: case 0x19: case 0x0F: case 0x1F:
      case 0x01: case 0x11: case 0x07: case 0x17: case 0x03: case 0x13: {
        const val = this.readMOperandByOpcodeAddressing(opcode);
        const result = this.isM8() ? ((this.a & 0xFF) | (val & 0xFF)) : (this.a | val);
        if (this.isM8()) {
          this.setA8(result);
          this.setNZ8(result);
        } else {
          this.setA16(result);
          this.setNZ16(result);
        }
        cycles = 4;
        break;
      }
      case 0x29: case 0x25: case 0x32: case 0x35: case 0x2D: case 0x3D: case 0x39: case 0x2F: case 0x3F:
      case 0x21: case 0x31: case 0x27: case 0x37: case 0x23: case 0x33: {
        const val = this.readMOperandByOpcodeAddressing(opcode);
        const result = this.isM8() ? ((this.a & 0xFF) & (val & 0xFF)) : (this.a & val);
        if (this.isM8()) {
          this.setA8(result);
          this.setNZ8(result);
        } else {
          this.setA16(result);
          this.setNZ16(result);
        }
        cycles = 4;
        break;
      }
      case 0x49: case 0x45: case 0x52: case 0x55: case 0x4D: case 0x5D: case 0x59: case 0x4F: case 0x5F:
      case 0x41: case 0x51: case 0x47: case 0x57: case 0x43: case 0x53: {
        const val = this.readMOperandByOpcodeAddressing(opcode);
        const result = this.isM8() ? ((this.a & 0xFF) ^ (val & 0xFF)) : (this.a ^ val);
        if (this.isM8()) {
          this.setA8(result);
          this.setNZ8(result);
        } else {
          this.setA16(result);
          this.setNZ16(result);
        }
        cycles = 4;
        break;
      }
      case 0x69: case 0x65: case 0x72: case 0x75: case 0x6D: case 0x7D: case 0x79: case 0x6F: case 0x7F:
      case 0x61: case 0x71: case 0x67: case 0x77: case 0x63: case 0x73:
        this.opADC(this.readMOperandByOpcodeAddressing(opcode));
        cycles = 4;
        break;
      case 0xE9: case 0xE5: case 0xF2: case 0xF5: case 0xED: case 0xFD: case 0xF9: case 0xEF: case 0xFF:
      case 0xE1: case 0xF1: case 0xE7: case 0xF7: case 0xE3: case 0xF3:
        this.opSBC(this.readMOperandByOpcodeAddressing(opcode));
        cycles = 4;
        break;
      case 0xC9: case 0xC5: case 0xD2: case 0xD5: case 0xCD: case 0xDD: case 0xD9: case 0xCF: case 0xDF:
      case 0xC1: case 0xD1: case 0xC7: case 0xD7: case 0xC3: case 0xD3:
        this.opCMP(this.a, this.readMOperandByOpcodeAddressing(opcode), this.isM8());
        cycles = 4;
        break;
      case 0xA9: case 0xA5: case 0xB2: case 0xB5: case 0xAD: case 0xBD: case 0xB9: case 0xAF: case 0xBF:
      case 0xA1: case 0xB1: case 0xA7: case 0xB7: case 0xA3: case 0xB3:
        this.opLDA(this.readMOperandByOpcodeAddressing(opcode));
        cycles = 4;
        break;
      case 0x89: {
        const value = this.immediateM();
        if (this.isM8()) {
          this.setFlag(FLAG_Z, ((this.a & 0xFF) & (value & 0xFF)) === 0);
        } else {
          this.setFlag(FLAG_Z, (this.a & value) === 0);
        }
        cycles = 2;
        break;
      }
      case 0x24: case 0x2C: case 0x34: case 0x3C: {
        let addr;
        if (opcode === 0x24) {
          addr = this.addrDp();
        } else if (opcode === 0x2C) {
          addr = this.addrAbs();
        } else if (opcode === 0x34) {
          addr = this.addrDpX();
        } else {
          addr = this.addrAbsX();
        }
        this.opBIT(this.readMemM(addr));
        cycles = 4;
        break;
      }

      case 0x85: case 0x92: case 0x95: case 0x8D: case 0x9D: case 0x99: case 0x8F: case 0x9F:
      case 0x81: case 0x91: case 0x87: case 0x97: case 0x83: case 0x93:
        this.writeMOperandByOpcodeAddressing(opcode, this.isM8() ? (this.a & 0xFF) : this.a);
        cycles = 4;
        break;
      case 0x64:
        this.writeMemM(this.addrDp(), 0);
        cycles = 3;
        break;
      case 0x74:
        this.writeMemM(this.addrDpX(), 0);
        cycles = 4;
        break;
      case 0x9C:
        this.writeMemM(this.addrAbs(), 0);
        cycles = 4;
        break;
      case 0x9E:
        this.writeMemM(this.addrAbsX(), 0);
        cycles = 5;
        break;

      case 0xA2: this.opLDX(this.immediateX()); cycles = 3; break;
      case 0xA6: this.opLDX(this.readMemX(this.addrDp())); cycles = 3; break;
      case 0xB6: this.opLDX(this.readMemX(this.addrDpY())); cycles = 4; break;
      case 0xAE: this.opLDX(this.readMemX(this.addrAbs())); cycles = 4; break;
      case 0xBE: this.opLDX(this.readMemX(this.addrAbsY())); cycles = 4; break;

      case 0xA0: this.opLDY(this.immediateX()); cycles = 3; break;
      case 0xA4: this.opLDY(this.readMemX(this.addrDp())); cycles = 3; break;
      case 0xB4: this.opLDY(this.readMemX(this.addrDpX())); cycles = 4; break;
      case 0xAC: this.opLDY(this.readMemX(this.addrAbs())); cycles = 4; break;
      case 0xBC: this.opLDY(this.readMemX(this.addrAbsX())); cycles = 4; break;

      case 0x86: this.writeMemX(this.addrDp(), this.x); cycles = 3; break;
      case 0x96: this.writeMemX(this.addrDpY(), this.x); cycles = 4; break;
      case 0x8E: this.writeMemX(this.addrAbs(), this.x); cycles = 4; break;
      case 0x84: this.writeMemX(this.addrDp(), this.y); cycles = 3; break;
      case 0x94: this.writeMemX(this.addrDpX(), this.y); cycles = 4; break;
      case 0x8C: this.writeMemX(this.addrAbs(), this.y); cycles = 4; break;

      case 0xE0: this.opCMP(this.x, this.immediateX(), this.isX8()); cycles = 2; break;
      case 0xE4: this.opCMP(this.x, this.readMemX(this.addrDp()), this.isX8()); cycles = 3; break;
      case 0xEC: this.opCMP(this.x, this.readMemX(this.addrAbs()), this.isX8()); cycles = 4; break;
      case 0xC0: this.opCMP(this.y, this.immediateX(), this.isX8()); cycles = 2; break;
      case 0xC4: this.opCMP(this.y, this.readMemX(this.addrDp()), this.isX8()); cycles = 3; break;
      case 0xCC: this.opCMP(this.y, this.readMemX(this.addrAbs()), this.isX8()); cycles = 4; break;

      case 0x1A:
        if (this.isM8()) {
          const v = (this.a + 1) & 0xFF;
          this.setA8(v);
          this.setNZ8(v);
        } else {
          const v = (this.a + 1) & 0xFFFF;
          this.setA16(v);
          this.setNZ16(v);
        }
        cycles = 2;
        break;
      case 0x3A:
        if (this.isM8()) {
          const v = (this.a - 1) & 0xFF;
          this.setA8(v);
          this.setNZ8(v);
        } else {
          const v = (this.a - 1) & 0xFFFF;
          this.setA16(v);
          this.setNZ16(v);
        }
        cycles = 2;
        break;
      case 0xE6: case 0xF6: case 0xEE: case 0xFE:
      case 0xC6: case 0xD6: case 0xCE: case 0xDE: {
        let addr;
        if (opcode === 0xE6 || opcode === 0xC6) {
          addr = this.addrDp();
        } else if (opcode === 0xF6 || opcode === 0xD6) {
          addr = this.addrDpX();
        } else if (opcode === 0xEE || opcode === 0xCE) {
          addr = this.addrAbs();
        } else {
          addr = this.addrAbsX();
        }
        let value = this.readMemM(addr);
        value = (opcode >= 0xE0)
          ? (this.isM8() ? ((value + 1) & 0xFF) : ((value + 1) & 0xFFFF))
          : (this.isM8() ? ((value - 1) & 0xFF) : ((value - 1) & 0xFFFF));
        this.writeMemM(addr, value);
        if (this.isM8()) {
          this.setNZ8(value);
        } else {
          this.setNZ16(value);
        }
        cycles = 6;
        break;
      }
      case 0xE8:
        this.setX(this.x + 1);
        this.isX8() ? this.setNZ8(this.x) : this.setNZ16(this.x);
        cycles = 2;
        break;
      case 0xCA:
        this.setX(this.x - 1);
        this.isX8() ? this.setNZ8(this.x) : this.setNZ16(this.x);
        cycles = 2;
        break;
      case 0xC8:
        this.setY(this.y + 1);
        this.isX8() ? this.setNZ8(this.y) : this.setNZ16(this.y);
        cycles = 2;
        break;
      case 0x88:
        this.setY(this.y - 1);
        this.isX8() ? this.setNZ8(this.y) : this.setNZ16(this.y);
        cycles = 2;
        break;

      case 0x0A: case 0x4A: case 0x2A: case 0x6A: {
        if (this.isM8()) {
          let v = this.a & 0xFF;
          if (opcode === 0x0A) {
            this.setFlag(FLAG_C, (v & 0x80) !== 0);
            v = (v << 1) & 0xFF;
          } else if (opcode === 0x4A) {
            this.setFlag(FLAG_C, (v & 1) !== 0);
            v = (v >>> 1) & 0xFF;
          } else if (opcode === 0x2A) {
            const c = this.getFlag(FLAG_C) ? 1 : 0;
            this.setFlag(FLAG_C, (v & 0x80) !== 0);
            v = ((v << 1) | c) & 0xFF;
          } else {
            const c = this.getFlag(FLAG_C) ? 0x80 : 0;
            this.setFlag(FLAG_C, (v & 1) !== 0);
            v = ((v >>> 1) | c) & 0xFF;
          }
          this.setA8(v);
          this.setNZ8(v);
        } else {
          let v = this.a & 0xFFFF;
          if (opcode === 0x0A) {
            this.setFlag(FLAG_C, (v & 0x8000) !== 0);
            v = (v << 1) & 0xFFFF;
          } else if (opcode === 0x4A) {
            this.setFlag(FLAG_C, (v & 1) !== 0);
            v = (v >>> 1) & 0xFFFF;
          } else if (opcode === 0x2A) {
            const c = this.getFlag(FLAG_C) ? 1 : 0;
            this.setFlag(FLAG_C, (v & 0x8000) !== 0);
            v = ((v << 1) | c) & 0xFFFF;
          } else {
            const c = this.getFlag(FLAG_C) ? 0x8000 : 0;
            this.setFlag(FLAG_C, (v & 1) !== 0);
            v = ((v >>> 1) | c) & 0xFFFF;
          }
          this.setA16(v);
          this.setNZ16(v);
        }
        cycles = 2;
        break;
      }
      case 0x06: case 0x16: case 0x0E: case 0x1E:
      case 0x46: case 0x56: case 0x4E: case 0x5E:
      case 0x26: case 0x36: case 0x2E: case 0x3E:
      case 0x66: case 0x76: case 0x6E: case 0x7E: {
        const isAsl = [0x06, 0x16, 0x0E, 0x1E].includes(opcode);
        const isLsr = [0x46, 0x56, 0x4E, 0x5E].includes(opcode);
        const isRol = [0x26, 0x36, 0x2E, 0x3E].includes(opcode);
        let addr;
        if ([0x06, 0x46, 0x26, 0x66].includes(opcode)) {
          addr = this.addrDp();
        } else if ([0x16, 0x56, 0x36, 0x76].includes(opcode)) {
          addr = this.addrDpX();
        } else if ([0x0E, 0x4E, 0x2E, 0x6E].includes(opcode)) {
          addr = this.addrAbs();
        } else {
          addr = this.addrAbsX();
        }
        let v = this.readMemM(addr);
        if (this.isM8()) {
          v &= 0xFF;
          if (isAsl) {
            this.setFlag(FLAG_C, (v & 0x80) !== 0);
            v = (v << 1) & 0xFF;
          } else if (isLsr) {
            this.setFlag(FLAG_C, (v & 1) !== 0);
            v = (v >>> 1) & 0xFF;
          } else if (isRol) {
            const c = this.getFlag(FLAG_C) ? 1 : 0;
            this.setFlag(FLAG_C, (v & 0x80) !== 0);
            v = ((v << 1) | c) & 0xFF;
          } else {
            const c = this.getFlag(FLAG_C) ? 0x80 : 0;
            this.setFlag(FLAG_C, (v & 1) !== 0);
            v = ((v >>> 1) | c) & 0xFF;
          }
          this.setNZ8(v);
        } else {
          v &= 0xFFFF;
          if (isAsl) {
            this.setFlag(FLAG_C, (v & 0x8000) !== 0);
            v = (v << 1) & 0xFFFF;
          } else if (isLsr) {
            this.setFlag(FLAG_C, (v & 1) !== 0);
            v = (v >>> 1) & 0xFFFF;
          } else if (isRol) {
            const c = this.getFlag(FLAG_C) ? 1 : 0;
            this.setFlag(FLAG_C, (v & 0x8000) !== 0);
            v = ((v << 1) | c) & 0xFFFF;
          } else {
            const c = this.getFlag(FLAG_C) ? 0x8000 : 0;
            this.setFlag(FLAG_C, (v & 1) !== 0);
            v = ((v >>> 1) | c) & 0xFFFF;
          }
          this.setNZ16(v);
        }
        this.writeMemM(addr, v);
        cycles = 6;
        break;
      }

      case 0x10: cycles = this.branchIf(!this.getFlag(FLAG_N)); break;
      case 0x30: cycles = this.branchIf(this.getFlag(FLAG_N)); break;
      case 0x50: cycles = this.branchIf(!this.getFlag(FLAG_V)); break;
      case 0x70: cycles = this.branchIf(this.getFlag(FLAG_V)); break;
      case 0x90: cycles = this.branchIf(!this.getFlag(FLAG_C)); break;
      case 0xB0: cycles = this.branchIf(this.getFlag(FLAG_C)); break;
      case 0xD0: cycles = this.branchIf(!this.getFlag(FLAG_Z)); break;
      case 0xF0: cycles = this.branchIf(this.getFlag(FLAG_Z)); break;
      case 0x80:
        {
          const rel = sign8(this.fetch8());
          this.pc = (this.pc + rel) & 0xFFFF;
        }
        cycles = 3;
        break;
      case 0x82:
        cycles = this.branchLong();
        break;

      case 0x4C:
        this.pc = this.fetch16();
        cycles = 3;
        break;
      case 0x5C: {
        const addr = this.fetch24();
        this.pb = (addr >>> 16) & 0xFF;
        this.pc = addr & 0xFFFF;
        cycles = 4;
        break;
      }
      case 0x6C:
        this.pc = this.addrAbsIndirectJmp();
        cycles = 5;
        break;
      case 0x7C:
        this.pc = this.addrAbsIndexedIndirectJmp();
        cycles = 6;
        break;
      case 0xDC: {
        const addr = this.addrAbsIndirectLongJmp();
        this.pb = (addr >>> 16) & 0xFF;
        this.pc = addr & 0xFFFF;
        cycles = 6;
        break;
      }
      case 0x20: {
        const target = this.fetch16();
        this.push16((this.pc - 1) & 0xFFFF);
        this.pc = target;
        cycles = 6;
        break;
      }
      case 0x22: {
        const target = this.fetch24();
        const ret = (this.pc - 1) & 0xFFFF;
        if (this.e) {
          // In emulation mode, JSL stack writes exhibit a quirk when crossing
          // from S=$0100: PB is pushed to $0100, but the following two bytes are
          // written using zero-page addresses ($00FF/$00FE).
          this.write8(0x0100 | (this.s & 0xFF), this.pb);
          this.s = 0x0100 | ((this.s - 1) & 0xFF);
          this.write8(this.s & 0xFF, (ret >>> 8) & 0xFF);
          this.s = 0x0100 | ((this.s - 1) & 0xFF);
          this.write8(this.s & 0xFF, ret & 0xFF);
          this.s = 0x0100 | ((this.s - 1) & 0xFF);
        } else {
          this.push8(this.pb);
          this.push16(ret);
        }
        this.pb = (target >>> 16) & 0xFF;
        this.pc = target & 0xFFFF;
        cycles = 8;
        break;
      }
      case 0xFC: {
        const target = this.addrAbsIndexedIndirectJmp();
        const ret = (this.pc - 1) & 0xFFFF;
        this.push16WithEmuZeroPageTail(ret);
        this.pc = target;
        cycles = 8;
        break;
      }
      case 0x60:
        this.pc = (this.pull16() + 1) & 0xFFFF;
        cycles = 6;
        break;
      case 0x6B:
        if (this.e && this.s === 0x01FF) {
          // Undocumented emulation-mode quirk used by RTL when S=$01FF.
          const lo = this.read8(0x0200);
          const hi = this.read8(0x0201);
          this.pc = (((lo | (hi << 8)) + 1) & 0xFFFF);
          this.pb = this.read8(0x0202);
          this.s = 0x0102;
        } else {
          this.pc = (this.pull16() + 1) & 0xFFFF;
          this.pb = this.pull8();
        }
        cycles = 6;
        break;
      case 0x40: {
        const p = this.pull8();
        this.setP(p);
        this.pc = this.pull16();
        if (!this.e) {
          this.pb = this.pull8();
        }
        cycles = 6;
        break;
      }
      case 0xAA:
        this.setX(this.a);
        this.isX8() ? this.setNZ8(this.x) : this.setNZ16(this.x);
        cycles = 2;
        break;
      case 0x8A:
        if (this.isM8()) {
          this.setA8(this.x);
          this.setNZ8(this.a);
        } else {
          this.setA16(this.x);
          this.setNZ16(this.a);
        }
        cycles = 2;
        break;
      case 0xA8:
        this.setY(this.a);
        this.isX8() ? this.setNZ8(this.y) : this.setNZ16(this.y);
        cycles = 2;
        break;
      case 0x98:
        if (this.isM8()) {
          this.setA8(this.y);
          this.setNZ8(this.a);
        } else {
          this.setA16(this.y);
          this.setNZ16(this.a);
        }
        cycles = 2;
        break;
      case 0xBA:
        this.setX(this.s);
        this.isX8() ? this.setNZ8(this.x) : this.setNZ16(this.x);
        cycles = 2;
        break;
      case 0x9A:
        if (this.isX8()) {
          this.s = this.e ? (0x0100 | (this.x & 0xFF)) : ((this.s & 0xFF00) | (this.x & 0xFF));
        } else {
          this.s = this.x & 0xFFFF;
        }
        cycles = 2;
        break;
      case 0x9B:
        // TXY: transfer X to Y
        this.setY(this.x);
        this.isX8() ? this.setNZ8(this.y) : this.setNZ16(this.y);
        cycles = 2;
        break;
      case 0xBB:
        // TYX: transfer Y to X
        this.setX(this.y);
        this.isX8() ? this.setNZ8(this.x) : this.setNZ16(this.x);
        cycles = 2;
        break;
      case 0x5B:
        this.d = this.a & 0xFFFF;
        this.setNZ16(this.d);
        cycles = 2;
        break;
      case 0x7B:
        this.setA16(this.d);
        this.setNZ16(this.a);
        cycles = 2;
        break;
      case 0x1B:
        this.s = this.a & 0xFFFF;
        if (this.e) {
          this.s = 0x0100 | (this.s & 0xFF);
        }
        cycles = 2;
        break;
      case 0x3B:
        this.setA16(this.s);
        this.setNZ16(this.a);
        cycles = 2;
        break;
      case 0xEB: {
        const lo = this.a & 0xFF;
        const hi = (this.a >>> 8) & 0xFF;
        this.a = (lo << 8) | hi;
        this.setNZ8(this.a & 0xFF);
        cycles = 3;
        break;
      }
      case 0xFB: {
        const carry = this.getFlag(FLAG_C);
        this.setFlag(FLAG_C, this.e);
        this.e = carry;
        if (this.e) {
          this.p |= FLAG_M | FLAG_X;
          this.x &= 0xFF;
          this.y &= 0xFF;
          this.s = 0x0100 | (this.s & 0xFF);
        }
        cycles = 2;
        break;
      }

      case 0x48:
        this.isM8() ? this.push8(this.a) : this.push16(this.a);
        cycles = 3;
        break;
      case 0x68:
        if (this.isM8()) {
          this.setA8(this.pull8());
          this.setNZ8(this.a);
        } else {
          this.setA16(this.pull16());
          this.setNZ16(this.a);
        }
        cycles = 4;
        break;
      case 0x08:
        if (this.e) {
          this.push8(this.p | FLAG_M | FLAG_X);
        } else {
          this.push8(this.p);
        }
        cycles = 3;
        break;
      case 0x28:
        this.setP(this.pull8());
        cycles = 4;
        break;
      case 0xDA:
        this.isX8() ? this.push8(this.x) : this.push16(this.x);
        cycles = 3;
        break;
      case 0xFA:
        this.setX(this.isX8() ? this.pull8() : this.pull16());
        this.isX8() ? this.setNZ8(this.x) : this.setNZ16(this.x);
        cycles = 4;
        break;
      case 0x5A:
        this.isX8() ? this.push8(this.y) : this.push16(this.y);
        cycles = 3;
        break;
      case 0x7A:
        this.setY(this.isX8() ? this.pull8() : this.pull16());
        this.isX8() ? this.setNZ8(this.y) : this.setNZ16(this.y);
        cycles = 4;
        break;
      case 0x8B:
        this.push8(this.db);
        cycles = 3;
        break;
      case 0xAB:
        if (this.e && this.s === 0x01FF) {
          // Undocumented quirk: PLB with S=$01FF reads from $0200.
          this.db = this.read8(0x0200);
          this.s = 0x0100;
        } else {
          this.db = this.pull8();
        }
        this.setNZ8(this.db);
        cycles = 4;
        break;
      case 0x0B:
        this.push16WithEmuZeroPageTail(this.d);
        cycles = 4;
        break;
      case 0x2B:
        if (this.e && this.s === 0x01FF) {
          // Match emulation-mode pull quirk used by PLD when S=$01FF.
          const lo = this.read8(0x0200);
          const hi = this.read8(0x0201);
          this.d = lo | (hi << 8);
          this.s = 0x0101;
        } else {
          this.d = this.pull16();
        }
        this.setNZ16(this.d);
        cycles = 5;
        break;
      case 0x4B:
        this.push8(this.pb);
        cycles = 3;
        break;
      case 0xF4:
        this.push16WithEmuZeroPageTail(this.fetch16());
        cycles = 5;
        break;
      case 0xD4: {
        const dp = this.addrDp();
        this.push16WithEmuZeroPageTail(this.read16(dp));
        cycles = 6;
        break;
      }
      case 0x62: {
        const rel = sign16(this.fetch16());
        this.push16WithEmuZeroPageTail((this.pc + rel) & 0xFFFF);
        cycles = 6;
        break;
      }

      case 0x18: this.setFlag(FLAG_C, false); cycles = 2; break;
      case 0x38: this.setFlag(FLAG_C, true); cycles = 2; break;
      case 0x58: this.setFlag(FLAG_I, false); cycles = 2; break;
      case 0x78: this.setFlag(FLAG_I, true); cycles = 2; break;
      case 0xB8: this.setFlag(FLAG_V, false); cycles = 2; break;
      case 0xD8: this.setFlag(FLAG_D, false); cycles = 2; break;
      case 0xF8: this.setFlag(FLAG_D, true); cycles = 2; break;
      case 0xC2: {
        const mask = this.fetch8();
        this.setP(this.p & (~mask));
        cycles = 3;
        break;
      }
      case 0xE2: {
        const mask = this.fetch8();
        this.setP(this.p | mask);
        cycles = 3;
        break;
      }

      case 0x14:
        this.opTRB(this.addrDp());
        cycles = 5;
        break;
      case 0x1C:
        this.opTRB(this.addrAbs());
        cycles = 6;
        break;
      case 0x04:
        this.opTSB(this.addrDp());
        cycles = 5;
        break;
      case 0x0C:
        this.opTSB(this.addrAbs());
        cycles = 6;
        break;

      case 0x54:
      case 0x44: {
        // Encoding is (destination bank, source bank).
        const destBank = this.fetch8();
        const srcBank = this.fetch8();
        const indexMask = this.isX8() ? 0xFF : 0xFFFF;
        const srcAddr = (srcBank << 16) | (this.x & indexMask);
        const dstAddr = (destBank << 16) | (this.y & indexMask);
        this.write8(dstAddr, this.read8(srcAddr));
        if (opcode === 0x54) {
          this.setX(this.x + 1);
          this.setY(this.y + 1);
        } else {
          this.setX(this.x - 1);
          this.setY(this.y - 1);
        }
        this.a = (this.a - 1) & 0xFFFF;
        this.db = destBank;
        if (this.a !== 0xFFFF) {
          this.pc = (this.pc - 3) & 0xFFFF;
        }
        cycles = 7;
        break;
      }

      case 0xCB:
        this.waiting = true;
        cycles = 3;
        break;
      case 0xDB:
        this.stopped = true;
        cycles = 3;
        break;

      default:
        this.unimplementedOpcodes += 1;
        cycles = 2;
        break;
    }

    this.cycles += cycles;
    return cycles;
  }

  getState() {
    return {
      a: this.a,
      x: this.x,
      y: this.y,
      s: this.s,
      d: this.d,
      db: this.db,
      pb: this.pb,
      pc: this.pc,
      p: this.p,
      e: this.e,
      cycles: this.cycles,
      executed: this.executed,
      unimplementedOpcodes: this.unimplementedOpcodes,
    };
  }
}
