import assert from "node:assert/strict";
import { CPU65C816 } from "../js/emu/cpu65c816.js";

class TestBus {
  constructor() {
    this.mem = new Uint8Array(0x1000000);
  }

  read(addr) {
    return this.mem[addr & 0xFFFFFF];
  }

  write(addr, value) {
    this.mem[addr & 0xFFFFFF] = value & 0xFF;
  }

  load(addr, bytes) {
    for (let i = 0; i < bytes.length; i += 1) {
      this.mem[(addr + i) & 0xFFFFFF] = bytes[i] & 0xFF;
    }
  }
}

function setupCpuAt(bus, start) {
  bus.write(0x00FFFC, start & 0xFF);
  bus.write(0x00FFFD, (start >>> 8) & 0xFF);
  const cpu = new CPU65C816(bus);
  return cpu;
}

function testBraRelativeBase() {
  const bus = new TestBus();
  bus.load(0x008000, [0x80, 0x26, 0xEA, 0xEA]);
  const cpu = setupCpuAt(bus, 0x8000);

  cpu.step();

  assert.equal(cpu.pc, 0x8028, "BRA must branch from PC after operand fetch");
}

function testMvnSourceDestOrder() {
  const bus = new TestBus();
  bus.load(0x008000, [0x54, 0x02, 0x01]); // MVN dst=02, src=01

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  cpu.setP(0x00);
  cpu.a = 0x0000; // transfer length = A+1 => 1 byte
  cpu.x = 0x0000;
  cpu.y = 0x0000;

  bus.write(0x010000, 0x5A);

  cpu.step();

  assert.equal(bus.read(0x020000), 0x5A, "MVN should copy from source bank to destination bank");
  assert.equal(cpu.db, 0x02, "MVN must set DB to destination bank");
}

