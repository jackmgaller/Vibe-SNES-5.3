import { u24 } from "./util.js";

function isPrintableAscii(byte) {
  return byte === 0 || (byte >= 0x20 && byte <= 0x7E);
}

function decodeTitle(bytes, offset) {
  const titleBytes = bytes.slice(offset, offset + 21);
  return String.fromCharCode(...titleBytes).replace(/\0+$/g, "").trimEnd();
}

function looksPlausibleHeader(bytes, headerOffset) {
  if (headerOffset + 0x20 >= bytes.length) {
    return -1;
  }

  let score = 0;
  const mapMode = bytes[headerOffset + 0x15];
  const mapModeLow = mapMode & 0x0F;
  const checksumComplement = bytes[headerOffset + 0x1C] | (bytes[headerOffset + 0x1D] << 8);
  const checksum = bytes[headerOffset + 0x1E] | (bytes[headerOffset + 0x1F] << 8);

  if ([0, 1, 2, 3, 5, 0x0A].includes(mapModeLow)) {
    score += 4;
  }

  if (((checksum + checksumComplement) & 0xFFFF) === 0xFFFF) {
    score += 4;
  }

  let printable = 0;
  for (let i = 0; i < 21; i += 1) {
    if (isPrintableAscii(bytes[headerOffset + i])) {
      printable += 1;
    }
  }
  if (printable >= 18) {
    score += 3;
  }

  const romSizeExp = bytes[headerOffset + 0x17];
  if (romSizeExp >= 7 && romSizeExp <= 14) {
    score += 1;
  }

  const nativeReset = bytes[headerOffset + 0x3C] | (bytes[headerOffset + 0x3D] << 8);
  const emuReset = bytes[headerOffset + 0x3E] | (bytes[headerOffset + 0x3F] << 8);
  if (nativeReset >= 0x8000 || emuReset >= 0x8000) {
    score += 2;
  }

  return score;
}

function detectHeader(bytes) {
  const candidates = [
    { name: "LoROM", headerOffset: 0x7FC0, mapper: "lorom" },
    { name: "HiROM", headerOffset: 0xFFC0, mapper: "hirom" },
    { name: "ExHiROM", headerOffset: 0x40FFC0, mapper: "hirom" },
  ];

  let best = null;

  for (const candidate of candidates) {
    const score = looksPlausibleHeader(bytes, candidate.headerOffset);
    if (score < 0) {
      continue;
    }

    if (!best || score > best.score) {
      best = { ...candidate, score };
    }
  }

  if (!best) {
    return {
      mapper: "lorom",
      headerOffset: 0x7FC0,
      mapMode: 0x20,
      title: "UNKNOWN",
      score: 0,
    };
  }

  const h = best.headerOffset;
  const mapMode = bytes[h + 0x15];
  const mapModeLow = mapMode & 0x0F;

  // Header map mode is more reliable than location for atypical dumps.
  let mapper = best.mapper;
  if ([0, 2, 3].includes(mapModeLow)) {
    mapper = "lorom";
  } else if ([1, 5, 0x0A].includes(mapModeLow)) {
    mapper = "hirom";
  }

  return {
    mapper,
    headerOffset: h,
    mapMode,
    title: decodeTitle(bytes, h),
    score: best.score,
    romType: bytes[h + 0x16],
    romSizeExp: bytes[h + 0x17],
    sramSizeExp: bytes[h + 0x18],
    destinationCode: bytes[h + 0x19],
    checksumComplement: bytes[h + 0x1C] | (bytes[h + 0x1D] << 8),
    checksum: bytes[h + 0x1E] | (bytes[h + 0x1F] << 8),
    nativeResetVector: bytes[h + 0x3C] | (bytes[h + 0x3D] << 8),
    emuResetVector: bytes[h + 0x3E] | (bytes[h + 0x3F] << 8),
  };
}

function computeRamSize(exp) {
  if (exp === 0) {
    return 0;
  }
  return 1024 << exp;
}

