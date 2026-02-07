import { spawnSync } from "node:child_process";

const tests = [
  ["tests/cartridge-coprocessor-test.mjs"],
  ["tests/cpu-regression-test.mjs"],
  ["tests/ppu-regression-test.mjs"],
  ["tests/bus-irq-test.mjs"],
  ["tests/bus-joy-auto-test.mjs"],
  ["tests/hdma-smoke-test.mjs"],
  ["tests/apu-handshake-test.mjs"],
  ["tests/spctest-smoke-test.mjs"],
  ["tests/joypad-test.mjs"],
  ["tests/smw-boot-display-test.mjs"],
  ["tests/render-timing-test.mjs"],
];

let failed = false;

for (const [script] of tests) {
  console.log(`\\n==> ${script}`);
  const r = spawnSync(process.execPath, ["--experimental-default-type=module", script], {
    stdio: "inherit",
  });

  if (r.status !== 0) {
    failed = true;
  }
}

if (failed) {
  process.exitCode = 1;
} else {
  console.log("\\nAll tests passed.");
}
