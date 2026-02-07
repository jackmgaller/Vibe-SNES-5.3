import assert from "node:assert/strict";
import { PPU } from "../js/emu/ppu.js";

function bgr555ToRgba32(color) {
  const r5 = color & 0x1F;
  const g5 = (color >>> 5) & 0x1F;
  const b5 = (color >>> 10) & 0x1F;
  const r = (r5 << 3) | (r5 >>> 2);
  const g = (g5 << 3) | (g5 >>> 2);
  const b = (b5 << 3) | (b5 >>> 2);
  return (0xFF << 24) | (b << 16) | (g << 8) | r;
}

function testVmaddrIncrementControl() {
  const ppu = new PPU();

  // bit7=1 -> increment after high-byte access
  ppu.vmain = 0x80;
  ppu.vmaddr = 0x1234;
  ppu.writeRegister(0x2118, 0xAA);
  assert.equal(ppu.vmaddr, 0x1234, "VMAIN bit7=1 must not increment on low-byte write");
  ppu.writeRegister(0x2119, 0xBB);
  assert.equal(ppu.vmaddr, 0x1235, "VMAIN bit7=1 must increment on high-byte write");

  // bit7=0 -> increment after low-byte access
  ppu.vmain = 0x00;
  ppu.vmaddr = 0x1234;
  ppu.writeRegister(0x2118, 0x11);
  assert.equal(ppu.vmaddr, 0x1235, "VMAIN bit7=0 must increment on low-byte write");
  ppu.writeRegister(0x2119, 0x22);
  assert.equal(ppu.vmaddr, 0x1235, "VMAIN bit7=0 must not increment on high-byte write");
}

function rotateLeftBy3(value, bits) {
  const mask = (1 << bits) - 1;
  const v = value & mask;
  return ((v << 3) | (v >>> (bits - 3))) & mask;
}

function testVramAddressTranslationModes() {
  const ppu = new PPU();
  const cases = [
    // mode=1 (8-bit): YYYxxxxx -> xxxxxYYY
    { mode: 1, bits: 8, low: 0x72, expectedLow: 0x93 },
    // mode=2 (9-bit): YYYxxxxxP -> xxxxxPYYY
    { mode: 2, bits: 9, low: 0x163, expectedLow: 0x11D },
    // mode=3 (10-bit): YYYxxxxxPP -> xxxxxPPYYY
    { mode: 3, bits: 10, low: 0x326, expectedLow: 0x136 },
  ];

  for (const c of cases) {
    const upper = 0x5400 & (~((1 << c.bits) - 1));
    const vmaddr = upper | c.low;
    const expectedWord = upper | c.expectedLow;
    const expectedFromRotate = upper | rotateLeftBy3(c.low, c.bits);
    assert.equal(expectedWord, expectedFromRotate, "test vector should match rotate-left-by-3 rule");

    ppu.reset();
    // bit7=1 so low-byte write does not auto-increment; bits3-2 select translation mode
    ppu.vmain = 0x80 | (c.mode << 2);
    ppu.vmaddr = vmaddr & 0x7FFF;

    ppu.writeRegister(0x2118, 0xAB);
    ppu.writeRegister(0x2119, 0xCD);

    const base = ((expectedWord & 0x7FFF) << 1) & 0xFFFF;
    assert.equal(ppu.vram[base], 0xAB, `VMAIN translation mode ${c.mode} should map low-byte write to rotated address`);
    assert.equal(ppu.vram[(base + 1) & 0xFFFF], 0xCD, `VMAIN translation mode ${c.mode} should map high-byte write to rotated address`);
  }
}

