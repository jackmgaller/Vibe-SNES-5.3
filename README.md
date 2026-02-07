# SNES Emulator (HTML + Canvas + JS)

This project implements a modular, dependency-free SNES emulator scaffold in plain JavaScript.

## Files

- `index.html` - UI and canvas surface.
- `styles.css` - page styling.
- `js/main.js` - frontend wiring (ROM load, run/pause, input, status).
- `js/emu/snes.js` - system orchestrator.
- `js/emu/cartridge.js` - ROM parser + LoROM/HiROM mapper + SRAM mapping.
- `js/emu/bus.js` - CPU bus, WRAM mapping, IO registers, DMA, timing/NMI.
- `js/emu/cpu65c816.js` - 65C816 interpreter core.
- `js/emu/ppu.js` - PPU register model, VRAM/CGRAM/OAM, tile-based renderer.
- `js/emu/apu.js` - APU communication port stub.
- `js/emu/joypad.js` - controller input/latching.
- `js/emu/util.js` - shared helpers.
- `tests/cpu-regression-test.mjs` - CPU regressions (BRA, MVN/MVP ordering, `(dp)` decode path).
- `tests/cartridge-coprocessor-test.mjs` - cartridge header coprocessor detection regressions.
- `tests/ppu-regression-test.mjs` - PPU register regressions (`VMAIN` VRAM increment semantics).
- `tests/bus-irq-test.mjs` - bus timing IRQ/TIMEUP regressions (`$4200/$4207-$420A/$4211`).
- `tests/apu-handshake-test.mjs` - APU boot/upload handshake regressions.
- `tests/joypad-test.mjs` - joypad auto-read and serial protocol regressions.
- `tests/smw-boot-display-test.mjs` - Super Mario World boot/display integration test.
- `tests/render-timing-test.mjs` - snapshot test at simulated 1s and 10s.
- `tests/render-timing-baselines.json` - expected hashes/statistics for timing snapshots.
- `tests/run-all.mjs` - runs the test suite.

## How To Run

1. Start a local static file server from this folder.
   - Example with Python: `python -m http.server 8080`
2. Open `http://localhost:8080`.
3. Load ROMs via:
   - file picker, or
   - bundled dropdown (`roms/Super Mario World.smc`, `roms/Super Mario Kart.sfc`).

## Controls

- D-pad: arrow keys
- `Z` = B
- `X` = A
- `A` = Y
- `S` = X
- `Enter` = Start
- `Shift` = Select
- `Q` = L
- `W` = R

## Render Timing Test

Run the timing snapshot test:

- `node --experimental-default-type=module tests/render-timing-test.mjs`

Record/update baseline snapshots:

- `node --experimental-default-type=module tests/render-timing-test.mjs --record`

The test renders at simulated `1s` and `10s` (60 fps stepping), prints hashes/stats, and verifies them against `tests/render-timing-baselines.json`.

Run all tests:

- `node --experimental-default-type=module tests/run-all.mjs`

## Current Scope

Implemented:

- LoROM/HiROM ROM mapping with optional 512-byte copier-header stripping.
- WRAM and CPU IO mapping (`21xx`, `42xx`, `43xx`, basic `4016/4017`).
- General-purpose DMA execution (core transfer modes).
- Simplified NTSC timing loop with VBlank/NMI behavior.
- Basic H/V IRQ timing and TIMEUP latch behavior.
- Broad 65C816 opcode coverage for core game execution paths.
- PPU register handling for VRAM/CGRAM/OAM uploads and tile rendering (BG + basic OBJ).
- Mode 0 / Mode 1 background rendering plus approximate Mode 7 fallback.

Known limitations:

- Not cycle-accurate.
- APU/DSP audio is stubbed (silent).
- PPU features are partial (sprite size/priority edge cases, windows, color math, HDMA effects).
- DSP-1 coprocessor is not implemented yet (affects games like Super Mario Kart).
- SA-1 and other cartridge coprocessors are not implemented yet (affects games like Kirby Super Star).
- Some less-common 65C816 opcodes/edge cases are still treated as NOP-equivalent.

This architecture is intentionally modular so unsupported behavior can be extended per subsystem without rewriting the whole emulator.