function decodeCoprocessor(romType) {
  const t = romType & 0xFF;
  const low = t & 0x0F;
  const high = t & 0xF0;
  const hasCoprocessor = (low >= 0x03) || low === 0x02;

  if (!hasCoprocessor) {
    return {
      name: "None",
      supported: true,
    };
  }

  let name = "Unknown";
  switch (high) {
    case 0x00: name = "DSP-n"; break;
    case 0x10: name = "GSU/SuperFX"; break;
    case 0x20: name = "OBC1"; break;
    case 0x30: name = "SA-1"; break;
    case 0x40: name = "S-DD1"; break;
    case 0x50: name = "S-RTC"; break;
    case 0xE0: name = "Other"; break;
    case 0xF0: name = "Custom"; break;
    default: break;
  }

  // Current emulator core does not implement cartridge coprocessors.
  return {
    name,
    supported: false,
  };
}

export class Cartridge {
  constructor(arrayBuffer, fileName = "ROM") {
    const raw = new Uint8Array(arrayBuffer);
    const hasCopierHeader = (raw.length % 1024) === 512;
    this.fileName = fileName;
    this.hasCopierHeader = hasCopierHeader;

    this.rom = hasCopierHeader ? raw.slice(512) : raw;
    this.header = detectHeader(this.rom);
    this.header.coprocessor = decodeCoprocessor(this.header.romType ?? 0);

    const sramBytes = computeRamSize(this.header.sramSizeExp);
    this.sram = new Uint8Array(sramBytes);
  }

  get mapper() {
    return this.header.mapper;
  }

  getInfo() {
    const h = this.header;
    return {
      fileName: this.fileName,
      romBytes: this.rom.length,
      mapper: h.mapper,
      mapMode: h.mapMode,
      romType: h.romType,
      coprocessor: h.coprocessor?.name ?? "Unknown",
      coprocessorSupported: h.coprocessor?.supported ?? false,
      title: h.title,
      sramBytes: this.sram.length,
      hasCopierHeader: this.hasCopierHeader,
      nativeResetVector: h.nativeResetVector,
      emuResetVector: h.emuResetVector,
      score: h.score,
    };
  }

  read(addr24) {
    const addr = u24(addr24);
    const bank = (addr >>> 16) & 0xFF;
    const offset = addr & 0xFFFF;

    if (this.mapper === "lorom") {
      if (this.sram.length > 0 && (((bank >= 0x70 && bank <= 0x7D) || (bank >= 0xF0 && bank <= 0xFF)) && offset < 0x8000)) {
        const sramIndex = ((((bank & 0x0F) << 15) | offset) % this.sram.length) >>> 0;
        return this.sram[sramIndex];
      }

      if (offset >= 0x8000) {
        const romIndex = ((((bank & 0x7F) << 15) | (offset - 0x8000)) % this.rom.length) >>> 0;
        return this.rom[romIndex];
      }

      return 0xFF;
    }

    // HiROM
    if (this.sram.length > 0 && (((bank >= 0x20 && bank <= 0x3F) || (bank >= 0xA0 && bank <= 0xBF)) && offset >= 0x6000 && offset <= 0x7FFF)) {
      const sramIndex = ((((bank & 0x1F) << 13) | (offset - 0x6000)) % this.sram.length) >>> 0;
      return this.sram[sramIndex];
    }

    const hiromMapped =
      ((bank >= 0x40 && bank <= 0x7D) || bank >= 0xC0) ||
      (((bank <= 0x3F) || (bank >= 0x80 && bank <= 0xBF)) && offset >= 0x8000);

    if (hiromMapped) {
      const romIndex = ((((bank & 0x3F) << 16) | offset) % this.rom.length) >>> 0;
      return this.rom[romIndex];
    }

    return 0xFF;
  }

  write(addr24, value) {
    const addr = u24(addr24);
    const bank = (addr >>> 16) & 0xFF;
    const offset = addr & 0xFFFF;
    const data = value & 0xFF;

    if (this.sram.length === 0) {
      return;
    }

    if (this.mapper === "lorom") {
      if (((bank >= 0x70 && bank <= 0x7D) || (bank >= 0xF0 && bank <= 0xFF)) && offset < 0x8000) {
        const sramIndex = ((((bank & 0x0F) << 15) | offset) % this.sram.length) >>> 0;
        this.sram[sramIndex] = data;
      }
      return;
    }

    if (((bank >= 0x20 && bank <= 0x3F) || (bank >= 0xA0 && bank <= 0xBF)) && offset >= 0x6000 && offset <= 0x7FFF) {
      const sramIndex = ((((bank & 0x1F) << 13) | (offset - 0x6000)) % this.sram.length) >>> 0;
      this.sram[sramIndex] = data;
    }
  }
}