function testBgMapEntryDecodeAndFlip() {
  const ppu = new PPU();
  ppu.inidisp = 0x0F;
  ppu.bgmode = 0x00; // Mode 0 (2bpp BGs)
  ppu.tm = 0x01; // BG1 on
  ppu.bgsc[0] = 0x04; // map base 0x0800 (1K-word units)
  ppu.bg12nba = 0x00; // BG1 char base 0

  // Tile #0, row0, left-most pixel set (colorId=1).
  ppu.vram[0] = 0x80; // plane0 row0
  ppu.vram[1] = 0x00; // plane1 row0

  const palette = 5;
  const colorId = 1;
  const paletteIndex = (palette * 4) + colorId;
  ppu.cgram[paletteIndex] = 0x001F; // bright red
  const expectedColor = bgr555ToRgba32(0x001F);

  // BG map entry format: vhopppcc cccccccc
  // tile=0, palette=5, no flips/priority.
  const entry = (palette << 10);
  ppu.vram[0x0800] = entry & 0xFF;
  ppu.vram[0x0801] = (entry >>> 8) & 0xFF;

  const frame = ppu.renderFrame();
  assert.equal(frame[0] >>> 0, expectedColor >>> 0, "BG map palette bits must be decoded from bits 10..12");

  // Same tile but both flips set: active pixel moves from (0,0) to (7,7).
  const flippedEntry = entry | 0xC000;
  ppu.vram[0x0800] = flippedEntry & 0xFF;
  ppu.vram[0x0801] = (flippedEntry >>> 8) & 0xFF;
  ppu.fillBackdrop();
  const frameFlipped = ppu.renderFrame();

  assert.notEqual(frameFlipped[0] >>> 0, expectedColor >>> 0, "H/V flip should move pixel away from (0,0)");
  assert.equal(frameFlipped[(7 * 256) + 7] >>> 0, expectedColor >>> 0, "H/V flip bits must be decoded from bits 14/15");
}

function testBgMapLayout64x32ScreenBlocks() {
  const ppu = new PPU();
  ppu.inidisp = 0x0F;
  ppu.bgmode = 0x00; // Mode 0 (2bpp)
  ppu.tm = 0x01; // BG1 on
  ppu.bg12nba = 0x00; // char base 0
  // base=0x0800, size=64x32
  ppu.bgsc[0] = 0x05;
  // Scroll to map tileX 32..63 into visible area.
  ppu.scrollX[0] = 32 * 8;
  ppu.scrollY[0] = 0;

  // Tile #0 with colorId=1 at pixel (0,0).
  ppu.vram[0] = 0x80;
  ppu.vram[1] = 0x00;

  const palette = 3;
  const paletteIndex = (palette * 4) + 1;
  ppu.cgram[paletteIndex] = 0x03E0; // green
  const expected = bgr555ToRgba32(0x03E0) >>> 0;

  // In 64x32 layout, tile (32,0) is in screen block #1 at base+0x800.
  const entry = (palette << 10) | 0x0000;
  ppu.vram[0x1000] = entry & 0xFF;
  ppu.vram[0x1001] = (entry >>> 8) & 0xFF;

  const frame = ppu.renderFrame();
  assert.equal(frame[0] >>> 0, expected, "64x32 BG map must use block-based screen layout (not linear indexing)");
}

function testBgBaseUnitScaling() {
  const ppu = new PPU();
  ppu.inidisp = 0x0F;
  ppu.bgmode = 0x00; // Mode 0 (2bpp)
  ppu.tm = 0x01; // BG1 on
  ppu.bgsc[0] = 0x00; // map base 0
  ppu.bg12nba = 0x01; // BG1 char base = 1 * 0x2000 bytes

  // Tile #0 at char base 0x2000 with colorId=1 at (0,0)
  ppu.vram[0x2000] = 0x80;
  ppu.vram[0x2001] = 0x00;

  const palette = 2;
  const paletteIndex = (palette * 4) + 1;
  ppu.cgram[paletteIndex] = 0x7C00; // blue
  const expected = bgr555ToRgba32(0x7C00) >>> 0;

  // Map entry at base 0 points to tile0/palette2.
  const entry = (palette << 10);
  ppu.vram[0x0000] = entry & 0xFF;
  ppu.vram[0x0001] = (entry >>> 8) & 0xFF;

  const frame = ppu.renderFrame();
  assert.equal(frame[0] >>> 0, expected, "BG char base units must be 4K words (0x2000 bytes)");
}

function testScrollWriteLatchSemantics() {
  const ppu = new PPU();

  ppu.writeRegister(0x210D, 0x34);
  assert.equal(ppu.scrollX[0], 0x3400, "First BGnHOFS write should use BG_old and prior HOFS fine bits");

  ppu.writeRegister(0x210D, 0x12);
  assert.equal(ppu.scrollX[0], 0x1234, "Second BGnHOFS write should preserve low fine bits from prior HOFS");

  ppu.writeRegister(0x210E, 0x78);
  assert.equal(ppu.scrollY[0], 0x7812, "First BGnVOFS write should combine current byte with BG_old");

  ppu.writeRegister(0x210E, 0x56);
  assert.equal(ppu.scrollY[0], 0x5678, "Second BGnVOFS write should update using shared BG_old latch");
}

