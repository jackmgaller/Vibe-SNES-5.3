const FLAG_N = 0x80;
const FLAG_V = 0x40;
const FLAG_P = 0x20;
const FLAG_B = 0x10;
const FLAG_H = 0x08;
const FLAG_I = 0x04;
const FLAG_Z = 0x02;
const FLAG_C = 0x01;

function sign8(v) {
  const n = v & 0xFF;
  return (n & 0x80) ? (n - 0x100) : n;
}

function u8(v) {
  return v & 0xFF;
}

function u16(v) {
  return v & 0xFFFF;
}

function makeOpcodeMap(defaultValue = null) {
  return new Array(256).fill(defaultValue);
}

export class SPC700 {
  constructor(bus) {
    this.bus = bus;
    this.reset();
  }

  reset() {
    this.a = 0x00;
    this.x = 0x00;
    this.y = 0x00;
    this.sp = 0xEF;
    // Real IPL jump state after boot-vector fetch: N=0,V=0,P=0,B=0,H=0,I=0,Z=1,C=0
    this.psw = FLAG_Z;
    this.pc = this.read16(0xFFFE);
    this.stopped = false;
  }

  getState() {
    return {
      a: this.a & 0xFF,
      x: this.x & 0xFF,
      y: this.y & 0xFF,
      sp: this.sp & 0xFF,
      psw: this.psw & 0xFF,
      pc: this.pc & 0xFFFF,
      stopped: !!this.stopped,
    };
  }

  read8(addr) {
    return this.bus.read(u16(addr));
  }

  write8(addr, value) {
    this.bus.write(u16(addr), value & 0xFF);
  }

  read16(addr) {
    const lo = this.read8(addr);
    const hi = this.read8((addr + 1) & 0xFFFF);
    return lo | (hi << 8);
  }

  fetch8() {
    const v = this.read8(this.pc);
    this.pc = (this.pc + 1) & 0xFFFF;
    return v;
  }

  fetch16() {
    const lo = this.fetch8();
    const hi = this.fetch8();
    return lo | (hi << 8);
  }

  push8(value) {
    this.write8(0x0100 | this.sp, value & 0xFF);
    this.sp = (this.sp - 1) & 0xFF;
  }

  push16(value) {
    this.push8((value >>> 8) & 0xFF);
    this.push8(value & 0xFF);
  }

  pop8() {
    this.sp = (this.sp + 1) & 0xFF;
    return this.read8(0x0100 | this.sp);
  }

  pop16() {
    const lo = this.pop8();
    const hi = this.pop8();
    return lo | (hi << 8);
  }

  getFlag(mask) {
    return (this.psw & mask) !== 0;
  }

