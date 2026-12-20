import { resolve, join, basename } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";

// An in-repo release shares the dev library. A moved app opens its own private library.
function defaultRoot() {
  const resources = (process as NodeJS.Process & { resourcesPath?: string })
    .resourcesPath;
  if (resources && __dirname.includes("app.asar")) {
    const portable = resolve(resources, "../../../../../data");
    if (
      basename(resolve(resources, "../../../..")) === "release" &&
      existsSync(resolve(portable, "../package.json"))
    )
      return portable;
    return join(
      homedir(),
      "Library",
      "Application Support",
      "gene-electron",
      "data",
    );
  }
  return join(__dirname, "../../data");
}
export const root = resolve(process.env.GENE_LIBRARY || defaultRoot());
export const sourcePath = resolve(__dirname, "../../../main.db");
export function active(base = root) {
  const pointer = join(base, "current");
  const id = existsSync(pointer)
    ? readFileSync(pointer, "utf8").trim()
    : "library";
  if (!/^(library|restore-[0-9a-f-]+)$/.test(id))
    throw Error("Invalid library pointer");
  return join(base, id);
}
export function digest(data: Uint8Array | string) {
  return createHash("sha256").update(data).digest("hex");
}
export const socketPath =
  process.platform === "win32"
    ? "\\\\.\\pipe\\gene-" + digest(root).slice(0, 20)
    : join(root, "agent.sock");
