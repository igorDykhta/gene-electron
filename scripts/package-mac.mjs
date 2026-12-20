import { execFileSync } from "node:child_process";
import { packager } from "@electron/packager";
import { createCanvas } from "@napi-rs/canvas";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";

if (process.platform !== "darwin") throw Error("Build this target on macOS.");
const meta = JSON.parse(readFileSync("package.json", "utf8"));
const stage = mkdtempSync(join(tmpdir(), "register-build-"));
const app = join(stage, "app");
function block(type, bytes) {
  const header = Buffer.alloc(8);
  header.write(type);
  header.writeUInt32BE(bytes.length + 8, 4);
  return Buffer.concat([header, bytes]);
}
// Draw the app icon at build time. No image assets are stored in the repository.
function drawBook(ctx, size) {
  ctx.scale(size / 1024, size / 1024);
  const cover = ctx.createLinearGradient(0, 70, 0, 954);
  cover.addColorStop(0, "#2c7862");
  cover.addColorStop(1, "#123e34");
  ctx.fillStyle = cover;
  ctx.beginPath();
  ctx.roundRect(70, 70, 884, 884, 202);
  ctx.fill();
  for (const side of [1, -1]) {
    ctx.save();
    if (side === -1) {
      ctx.translate(1024, 0);
      ctx.scale(-1, 1);
    }
    ctx.beginPath();
    ctx.moveTo(214, 310);
    ctx.quadraticCurveTo(373, 258, 494, 361);
    ctx.lineTo(494, 739);
    ctx.quadraticCurveTo(373, 643, 214, 690);
    ctx.closePath();
    ctx.fillStyle = "#fff4d7";
    ctx.fill();
    ctx.strokeStyle = "#45705f";
    ctx.lineWidth = 25;
    ctx.lineCap = "round";
    for (const y of [398, 499, 600]) {
      ctx.beginPath();
      ctx.moveTo(278, y);
      ctx.quadraticCurveTo(366, y - 16, 436, y + 30);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.beginPath();
  ctx.moveTo(655, 262);
  ctx.lineTo(655, 490);
  ctx.lineTo(697, 453);
  ctx.lineTo(739, 473);
  ctx.lineTo(739, 262);
  ctx.closePath();
  ctx.fillStyle = "#d89256";
  ctx.fill();
}
function icon() {
  const pieces = [];
  for (const [name, size] of Object.entries({
    icp4: 16,
    icp5: 32,
    icp6: 64,
    ic07: 128,
    ic08: 256,
    ic09: 512,
    ic10: 1024,
  })) {
    const canvas = createCanvas(size, size);
    drawBook(canvas.getContext("2d"), size);
    pieces.push(block(name, canvas.toBuffer("image/png")));
  }
  writeFileSync(
    join(stage, "Register.icns"),
    block("icns", Buffer.concat(pieces)),
  );
}
try {
  icon();
  // Explicit allowlist. No user library, scans, Git files or legacy records.
  for (const path of ["dist", "dist-electron", "node_modules/zod"])
    cpSync(path, join(app, path), { recursive: true });
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({
      name: meta.name,
      productName: meta.productName,
      version: meta.version,
      main: meta.main,
    }),
  );
  const apps = await packager({
    dir: app,
    out: resolve("release"),
    name: "Register",
    platform: "darwin",
    arch: process.arch,
    appCategoryType: "public.app-category.productivity",
    appBundleId: "org.genealogical.register",
    electronVersion: meta.devDependencies.electron,
    prune: false,
    asar: true,
    overwrite: true,
    icon: join(stage, "Register.icns"),
  });
  for (const dir of apps) {
    const bundle = join(dir, "Register.app");
    execFileSync("codesign", ["--force", "--deep", "--sign", "-", bundle]);
    execFileSync("codesign", ["--verify", "--deep", "--strict", bundle]);
  }
  console.log(apps.map((folder) => join(folder, "Register.app")).join("\n"));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