  setFlag(mask, enabled) {
    if (enabled) {
      this.psw |= mask;
    } else {
      this.psw &= ~mask;
    }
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

  directBase() {
    return this.getFlag(FLAG_P) ? 0x0100 : 0x0000;
  }

  dpAddr(offset) {
    return (this.directBase() | (offset & 0xFF)) & 0xFFFF;
  }

  dpIndexAddr(offset, index) {
    return (this.directBase() | ((offset + index) & 0xFF)) & 0xFFFF;
  }

  readDp(offset) {
    return this.read8(this.dpAddr(offset));
  }

  writeDp(offset, value) {
    this.write8(this.dpAddr(offset), value);
  }

  readDpWord(offset) {
    const lo = this.readDp(offset);
    const hi = this.readDp((offset + 1) & 0xFF);
    return lo | (hi << 8);
  }

  writeDpWord(offset, value) {
    this.writeDp(offset, value & 0xFF);
    this.writeDp((offset + 1) & 0xFF, (value >>> 8) & 0xFF);
  }

  readDpIndexedIndirect(offset) {
    const ptr = this.dpIndexAddr(offset, this.x);
    const lo = this.read8(ptr);
    const hi = this.read8(this.directBase() | ((ptr + 1) & 0xFF));
    return lo | (hi << 8);
  }

  readDpIndirectIndexed(offset) {
    const base = this.readDpWord(offset);
    return (base + this.y) & 0xFFFF;
  }

  readBitAddr13() {
    const lo = this.fetch8();
    const hi = this.fetch8();
    return {
      addr: lo | ((hi & 0x1F) << 8),
      bit: (hi >>> 5) & 7,
    };
  }

  branchRel(cond) {
    const rel = sign8(this.fetch8());
    if (cond) {
      this.pc = (this.pc + rel) & 0xFFFF;
      return 2;
    }
    return 0;
  }

  adc8(lhs, rhs, carryIn) {
    const a = lhs & 0xFF;
    const b = rhs & 0xFF;
    const c = carryIn ? 1 : 0;
    const sum = a + b + c;
    const result = sum & 0xFF;

    this.setFlag(FLAG_C, sum > 0xFF);
    this.setFlag(FLAG_H, ((a & 0x0F) + (b & 0x0F) + c) > 0x0F);
    this.setFlag(FLAG_V, ((~(a ^ b) & (a ^ result) & 0x80) !== 0));
    this.setNZ8(result);
    return result;
  }

  sbc8(lhs, rhs, carryIn) {
    const a = lhs & 0xFF;
    const b = rhs & 0xFF;
    const c = carryIn ? 1 : 0;
    const sum = a + ((~b) & 0xFF) + c;
    const result = sum & 0xFF;

    this.setFlag(FLAG_C, sum > 0xFF);
    this.setFlag(FLAG_H, ((a & 0x0F) + (((~b) & 0xFF) & 0x0F) + c) > 0x0F);
    this.setFlag(FLAG_V, (((a ^ b) & (a ^ result) & 0x80) !== 0));
    this.setNZ8(result);
    return result;
  }

  cmp8(lhs, rhs) {
    const a = lhs & 0xFF;
    const b = rhs & 0xFF;
    const diff = (a - b) & 0x1FF;
    const result = diff & 0xFF;
    this.setFlag(FLAG_C, a >= b);
    this.setNZ8(result);
  }

  addw(value) {
    const ya = ((this.y << 8) | this.a) & 0xFFFF;
    const rhs = value & 0xFFFF;
    const sum = ya + rhs;
    const result = sum & 0xFFFF;
    this.setFlag(FLAG_C, sum > 0xFFFF);
    this.setFlag(FLAG_H, ((ya & 0x0FFF) + (rhs & 0x0FFF)) > 0x0FFF);
    this.setFlag(FLAG_V, ((~(ya ^ rhs) & (ya ^ result) & 0x8000) !== 0));
    this.a = result & 0xFF;
    this.y = (result >>> 8) & 0xFF;
    this.setNZ16(result);
  }

  subw(value) {
    const ya = ((this.y << 8) | this.a) & 0xFFFF;
    const rhs = value & 0xFFFF;
    const sum = ya + ((~rhs) & 0xFFFF) + 1;
    const result = sum & 0xFFFF;
    this.setFlag(FLAG_C, sum > 0xFFFF);
    this.setFlag(FLAG_H, ((ya & 0x0FFF) + (((~rhs) & 0xFFFF) & 0x0FFF) + 1) > 0x0FFF);
    this.setFlag(FLAG_V, (((ya ^ rhs) & (ya ^ result) & 0x8000) !== 0));
    this.a = result & 0xFF;
    this.y = (result >>> 8) & 0xFF;
    this.setNZ16(result);
  }

  cmpw(value) {
    const ya = ((this.y << 8) | this.a) & 0xFFFF;
    const rhs = value & 0xFFFF;
    const diff = (ya - rhs) & 0x1FFFF;
    const result = diff & 0xFFFF;
    this.setFlag(FLAG_C, ya >= rhs);
    this.setNZ16(result);
  }

  daa() {
    const orig = this.a & 0xFF;
    const carryIn = this.getFlag(FLAG_C);
    const halfIn = this.getFlag(FLAG_H);
    let a = orig;
    let c;

    if (orig > 0x99 || carryIn) {
      a = (a + 0x60) & 0xFF;
      c = true;
    } else {
      c = false;
    }

    if ((orig & 0x0F) > 0x09 || halfIn) {
      a = (a + 0x06) & 0xFF;
    }

    this.a = a;
    this.setFlag(FLAG_C, c);
    this.setNZ8(this.a);
  }

  das() {
    let a = this.a & 0xFF;
    let c = this.getFlag(FLAG_C);
    const h = this.getFlag(FLAG_H);

    if (!c || a > 0x99) {
      a = (a - 0x60) & 0xFF;
      c = false;
    } else {
      c = true;
    }

    if (!h || (a & 0x0F) > 0x09) {
      a = (a - 0x06) & 0xFF;
    }

    this.a = a;
    this.setFlag(FLAG_C, c);
    this.setNZ8(this.a);
  }

  divYaX() {
    const x = this.x & 0xFF;
    const y = this.y & 0xFF;
    const a = this.a & 0xFF;
    let temp = ((y << 8) | a) & 0xFFFF;
    const xScaled = (x << 9) & 0x1FFFF;

    // Hardware-defined half-carry side effect.
    this.setFlag(FLAG_H, (x & 0x0F) <= (y & 0x0F));

    for (let i = 0; i < 9; i += 1) {
      temp = (temp << 1) & 0x3FFFF;
      if ((temp & 0x20000) !== 0) {
        temp ^= 0x20001;
      }
      if (temp >= xScaled) {
        temp ^= 0x00001;
      }
      if ((temp & 0x00001) !== 0) {
        temp = (temp - xScaled) & 0x1FFFF;
      }
    }

    this.a = temp & 0xFF;
    this.y = (temp >>> 9) & 0xFF;
    this.setFlag(FLAG_V, ((temp >>> 8) & 1) !== 0);
    this.setNZ8(this.a);
  }

  runAluGroup(op) {
    const base = op & 0xE0;
    if (base > 0xA0 || (base % 0x20) !== 0) {
      return null;
    }
    const sub = op & 0x1F;
    const valid = new Set([0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19]);
    if (!valid.has(sub)) {
      return null;
    }

    const isCmp = base === 0x60;
    const isAdc = base === 0x80;
    const isSbc = base === 0xA0;
    const isOr = base === 0x00;
    const isAnd = base === 0x20;
    const isEor = base === 0x40;

    const apply = (dstValue, srcValue) => {
      if (isOr) {
        const out = (dstValue | srcValue) & 0xFF;
        this.setNZ8(out);
        return out;
      }
      if (isAnd) {
        const out = (dstValue & srcValue) & 0xFF;
        this.setNZ8(out);
        return out;
      }
      if (isEor) {
        const out = (dstValue ^ srcValue) & 0xFF;
        this.setNZ8(out);
        return out;
      }
      if (isCmp) {
        this.cmp8(dstValue, srcValue);
        return dstValue & 0xFF;
      }
      if (isAdc) {
        return this.adc8(dstValue, srcValue, this.getFlag(FLAG_C));
      }
      return this.sbc8(dstValue, srcValue, this.getFlag(FLAG_C));
    };

    switch (sub) {
      case 0x08: { // A,#imm
        const imm = this.fetch8();
        this.a = apply(this.a, imm);
        return 2;
      }
      case 0x06: { // A,(X)
        const m = this.read8(this.dpAddr(this.x));
        this.a = apply(this.a, m);
        return 3;
      }
      case 0x04: { // A,aa
        const dp = this.fetch8();
        const m = this.readDp(dp);
        this.a = apply(this.a, m);
        return 3;
      }
      case 0x14: { // A,aa+X
        const dp = this.fetch8();
        const m = this.read8(this.dpIndexAddr(dp, this.x));
        this.a = apply(this.a, m);
        return 4;
      }
      case 0x05: { // A,!aaaa
        const abs = this.fetch16();
        const m = this.read8(abs);
        this.a = apply(this.a, m);
        return 4;
      }
      case 0x15: { // A,!aaaa+X
        const abs = this.fetch16();
        const m = this.read8((abs + this.x) & 0xFFFF);
        this.a = apply(this.a, m);
        return 5;
      }
      case 0x16: { // A,!aaaa+Y
        const abs = this.fetch16();
        const m = this.read8((abs + this.y) & 0xFFFF);
        this.a = apply(this.a, m);
        return 5;
      }
      case 0x17: { // A,[aa]+Y
        const dp = this.fetch8();
        const addr = this.readDpIndirectIndexed(dp);
        const m = this.read8(addr);
        this.a = apply(this.a, m);
        return 6;
      }
      case 0x07: { // A,[aa+X]
        const dp = this.fetch8();
        const addr = this.readDpIndexedIndirect(dp);
        const m = this.read8(addr);
        this.a = apply(this.a, m);
        return 6;
      }
      case 0x09: { // aa,bb
        const srcDp = this.fetch8();
        const dstDp = this.fetch8();
        const lhs = this.readDp(dstDp);
        const rhs = this.readDp(srcDp);
        const out = apply(lhs, rhs);
        if (!isCmp) {
          this.writeDp(dstDp, out);
        }
        return 6;
      }
      case 0x18: { // aa,#imm
        const imm = this.fetch8();
        const dp = this.fetch8();
        const lhs = this.readDp(dp);
        const out = apply(lhs, imm);
        if (!isCmp) {
          this.writeDp(dp, out);
        }
        return 5;
      }
      case 0x19: { // (X),(Y)
        const xAddr = this.dpAddr(this.x);
        const yAddr = this.dpAddr(this.y);
        const lhs = this.read8(xAddr);
        const rhs = this.read8(yAddr);
        const out = apply(lhs, rhs);
        if (!isCmp) {
          this.write8(xAddr, out);
        }
        return 5;
      }
      default:
        return null;
    }
  }

  runModifyGroup(op) {
    const base = op & 0xE0;
    if (![0x00, 0x20, 0x40, 0x60, 0x80, 0xA0].includes(base)) {
      return null;
    }
    const sub = op & 0x1F;
    const valid = new Set([0x0B, 0x0C, 0x1B, 0x1C]);
    if (!valid.has(sub)) {
      return null;
    }

    const opKind = base; // 00 ASL,20 ROL,40 LSR,60 ROR,80 DEC,A0 INC
    const doOp = (value) => {
      const v = value & 0xFF;
      if (opKind === 0x00) {
        this.setFlag(FLAG_C, (v & 0x80) !== 0);
        const out = (v << 1) & 0xFF;
        this.setNZ8(out);
        return out;
      }
      if (opKind === 0x20) {
        const carry = this.getFlag(FLAG_C) ? 1 : 0;
        this.setFlag(FLAG_C, (v & 0x80) !== 0);
        const out = ((v << 1) | carry) & 0xFF;
        this.setNZ8(out);
        return out;
      }
      if (opKind === 0x40) {
        this.setFlag(FLAG_C, (v & 0x01) !== 0);
        const out = (v >>> 1) & 0xFF;
        this.setNZ8(out);
        return out;
      }
      if (opKind === 0x60) {
        const carry = this.getFlag(FLAG_C) ? 0x80 : 0x00;
        this.setFlag(FLAG_C, (v & 0x01) !== 0);
        const out = ((v >>> 1) | carry) & 0xFF;
        this.setNZ8(out);
        return out;
      }
      if (opKind === 0x80) {
        const out = (v - 1) & 0xFF;
        this.setNZ8(out);
        return out;
      }
      const out = (v + 1) & 0xFF;
      this.setNZ8(out);
      return out;
    };

    switch (sub) {
      case 0x1C: { // A
        this.a = doOp(this.a);
        return 2;
      }
      case 0x0B: { // aa
        const dp = this.fetch8();
        const m = this.readDp(dp);
        this.writeDp(dp, doOp(m));
        return 4;
      }
      case 0x1B: { // aa+X
        const dp = this.fetch8();
        const addr = this.dpIndexAddr(dp, this.x);
        const m = this.read8(addr);
        this.write8(addr, doOp(m));
        return 5;
      }
      case 0x0C: { // !aaaa
        const abs = this.fetch16();
        const m = this.read8(abs);
        this.write8(abs, doOp(m));
        return 5;
      }
      default:
        return null;
    }
  }

  runBitBranch(op) {
    if ((op & 0x0F) !== 0x03 && (op & 0x0F) !== 0x03 + 0x10) {
      return null;
    }
    const low = op & 0x1F;
    if (low !== 0x03 && low !== 0x13) {
      return null;
    }
    const bit = (op >>> 5) & 0x07;
    const dp = this.fetch8();
    const rel = sign8(this.fetch8());
    const m = this.readDp(dp);
    const bitSet = ((m >>> bit) & 1) !== 0;
    const take = (low === 0x03) ? bitSet : !bitSet;
    if (take) {
      this.pc = (this.pc + rel) & 0xFFFF;
      return 7;
    }
    return 5;
  }

  runClrSetBit(op) {
    const low = op & 0x1F;
    if (low !== 0x02 && low !== 0x12) {
      return null;
    }
    const bit = (op >>> 5) & 0x07;
    const dp = this.fetch8();
    const m = this.readDp(dp);
    const out = (low === 0x02)
      ? (m | (1 << bit))
      : (m & ~(1 << bit));
    this.writeDp(dp, out & 0xFF);
    return 4;
  }

  executeOpcode(op) {
    // Common grouped decoders first.
    const bitBranchCycles = this.runBitBranch(op);
    if (bitBranchCycles !== null) {
      return bitBranchCycles;
    }
    const clrSetCycles = this.runClrSetBit(op);
    if (clrSetCycles !== null) {
      return clrSetCycles;
    }
    const aluCycles = this.runAluGroup(op);
    if (aluCycles !== null) {
      return aluCycles;
    }
    const modCycles = this.runModifyGroup(op);
    if (modCycles !== null) {
      return modCycles;
    }

    // TCALL n
    if ((op & 0x0F) === 0x01) {
      const n = (op >>> 4) & 0x0F;
      this.push16(this.pc);
      this.pc = this.read16(0xFFDE - (n * 2));
      return 8;
    }

    switch (op) {
      case 0x00: // NOP
        return 2;

      case 0x10: return 2 + this.branchRel(!this.getFlag(FLAG_N));
      case 0x30: return 2 + this.branchRel(this.getFlag(FLAG_N));
      case 0x50: return 2 + this.branchRel(!this.getFlag(FLAG_V));
      case 0x70: return 2 + this.branchRel(this.getFlag(FLAG_V));
      case 0x90: return 2 + this.branchRel(!this.getFlag(FLAG_C));
      case 0xB0: return 2 + this.branchRel(this.getFlag(FLAG_C));
      case 0xD0: return 2 + this.branchRel(!this.getFlag(FLAG_Z));
      case 0xF0: return 2 + this.branchRel(this.getFlag(FLAG_Z));
      case 0x2F: {
        const rel = sign8(this.fetch8());
        this.pc = (this.pc + rel) & 0xFFFF;
        return 4;
      }

      case 0x20: this.setFlag(FLAG_P, false); return 2; // CLRP
      case 0x40: this.setFlag(FLAG_P, true); return 2; // SETP
      case 0x60: this.setFlag(FLAG_C, false); return 2; // CLRC
      case 0x80: this.setFlag(FLAG_C, true); return 2; // SETC
      case 0xA0: this.setFlag(FLAG_I, true); return 3; // EI
      case 0xC0: this.setFlag(FLAG_I, false); return 3; // DI
      case 0xE0: this.setFlag(FLAG_V, false); this.setFlag(FLAG_H, false); return 2; // CLRV
      case 0xED: this.setFlag(FLAG_C, !this.getFlag(FLAG_C)); return 3; // NOTC

      case 0xEF: // SLEEP
      case 0xFF: // STOP
        this.stopped = true;
        return 2;

      // Register transfer / immediate
      case 0xE8: this.a = this.fetch8(); this.setNZ8(this.a); return 2;
      case 0xCD: this.x = this.fetch8(); this.setNZ8(this.x); return 2;
      case 0x8D: this.y = this.fetch8(); this.setNZ8(this.y); return 2;
      case 0x7D: this.a = this.x; this.setNZ8(this.a); return 2;
      case 0x5D: this.x = this.a; this.setNZ8(this.x); return 2;
      case 0xDD: this.a = this.y; this.setNZ8(this.a); return 2;
      case 0xFD: this.y = this.a; this.setNZ8(this.y); return 2;
      case 0x9D: this.x = this.sp; this.setNZ8(this.x); return 2;
      case 0xBD: this.sp = this.x & 0xFF; return 2;

      // Memory load
      case 0xE4: { const dp = this.fetch8(); this.a = this.readDp(dp); this.setNZ8(this.a); return 3; }
      case 0xF4: { const dp = this.fetch8(); this.a = this.read8(this.dpIndexAddr(dp, this.x)); this.setNZ8(this.a); return 4; }
      case 0xE5: { const abs = this.fetch16(); this.a = this.read8(abs); this.setNZ8(this.a); return 4; }
      case 0xF5: { const abs = this.fetch16(); this.a = this.read8((abs + this.x) & 0xFFFF); this.setNZ8(this.a); return 5; }
      case 0xF6: { const abs = this.fetch16(); this.a = this.read8((abs + this.y) & 0xFFFF); this.setNZ8(this.a); return 5; }
      case 0xE6: { this.a = this.read8(this.dpAddr(this.x)); this.setNZ8(this.a); return 3; }
      case 0xBF: {
        const addr = this.dpAddr(this.x);
        this.a = this.read8(addr);
        this.x = (this.x + 1) & 0xFF;
        this.setNZ8(this.a);
        return 4;
      }
      case 0xF7: { const dp = this.fetch8(); this.a = this.read8(this.readDpIndirectIndexed(dp)); this.setNZ8(this.a); return 6; }
      case 0xE7: { const dp = this.fetch8(); this.a = this.read8(this.readDpIndexedIndirect(dp)); this.setNZ8(this.a); return 6; }

      case 0xF8: { const dp = this.fetch8(); this.x = this.readDp(dp); this.setNZ8(this.x); return 3; }
      case 0xF9: { const dp = this.fetch8(); this.x = this.read8(this.dpIndexAddr(dp, this.y)); this.setNZ8(this.x); return 4; }
      case 0xE9: { const abs = this.fetch16(); this.x = this.read8(abs); this.setNZ8(this.x); return 4; }
      case 0xEB: { const dp = this.fetch8(); this.y = this.readDp(dp); this.setNZ8(this.y); return 3; }
      case 0xFB: { const dp = this.fetch8(); this.y = this.read8(this.dpIndexAddr(dp, this.x)); this.setNZ8(this.y); return 4; }
      case 0xEC: { const abs = this.fetch16(); this.y = this.read8(abs); this.setNZ8(this.y); return 4; }
      case 0xBA: {
        const dp = this.fetch8();
        const w = this.readDpWord(dp);
        this.a = w & 0xFF;
        this.y = (w >>> 8) & 0xFF;
        this.setNZ16(w);
        return 5;
      }

      // Memory store
      case 0x8F: { const nn = this.fetch8(); const dp = this.fetch8(); this.writeDp(dp, nn); return 5; }
      case 0xFA: { const src = this.fetch8(); const dst = this.fetch8(); this.writeDp(dst, this.readDp(src)); return 5; }
      case 0xC4: { const dp = this.fetch8(); this.writeDp(dp, this.a); return 4; }
      case 0xD8: { const dp = this.fetch8(); this.writeDp(dp, this.x); return 4; }
      case 0xCB: { const dp = this.fetch8(); this.writeDp(dp, this.y); return 4; }
      case 0xD4: { const dp = this.fetch8(); this.write8(this.dpIndexAddr(dp, this.x), this.a); return 5; }
      case 0xDB: { const dp = this.fetch8(); this.write8(this.dpIndexAddr(dp, this.x), this.y); return 5; }
      case 0xD9: { const dp = this.fetch8(); this.write8(this.dpIndexAddr(dp, this.y), this.x); return 5; }
      case 0xC5: { const abs = this.fetch16(); this.write8(abs, this.a); return 5; }
      case 0xC9: { const abs = this.fetch16(); this.write8(abs, this.x); return 5; }
      case 0xCC: { const abs = this.fetch16(); this.write8(abs, this.y); return 5; }
      case 0xD5: { const abs = this.fetch16(); this.write8((abs + this.x) & 0xFFFF, this.a); return 6; }
      case 0xD6: { const abs = this.fetch16(); this.write8((abs + this.y) & 0xFFFF, this.a); return 6; }
      case 0xAF: {
        const addr = this.dpAddr(this.x);
        this.write8(addr, this.a);
        this.x = (this.x + 1) & 0xFF;
        return 4;
      }
      case 0xC6: { this.write8(this.dpAddr(this.x), this.a); return 4; }
      case 0xD7: { const dp = this.fetch8(); this.write8(this.readDpIndirectIndexed(dp), this.a); return 7; }
      case 0xC7: { const dp = this.fetch8(); this.write8(this.readDpIndexedIndirect(dp), this.a); return 7; }
      case 0xDA: {
        const dp = this.fetch8();
        this.writeDpWord(dp, (this.y << 8) | this.a);
        return 5;
      }

      // Push/pop
      case 0x2D: this.push8(this.a); return 4;
      case 0x4D: this.push8(this.x); return 4;
      case 0x6D: this.push8(this.y); return 4;
      case 0x0D: this.push8(this.psw); return 4;
      case 0xAE: this.a = this.pop8(); return 4;
      case 0xCE: this.x = this.pop8(); return 4;
      case 0xEE: this.y = this.pop8(); return 4;
      case 0x8E: this.psw = this.pop8(); return 4;

      // Compare X/Y
      case 0xC8: { const imm = this.fetch8(); this.cmp8(this.x, imm); return 2; }
      case 0x3E: { const dp = this.fetch8(); this.cmp8(this.x, this.readDp(dp)); return 3; }
      case 0x1E: { const abs = this.fetch16(); this.cmp8(this.x, this.read8(abs)); return 4; }
      case 0xAD: { const imm = this.fetch8(); this.cmp8(this.y, imm); return 2; }
      case 0x7E: { const dp = this.fetch8(); this.cmp8(this.y, this.readDp(dp)); return 3; }
      case 0x5E: { const abs = this.fetch16(); this.cmp8(this.y, this.read8(abs)); return 4; }

      // 16-bit ALU
      case 0x7A: { const dp = this.fetch8(); this.addw(this.readDpWord(dp)); return 5; }
      case 0x9A: { const dp = this.fetch8(); this.subw(this.readDpWord(dp)); return 5; }
      case 0x5A: { const dp = this.fetch8(); this.cmpw(this.readDpWord(dp)); return 4; }
      case 0x3A: {
        const dp = this.fetch8();
        const w = (this.readDpWord(dp) + 1) & 0xFFFF;
        this.writeDpWord(dp, w);
        this.setNZ16(w);
        return 6;
      }
      case 0x1A: {
        const dp = this.fetch8();
        const w = (this.readDpWord(dp) - 1) & 0xFFFF;
        this.writeDpWord(dp, w);
        this.setNZ16(w);
        return 6;
      }

      // Special ALU
      case 0xCF: {
        const result = (this.y * this.a) & 0xFFFF;
        this.a = result & 0xFF;
        this.y = (result >>> 8) & 0xFF;
        this.setNZ8(this.y);
        return 9;
      }
      case 0x9E:
        this.divYaX();
        return 12;
      case 0xDF:
        this.daa();
        return 3;
      case 0xBE:
        this.das();
        return 3;
      case 0x9F:
        this.a = ((this.a << 4) | (this.a >>> 4)) & 0xFF;
        this.setNZ8(this.a);
        return 5;
      case 0x0E: {
        const abs = this.fetch16();
        const m = this.read8(abs);
        this.setNZ8((this.a - m) & 0xFF);
        this.write8(abs, (m | this.a) & 0xFF);
        return 6;
      }
      case 0x4E: {
        const abs = this.fetch16();
        const m = this.read8(abs);
        this.setNZ8((this.a - m) & 0xFF);
        this.write8(abs, (m & (~this.a)) & 0xFF);
        return 6;
      }

      // 1-bit ALU
      case 0xEA: {
        const { addr, bit } = this.readBitAddr13();
        const m = this.read8(addr);
        this.write8(addr, (m ^ (1 << bit)) & 0xFF);
        return 5;
      }
      case 0xCA: {
        const { addr, bit } = this.readBitAddr13();
        const m = this.read8(addr);
        const out = this.getFlag(FLAG_C) ? (m | (1 << bit)) : (m & ~(1 << bit));
        this.write8(addr, out & 0xFF);
        return 6;
      }
      case 0xAA: {
        const { addr, bit } = this.readBitAddr13();
        const m = this.read8(addr);
        this.setFlag(FLAG_C, ((m >>> bit) & 1) !== 0);
        return 4;
      }
      case 0x0A: {
        const { addr, bit } = this.readBitAddr13();
        const m = this.read8(addr);
        this.setFlag(FLAG_C, this.getFlag(FLAG_C) || (((m >>> bit) & 1) !== 0));
        return 5;
      }
      case 0x2A: {
        const { addr, bit } = this.readBitAddr13();
        const m = this.read8(addr);
        this.setFlag(FLAG_C, this.getFlag(FLAG_C) || (((m >>> bit) & 1) === 0));
        return 5;
      }
      case 0x4A: {
        const { addr, bit } = this.readBitAddr13();
        const m = this.read8(addr);
        this.setFlag(FLAG_C, this.getFlag(FLAG_C) && (((m >>> bit) & 1) !== 0));
        return 4;
      }
      case 0x6A: {
        const { addr, bit } = this.readBitAddr13();
        const m = this.read8(addr);
        this.setFlag(FLAG_C, this.getFlag(FLAG_C) && (((m >>> bit) & 1) === 0));
        return 4;
      }
      case 0x8A: {
        const { addr, bit } = this.readBitAddr13();
        const m = this.read8(addr);
        this.setFlag(FLAG_C, this.getFlag(FLAG_C) !== (((m >>> bit) & 1) !== 0));
        return 5;
      }

      // Jump/control
      case 0x3F: {
        const addr = this.fetch16();
        this.push16(this.pc);
        this.pc = addr;
        return 8;
      }
      case 0x4F: {
        const imm = this.fetch8();
        this.push16(this.pc);
        this.pc = 0xFF00 | imm;
        return 6;
      }
      case 0x6F:
        this.pc = this.pop16();
        return 5;
      case 0x7F:
        this.psw = this.pop8();
        this.pc = this.pop16();
        return 6;
      case 0x0F: {
        this.push16(this.pc);
        // BRK pushes the pre-interrupt PSW value as-is.
        this.push8(this.psw);
        this.setFlag(FLAG_B, true);
        this.setFlag(FLAG_I, false);
        this.pc = this.read16(0xFFDE);
        return 8;
      }
      case 0x5F:
        this.pc = this.fetch16();
        return 3;
      case 0x1F: {
        const abs = this.fetch16();
        const ptr = (abs + this.x) & 0xFFFF;
        this.pc = this.read16(ptr);
        return 6;
      }

      case 0x2E: {
        const dp = this.fetch8();
        const rel = sign8(this.fetch8());
        const take = this.a !== this.readDp(dp);
        if (take) {
          this.pc = (this.pc + rel) & 0xFFFF;
          return 7;
        }
        return 5;
      }
      case 0xDE: {
        const dp = this.fetch8();
        const rel = sign8(this.fetch8());
        const take = this.a !== this.read8(this.dpIndexAddr(dp, this.x));
        if (take) {
          this.pc = (this.pc + rel) & 0xFFFF;
          return 8;
        }
        return 6;
      }
      case 0xFE: {
        const rel = sign8(this.fetch8());
        this.y = (this.y - 1) & 0xFF;
        const take = this.y !== 0;
        if (take) {
          this.pc = (this.pc + rel) & 0xFFFF;
          return 6;
        }
        return 4;
      }
      case 0x6E: {
        const dp = this.fetch8();
        const rel = sign8(this.fetch8());
        const v = (this.readDp(dp) - 1) & 0xFF;
        this.writeDp(dp, v);
        if (v !== 0) {
          this.pc = (this.pc + rel) & 0xFFFF;
          return 7;
        }
        return 5;
      }

      // INC/DEC X/Y explicit opcodes
      case 0x1D: this.x = (this.x - 1) & 0xFF; this.setNZ8(this.x); return 2; // DEC X
      case 0x3D: this.x = (this.x + 1) & 0xFF; this.setNZ8(this.x); return 2; // INC X
      case 0xDC: this.y = (this.y - 1) & 0xFF; this.setNZ8(this.y); return 2; // DEC Y
      case 0xFC: this.y = (this.y + 1) & 0xFF; this.setNZ8(this.y); return 2; // INC Y

      default:
        // Keep execution moving on unknown opcodes; treat as NOP while preserving
        // deterministic progression in early bring-up.
        return 2;
    }
  }

  step() {
    if (this.stopped) {
      return 1;
    }
    const op = this.fetch8();
    return this.executeOpcode(op) | 0;
  }
}