function testMvnRespectsXFlagIndexWidth() {
  const bus = new TestBus();
  // MVN dst=7F, src=7E
  bus.load(0x008000, [0x54, 0x7F, 0x7E]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  // X/Y are 8-bit when X flag is set.
  cpu.setP(0x10);
  cpu.a = 0x0003; // transfer 4 bytes
  cpu.x = 0x00FF;
  cpu.y = 0x00FE;

  bus.write(0x7E00FF, 0x51);
  bus.write(0x7E0000, 0x52);
  bus.write(0x7E0001, 0x53);
  bus.write(0x7E0002, 0x54);
  bus.write(0x7F0001, 0x00);
  bus.write(0x7F0002, 0x99);

  // Current core models MVN as repeated opcode executions via PC rewind.
  for (let i = 0; i < 4; i += 1) {
    cpu.step();
  }

  assert.equal(cpu.a, 0xFFFF);
  assert.equal(cpu.x, 0x0003, "MVN must increment X using index width");
  assert.equal(cpu.y, 0x0002, "MVN must increment Y using index width");
  assert.equal(cpu.db, 0x7F);
  assert.equal(bus.read(0x7F00FE), 0x51);
  assert.equal(bus.read(0x7F00FF), 0x52);
  assert.equal(bus.read(0x7F0000), 0x53);
  assert.equal(bus.read(0x7F0001), 0x54);
  assert.equal(bus.read(0x7F0002), 0x99);
}

function testDpIndexedIndirectXEmuDlZeroWrapsInPage() {
  const bus = new TestBus();
  // LDA ($F0,X)
  bus.load(0x008000, [0xA1, 0xF0]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = true;
  cpu.setP(0x00); // E forces M/X=1.
  cpu.d = 0x0100;
  cpu.x = 0x0010;
  cpu.db = 0x7F;

  // Expected pointer fetch addresses in E mode with DL=0:
  // ($F0 + X) wraps to $00 within page $01xx => read $0100/$0101.
  bus.write(0x000100, 0x34);
  bus.write(0x000101, 0x12);
  bus.write(0x7F1234, 0xAB);

  // Wrong pointer location if no page-wrap is applied.
  bus.write(0x000200, 0x78);
  bus.write(0x000201, 0x56);
  bus.write(0x7F5678, 0x11);

  cpu.step();

  assert.equal(cpu.a & 0xFF, 0xAB, "(dp,X) in E mode with DL=0 must wrap within direct page");
}

function testDpIndirectLongEmuDoesNotWrapPointerBytes() {
  const bus = new TestBus();
  // LDA [$FF]
  bus.load(0x008000, [0xA7, 0xFF]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = true;
  cpu.setP(0x00); // E forces M/X=1.
  cpu.d = 0x0100;

  // Correct pointer bytes are read linearly: $01FF, $0200, $0201.
  bus.write(0x0001FF, 0x34);
  bus.write(0x000200, 0x12);
  bus.write(0x000201, 0x7F);
  bus.write(0x7F1234, 0xAB);

  // Wrong bytes if implementation incorrectly wraps within page.
  bus.write(0x000100, 0x78);
  bus.write(0x000101, 0x56);
  bus.write(0x005678, 0x11);

  cpu.step();

  assert.equal(cpu.a & 0xFF, 0xAB, "[$dp] must not page-wrap pointer bytes in emulation mode");
}

function testDpIndirectEmuDlNonZeroDoesNotWrapPointerHigh() {
  const bus = new TestBus();
  // LDA ($FE)
  bus.load(0x008000, [0xB2, 0xFE]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = true;
  cpu.setP(0x00); // E forces M/X=1.
  cpu.d = 0x0101;
  cpu.db = 0x7F;

  // Correct high byte location is linear +1: $0200, not page-wrapped $0100.
  bus.write(0x0001FF, 0x34);
  bus.write(0x000200, 0x12);
  bus.write(0x000100, 0x00);
  bus.write(0x7F1234, 0xAB);

  cpu.step();

  assert.equal(cpu.a & 0xFF, 0xAB, "(dp) in E mode with DL!=0 must not page-wrap pointer high byte");
}

function testLdaDpIndirectB2() {
  const bus = new TestBus();
  // SEP #$20 ; LDA ($10) ; NOP
  bus.load(0x008000, [0xE2, 0x20, 0xB2, 0x10, 0xEA]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  cpu.setP(0x00);

  bus.write(0x000010, 0x34);
  bus.write(0x000011, 0x12);
  bus.write(0x001234, 0xAB);

  cpu.step();
  cpu.step();

  assert.equal(cpu.a & 0xFF, 0xAB, "B2 (LDA (dp)) must load via direct-page indirect pointer");
}

function testLdaDpIndirectWrapAtPageBoundary() {
  const bus = new TestBus();
  // SEP #$20 ; LDA ($FF)
  bus.load(0x008000, [0xE2, 0x20, 0xB2, 0xFF]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  cpu.setP(0x00);
  cpu.d = 0x1200;

  // Pointer must wrap within direct-page page: $12FF -> $1200
  bus.write(0x0012FF, 0x34);
  bus.write(0x001200, 0x12);
  // Wrong high byte location if implementation incorrectly uses 16-bit increment.
  bus.write(0x001300, 0x56);

  bus.write(0x001234, 0xAB);
  bus.write(0x005634, 0xCD);

  cpu.step();
  cpu.step();

  assert.equal(cpu.a & 0xFF, 0xAB, "Direct-page indirect must wrap pointer high byte at page boundary");
}

function testLdaDpIndirectLongWrapAtPageBoundary() {
  const bus = new TestBus();
  // SEP #$20 ; LDA [$FF]
  bus.load(0x008000, [0xE2, 0x20, 0xA7, 0xFF]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  cpu.setP(0x00);
  cpu.d = 0x1200;

  // Long pointer bytes are read linearly: $12FF/$1300/$1301.
  bus.write(0x0012FF, 0x34);
  bus.write(0x001300, 0x12);
  bus.write(0x001301, 0x7E);

  // Wrong wrapped locations.
  bus.write(0x001200, 0x78);
  bus.write(0x001201, 0x56);

  bus.write(0x7E1234, 0x9A);
  bus.write(0x567834, 0xCD);

  cpu.step();
  cpu.step();

  assert.equal(cpu.a & 0xFF, 0x9A, "Direct-page indirect long must read pointer bytes linearly");
}

function testLdaDpIndirectIndexedYCarriesIntoDbr() {
  const bus = new TestBus();
  // LDA ($34),Y
  bus.load(0x008000, [0xB1, 0x34]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  // 8-bit A, 16-bit index registers.
  cpu.setP(0x20);
  cpu.d = 0xFFFF;
  cpu.db = 0x7E;
  cpu.y = 0x1100;

  // Pointer at DP-wrapped $0033/$0034 => $FEDC.
  bus.write(0x000033, 0xDC);
  bus.write(0x000034, 0xFE);

  // Correct source after adding Y should carry DBR to $7F.
  bus.write(0x7F0FDC, 0xAB);
  // Wrong bank value if carry is ignored.
  bus.write(0x7E0FDC, 0x11);

  cpu.step();

  assert.equal(cpu.a & 0xFF, 0xAB, "(dp),Y must carry overflow into DBR");
}

function testLdaAbsIndexedYCarriesIntoDbr() {
  const bus = new TestBus();
  // LDA $FFFF,Y
  bus.load(0x008000, [0xB9, 0xFF, 0xFF]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  // 8-bit A, 16-bit index registers.
  cpu.setP(0x20);
  cpu.db = 0x7E;
  cpu.y = 0x0300;

  // Correct source after $FFFF + $0300 => $102FF -> bank carry to $7F.
  bus.write(0x7F02FF, 0xAB);
  // Wrong bank if carry is ignored.
  bus.write(0x7E02FF, 0x11);

  cpu.step();

  assert.equal(cpu.a & 0xFF, 0xAB, "abs,Y must carry overflow into DBR");
}

function testJmpAbsIndirectUsesBank0Pointer() {
  const bus = new TestBus();
  // JMP ($FFA2)
  bus.load(0x7E7000, [0x6C, 0xA2, 0xFF]);

  // Correct pointer location is bank 00.
  bus.write(0x00FFA2, 0x00);
  bus.write(0x00FFA3, 0x80);
  // Wrong pointer if implementation incorrectly uses PBR bank.
  bus.write(0x7EFFA2, 0x34);
  bus.write(0x7EFFA3, 0x12);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  cpu.setP(0x00);
  cpu.pb = 0x7E;
  cpu.pc = 0x7000;

  cpu.step();

  assert.equal(cpu.pb, 0x7E, "JMP (abs) must preserve PBR");
  assert.equal(cpu.pc, 0x8000, "JMP (abs) must read pointer from bank 00");
}

function testJmlAbsIndirectUsesBank0Pointer() {
  const bus = new TestBus();
  // JML [$FFA4]
  bus.load(0x7E7000, [0xDC, 0xA4, 0xFF]);

  // Correct pointer location is bank 00.
  bus.write(0x00FFA4, 0x00);
  bus.write(0x00FFA5, 0x80);
  bus.write(0x00FFA6, 0x7E);
  // Wrong pointer if implementation incorrectly uses PBR bank.
  bus.write(0x7EFFA4, 0x78);
  bus.write(0x7EFFA5, 0x56);
  bus.write(0x7EFFA6, 0x34);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  cpu.setP(0x00);
  cpu.pb = 0x7E;
  cpu.pc = 0x7000;

  cpu.step();

  assert.equal(cpu.pb, 0x7E, "JML [abs] must use bank byte from pointer in bank 00");
  assert.equal(cpu.pc, 0x8000, "JML [abs] must read pointer from bank 00");
}

function testJslEmuStackWriteQuirkAt0100() {
  const bus = new TestBus();
  // JSL $7E8000
  bus.load(0x7F7000, [0x22, 0x00, 0x80, 0x7E]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = true;
  cpu.setP(0xFF);
  cpu.pb = 0x7F;
  cpu.pc = 0x7000;
  cpu.s = 0x0100;

  cpu.step();

  assert.equal(cpu.s, 0x01FD, "JSL should leave S at $01FD in emulation mode");
  assert.equal(bus.read(0x000100), 0x7F, "JSL should push PBR to $0100");
  assert.equal(bus.read(0x0000FF), 0x70, "JSL should push return high byte to $00FF");
  assert.equal(bus.read(0x0000FE), 0x03, "JSL should push return low byte to $00FE");
}

function testJsrAbsXIndirectEmuStackWriteQuirkAt0100() {
  const bus = new TestBus();
  // JSR ($FFFF,X)
  bus.load(0x7E7000, [0xFC, 0xFF, 0xFF]);
  bus.write(0x7E0080, 0x00);
  bus.write(0x7E0081, 0x80);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = true;
  cpu.setP(0x30);
  cpu.pb = 0x7E;
  cpu.pc = 0x7000;
  cpu.s = 0x0100;
  cpu.x = 0x0081;

  cpu.step();

  assert.equal(cpu.s, 0x01FE, "JSR (abs,X) should leave S at $01FE in emulation mode");
  assert.equal(bus.read(0x000100), 0x70, "JSR (abs,X) should push return high byte to $0100");
  assert.equal(bus.read(0x0000FF), 0x02, "JSR (abs,X) should push return low byte to $00FF");
}

function testPeaEmuStackWriteQuirkAt0100() {
  const bus = new TestBus();
  // PEA $9876
  bus.load(0x008000, [0xF4, 0x76, 0x98]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = true;
  cpu.setP(0xFF);
  cpu.s = 0x0100;

  cpu.step();

  assert.equal(cpu.s, 0x01FE, "PEA should leave S at $01FE in emulation mode");
  assert.equal(bus.read(0x000100), 0x98, "PEA should push high byte to $0100");
  assert.equal(bus.read(0x0000FF), 0x76, "PEA should push low byte to $00FF");
}

function testPhdEmuStackWriteQuirkAt0100() {
  const bus = new TestBus();
  bus.load(0x008000, [0x0B]); // PHD

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = true;
  cpu.setP(0xFF);
  cpu.s = 0x0100;
  cpu.d = 0x1357;

  cpu.step();

  assert.equal(cpu.s, 0x01FE, "PHD should leave S at $01FE in emulation mode");
  assert.equal(bus.read(0x000100), 0x13, "PHD should push high byte to $0100");
  assert.equal(bus.read(0x0000FF), 0x57, "PHD should push low byte to $00FF");
}

function testPlbEmuS1ffReads0200() {
  const bus = new TestBus();
  bus.load(0x008000, [0xAB]); // PLB

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = true;
  cpu.setP(0x30);
  cpu.s = 0x01FF;
  bus.write(0x000100, 0x11);
  bus.write(0x000200, 0x3D);

  cpu.step();

  assert.equal(cpu.db, 0x3D, "PLB with S=$01FF should read from $0200");
  assert.equal(cpu.s, 0x0100, "PLB should update S to $0100");
}

function testPldEmuS1ffReads0200And0201() {
  const bus = new TestBus();
  bus.load(0x008000, [0x2B]); // PLD

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = true;
  cpu.setP(0x30);
  cpu.s = 0x01FF;
  bus.write(0x000200, 0x56);
  bus.write(0x000201, 0x13);

  cpu.step();

  assert.equal(cpu.d, 0x1356, "PLD with S=$01FF should read from $0200/$0201");
  assert.equal(cpu.s, 0x0101, "PLD should update S to $0101");
}

function testRtlEmuS1ffReads0200To0202() {
  const bus = new TestBus();
  bus.load(0x008000, [0x6B]); // RTL

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = true;
  cpu.setP(0x30);
  cpu.s = 0x01FF;
  bus.write(0x000200, 0x34);
  bus.write(0x000201, 0x12);
  bus.write(0x000202, 0x7E);

  cpu.step();

  assert.equal(cpu.pc, 0x1235, "RTL with S=$01FF should pull return PC from $0200/$0201 and increment");
  assert.equal(cpu.pb, 0x7E, "RTL with S=$01FF should pull bank from $0202");
  assert.equal(cpu.s, 0x0102, "RTL should update S to $0102");
}

function testTscAlwaysTransfers16Bit() {
  const bus = new TestBus();
  bus.load(0x008000, [0x3B]); // TSC

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  cpu.setP(0x20); // M=1
  cpu.s = 0x0200;
  cpu.a = 0x1234;

  cpu.step();

  assert.equal(cpu.a, 0x0200, "TSC must transfer full 16-bit S into A even when M=1");
}

function testTdcAlwaysTransfers16Bit() {
  const bus = new TestBus();
  bus.load(0x008000, [0x7B]); // TDC

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  cpu.setP(0x20); // M=1
  cpu.d = 0x8000;
  cpu.a = 0x00FF;

  cpu.step();

  assert.equal(cpu.a, 0x8000, "TDC must transfer full 16-bit D into A even when M=1");
  assert.equal((cpu.p & 0x80) !== 0, true, "TDC should set N from bit 15");
}

function testAdcDecimalSetsVFromTopNibbleCarry() {
  const bus = new TestBus();
  // ADC #$4470
  bus.load(0x008000, [0x69, 0x70, 0x44]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  cpu.setP(0x08); // Decimal mode, 16-bit A.
  cpu.a = 0x3550;

  cpu.step();

  assert.equal(cpu.a, 0x8020, "Decimal ADC should produce BCD-adjusted 16-bit result");
  assert.equal((cpu.p & 0x40) !== 0, true, "Decimal ADC should set V based on top-nibble binary sum");
  assert.equal((cpu.p & 0x80) !== 0, true, "Decimal ADC should set N from result");
  assert.equal((cpu.p & 0x01) !== 0, false, "Decimal ADC should keep C clear when no carry-out");
}

function testSbcDecimalSetsVFromTopNibbleBorrow() {
  const bus = new TestBus();
  // SBC #$9000
  bus.load(0x008000, [0xE9, 0x00, 0x90]);

  const cpu = setupCpuAt(bus, 0x8000);
  cpu.e = false;
  cpu.setP(0x09); // Decimal mode with carry set, 16-bit A.
  cpu.a = 0x1000;

  cpu.step();

  assert.equal(cpu.a, 0x2000, "Decimal SBC should produce BCD-adjusted 16-bit result");
  assert.equal((cpu.p & 0x40) !== 0, true, "Decimal SBC should set V from top-nibble subtraction");
  assert.equal((cpu.p & 0x01) !== 0, false, "Decimal SBC should clear C when borrow-out occurs");
}

function run() {
  testBraRelativeBase();
  testMvnSourceDestOrder();
  testMvnRespectsXFlagIndexWidth();
  testDpIndexedIndirectXEmuDlZeroWrapsInPage();
  testDpIndirectLongEmuDoesNotWrapPointerBytes();
  testDpIndirectEmuDlNonZeroDoesNotWrapPointerHigh();
  testLdaDpIndirectB2();
  testLdaDpIndirectWrapAtPageBoundary();
  testLdaDpIndirectLongWrapAtPageBoundary();
  testLdaDpIndirectIndexedYCarriesIntoDbr();
  testLdaAbsIndexedYCarriesIntoDbr();
  testJmpAbsIndirectUsesBank0Pointer();
  testJmlAbsIndirectUsesBank0Pointer();
  testJslEmuStackWriteQuirkAt0100();
  testJsrAbsXIndirectEmuStackWriteQuirkAt0100();
  testPeaEmuStackWriteQuirkAt0100();
  testPhdEmuStackWriteQuirkAt0100();
  testPlbEmuS1ffReads0200();
  testPldEmuS1ffReads0200And0201();
  testRtlEmuS1ffReads0200To0202();
  testTscAlwaysTransfers16Bit();
  testTdcAlwaysTransfers16Bit();
  testAdcDecimalSetsVFromTopNibbleCarry();
  testSbcDecimalSetsVFromTopNibbleBorrow();
  console.log("CPU regression tests passed.");
}

run();