function testMode7SharedWriteLatch() {
  const ppu = new PPU();

  ppu.writeRegister(0x211B, 0xAA);
  assert.equal(ppu.m7.a, 0xAA00, "M7 write-twice path should start with old=0");

  ppu.writeRegister(0x211B, 0xBB);
  assert.equal(ppu.m7.a, 0xBBAA, "M7 register should combine new byte with prior shared latch");

  ppu.writeRegister(0x210D, 0xCC);
  assert.equal(ppu.m7.hofs, 0xCCBB, "M7 shared latch must be shared with 210D/210E");

  ppu.writeRegister(0x211F, 0xDD);
  assert.equal(ppu.m7.x, 0xDDCC, "M7 shared latch must be shared across all write-twice M7 registers");
}

function testObjNameSelectOffsetUnits() {
  const ppu = new PPU();
  ppu.inidisp = 0x0F;
  ppu.tm = 0x10; // OBJ on
  ppu.obsel = 0x08; // name-select gap = 1 * 0x2000 bytes

  // OBJ0 at (0,0), tile=0, name-select=1.
  ppu.oam[0] = 0x00;
  ppu.oam[1] = 0x00;
  ppu.oam[2] = 0x00;
  ppu.oam[3] = 0x01; // name-select bit

  // Tile bit8 always jumps by 0x2000 bytes, plus OBSEL gap (here +0x2000).
  // So tile #100 maps to char-base+0x4000.
  for (let row = 0; row < 8; row += 1) {
    ppu.vram[0x4000 + (row * 2)] = 0xFF;
    ppu.vram[0x4000 + (row * 2) + 1] = 0x00;
  }

  ppu.cgram[129] = 0x001F; // OBJ palette0, color1
  const expected = bgr555ToRgba32(0x001F) >>> 0;
  const frame = ppu.renderFrame();
  assert.equal(frame[0] >>> 0, expected, "OBJ name-select gap units must be 4K words (0x2000 bytes)");
}

function testObjLargeSpriteUsesSizeBitAndSubtiles() {
  const ppu = new PPU();
  ppu.inidisp = 0x0F;
  ppu.tm = 0x10; // OBJ on
  ppu.obsel = 0x00; // size mode 0: small=8x8, large=16x16

  // OBJ0 at (0,0), tile=0, palette0, no flips.
  ppu.oam[0] = 0x00;
  ppu.oam[1] = 0x00;
  ppu.oam[2] = 0x00;
  ppu.oam[3] = 0x00;
  // High-table bits for OBJ0: xmsb=0, size=1 (large sprite).
  ppu.oam[512] = 0x02;

  // Fill the four 8x8 tiles used by a 16x16 sprite base tile 0: 0,1,16,17.
  for (const t of [0, 1, 16, 17]) {
    const base = t * 32;
    for (let row = 0; row < 8; row += 1) {
      ppu.vram[base + (row * 2)] = 0xFF;
      ppu.vram[base + (row * 2) + 1] = 0x00;
    }
  }

  ppu.cgram[129] = 0x03E0; // green
  const expected = bgr555ToRgba32(0x03E0) >>> 0;
  const frame = ppu.renderFrame();
  // Bottom-right quadrant pixel must be drawn if 16x16 composition works.
  assert.equal(frame[(12 * 256) + 12] >>> 0, expected, "Large OBJ should compose multiple 8x8 subtiles");
}

function testObjTileIndexNoCarryAcrossSubtiles() {
  const ppu = new PPU();
  ppu.inidisp = 0x0F;
  ppu.tm = 0x10; // OBJ on
  ppu.obsel = 0x08; // namesel gap = 0x2000 bytes

  // OBJ0 16x16 using start tile 0xFF with namesel=1 => base tile index 0x1FF.
  // Per SNES OBJ rules, right subtile is 0x1F0 and lower-left is 0x10F (no carries).
  ppu.oam[0] = 0x00;
  ppu.oam[1] = 0x00;
  ppu.oam[2] = 0xFF;
  ppu.oam[3] = 0x01; // namesel=1
  ppu.oam[512] = 0x02; // large sprite

  // With tile bit8 set and gap=0x2000, bank base is 0x4000.
  // top-right subtile should be tile 0x1F0 -> 0x4000 + 0x1E00.
  const topRightBase = 0x5E00;
  for (let row = 0; row < 8; row += 1) {
    ppu.vram[topRightBase + (row * 2)] = 0xFF;
    ppu.vram[topRightBase + (row * 2) + 1] = 0x00;
  }

  // bottom-left subtile should be tile 0x10F -> 0x4000 + 0x01E0.
  const bottomLeftBase = 0x41E0;
  for (let row = 0; row < 8; row += 1) {
    ppu.vram[bottomLeftBase + (row * 2)] = 0xFF;
    ppu.vram[bottomLeftBase + (row * 2) + 1] = 0x00;
  }

  ppu.cgram[129] = 0x7C00; // blue
  const expected = bgr555ToRgba32(0x7C00) >>> 0;
  const frame = ppu.renderFrame();

  // Pixel in top-right quadrant (x=12,y=4) must come from tile 0x1F0.
  assert.equal(frame[(4 * 256) + 12] >>> 0, expected, "OBJ subtile X increment must not carry into Y nibble");
  // Pixel in bottom-left quadrant (x=4,y=12) must come from tile 0x10F.
  assert.equal(frame[(12 * 256) + 4] >>> 0, expected, "OBJ subtile Y increment must not carry into tile bit8");
}

