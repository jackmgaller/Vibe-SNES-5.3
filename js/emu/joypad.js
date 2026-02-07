export class Joypad {
  constructor() {
    this.buttons = {
      b: false,
      y: false,
      select: false,
      start: false,
      up: false,
      down: false,
      left: false,
      right: false,
      a: false,
      x: false,
      l: false,
      r: false,
    };

    this.strobe = 0;
    this.shift = 0x0000;
    this.autoState = 0x0000;
  }

  setButton(name, pressed) {
    if (Object.prototype.hasOwnProperty.call(this.buttons, name)) {
      this.buttons[name] = !!pressed;
    }
  }

  computeStateWord() {
    const b = this.buttons;
    let state = 0;
    state |= (b.b ? 1 : 0) << 0;
    state |= (b.y ? 1 : 0) << 1;
    state |= (b.select ? 1 : 0) << 2;
    state |= (b.start ? 1 : 0) << 3;
    state |= (b.up ? 1 : 0) << 4;
    state |= (b.down ? 1 : 0) << 5;
    state |= (b.left ? 1 : 0) << 6;
    state |= (b.right ? 1 : 0) << 7;
    state |= (b.a ? 1 : 0) << 8;
    state |= (b.x ? 1 : 0) << 9;
    state |= (b.l ? 1 : 0) << 10;
    state |= (b.r ? 1 : 0) << 11;
    return state & 0xFFFF;
  }

  serialToAutoWord(serialWord) {
    // Serial order is B,Y,Sel,Start,Up,Down,Left,Right,A,X,L,R,0,0,0,0.
    // Auto-read registers expose those bits as bit15..0 respectively.
    let out = 0;
    for (let i = 0; i < 16; i += 1) {
      out |= ((serialWord >>> i) & 1) << (15 - i);
    }
    return out & 0xFFFF;
  }

  writeStrobe(value) {
    const prev = this.strobe;
    this.strobe = value & 1;
    if (this.strobe) {
      this.latch();
    }

    if (prev === 1 && this.strobe === 0) {
      this.latch();
    }
  }

  latch() {
    this.shift = this.computeStateWord();
    this.autoState = this.serialToAutoWord(this.shift);
  }

  read4016() {
    if (this.strobe) {
      this.shift = this.computeStateWord();
    }

    const bit = this.shift & 1;
    if (!this.strobe) {
      this.shift = this.shift >>> 1;
    }

    return 0x40 | bit;
  }

  read4017() {
    // JOYB bit4..2 are hard-wired low inputs (read back as 1); joy2/joy4 are unmodeled.
    return 0x40 | 0x1C;
  }

  runAutoRead() {
    this.autoState = this.serialToAutoWord(this.computeStateWord());
  }

  getAutoLow() {
    return this.autoState & 0xFF;
  }

  getAutoHigh() {
    return (this.autoState >>> 8) & 0xFF;
  }
}
