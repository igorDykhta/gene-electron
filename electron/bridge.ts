import { createServer, type Server, type Socket } from "node:net";
import { chmodSync, existsSync, lstatSync, unlinkSync } from "node:fs";
import { nativeImage } from "electron";
import { invokeAgent } from "../src-electron/agent.js";
import { imageFile } from "../src-electron/files.js";
import { socketPath } from "../src-electron/paths.js";
import { Store } from "../src-electron/store.js";

export class AgentBridge {
  server?: Server;
  sockets = new Set<Socket>();
  get enabled() {
    return this.server?.listening === true;
  }
  async start(db: Store, notify: () => void) {
    if (this.enabled) return;
    if (process.platform !== "win32" && existsSync(socketPath)) {
      if (!lstatSync(socketPath).isSocket())
        throw Error("Agent path is occupied");
      unlinkSync(socketPath);
    }
    this.server = createServer((s) => {
      this.sockets.add(s);
      s.on("close", () => this.sockets.delete(s));
      s.setEncoding("utf8");
      s.setTimeout(15000, () => s.destroy());
      s.on("error", () => s.destroy());
      let payload = "",
        used = false;
      s.on("data", (chunk) => {
        if (used || !this.enabled) return;
        payload += chunk;
        if (payload.length > 2_000_000) {
          s.destroy();
          return;
        }
        if (!payload.includes("\n")) return;
        used = true;
        try {
          const { name, args } = JSON.parse(payload);
          const data = invokeAgent(db, name, args, (p, crop) => {
            let img = nativeImage.createFromPath(imageFile(db.folder, p));
            if (img.isEmpty())
              throw Error("Open this PDF in Books to render its pages first");
            const { width: w, height: h } = img.getSize();
            if (crop)
              img = img.crop({
                x: Math.floor(crop.x * w),
                y: Math.floor(crop.y * h),
                width: Math.max(1, Math.floor(crop.w * w)),
                height: Math.max(1, Math.floor(crop.h * h)),
              });
            const size = img.getSize();
            if (Math.max(size.width, size.height) > 2400)
              img = img.resize(
                size.width > size.height ? { width: 2400 } : { height: 2400 },
              );
            return img.toJPEG(92).toString("base64");
          });
          db.log("tool", null, { name, time: Date.now() }, "Agent");
          if (["submit_draft", "propose_link", "flag_issue"].includes(name))
            notify();
          s.end(JSON.stringify({ data }));
        } catch (e) {
          s.end(JSON.stringify({ error: String(e) }));
        }
      });
    });
    const server = this.server;
    await new Promise<void>((resolve, reject) => {
      server.on("error", reject);
      server.listen(socketPath, () => {
        if (process.platform !== "win32") chmodSync(socketPath, 0o600);
        resolve();
      });
    });
  }
  stop() {
    this.server?.close();
    this.server = undefined;
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
  }
}