function testOamAddressAndWriteSemantics() {
  const ppu = new PPU();

  // Writing 2102/2103 updates reload and copies it to address register with bit0 forced to 0.
  ppu.writeRegister(0x2102, 0x01);
  ppu.writeRegister(0x2103, 0x00);
  assert.equal(ppu.oamAddr, 0x0002, "OAM address should be word-based reload << 1");

  // Low table write latch behavior (<0x200): even write latches only, odd write commits pair.
  ppu.writeRegister(0x2102, 0x00);
  ppu.writeRegister(0x2103, 0x00);
  ppu.writeRegister(0x2104, 0x12); // even addr 0, latch only
  assert.equal(ppu.oam[0], 0x00, "Even low-table OAM write should not commit until odd write");
  ppu.writeRegister(0x2104, 0x34); // odd addr 1, commit word
  assert.equal(ppu.oam[0], 0x12, "Odd low-table OAM write should commit latched low byte");
  assert.equal(ppu.oam[1], 0x34, "Odd low-table OAM write should commit high byte");

  // High table writes (>=0x200) are direct bytes.
  ppu.writeRegister(0x2102, 0x00);
  ppu.writeRegister(0x2103, 0x01); // reload=0x100 -> addr=0x200
  ppu.writeRegister(0x2104, 0x56);
  assert.equal(ppu.oam[0x200], 0x56, "High-table OAM write should write direct byte");
}

function testBackdropColorMathUsesSubscreenLayers() {
  const ppu = new PPU();
  ppu.inidisp = 0x0F;
  ppu.bgmode = 0x00; // Mode 0
  ppu.tm = 0x00; // no main-screen BG/OBJ, backdrop only
  ppu.ts = 0x01; // BG1 only on subscreen
  ppu.cgwsel = 0x02; // sub-screen BG/OBJ enabled
  ppu.cgadsub = 0x20; // color math enabled for main backdrop
  ppu.bgsc[0] = 0x00; // map base 0
  ppu.bg12nba = 0x00; // char base 0

  // Tile #0 pixel (0,0) -> colorId=1.
  ppu.vram[0x0010] = 0x80;
  ppu.vram[0x0011] = 0x00;
  // BG map entry tile1 palette0.
  ppu.vram[0x0000] = 0x00;
  ppu.vram[0x0001] = 0x00;
  ppu.vram[0x0000] = 0x01; // map tile index 1
  ppu.vram[0x0001] = 0x00;

  ppu.cgram[0] = 0x7C00; // main backdrop blue
  ppu.cgram[1] = 0x03E0; // subscreen BG1 green
  const expected = bgr555ToRgba32(0x7FE0) >>> 0; // blue + green
  const frame = ppu.renderFrame();
  assert.equal(frame[0] >>> 0, expected, "Main backdrop color math should combine with subscreen BG pixels");
}

function run() {
  testVmaddrIncrementControl();
  testVramAddressTranslationModes();
  testBgMapEntryDecodeAndFlip();
  testBgMapLayout64x32ScreenBlocks();
  testBgBaseUnitScaling();
  testScrollWriteLatchSemantics();
  testMode7SharedWriteLatch();
  testObjNameSelectOffsetUnits();
  testObjLargeSpriteUsesSizeBitAndSubtiles();
  testObjTileIndexNoCarryAcrossSubtiles();
  testOamAddressAndWriteSemantics();
  testBackdropColorMathUsesSubscreenLayers();
  console.log("PPU regression tests passed.");
}

run();
