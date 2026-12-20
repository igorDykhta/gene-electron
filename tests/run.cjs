const { spawnSync } = require("node:child_process");
const { fixture } = require("./fixture.cjs");
const { mkdirSync } = require("node:fs");
const { join } = require("node:path");
const f = fixture();
try {
  mkdirSync(join(f.root, "profile"));
  const env = { ...process.env, GENE_SMOKE: "1", GENE_LIBRARY: f.root };
  delete env.GENE_DEV;
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require("electron"), ["."], {
    env,
    stdio: "inherit",
    timeout: 90000,
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  f.clean();
}
