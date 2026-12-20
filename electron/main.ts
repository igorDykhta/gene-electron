import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  nativeImage,
} from "electron";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdirSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { Store } from "../src-electron/store.js";
import { root, active, sourcePath } from "../src-electron/paths.js";
import { migrate } from "../src-electron/migrate.js";
import { type Scan, type Requests, key, search } from "../src/types/model.js";
import { find, impact, candidates, geography } from "../src-electron/search.js";
import {
  imageFile,
  mediaFile,
  importFiles,
  renderPdfPage,
  backup,
  restore,
  exportLibrary,
} from "../src-electron/files.js";
import { AgentBridge } from "./bridge.js";

const smoke = !app.isPackaged && process.env.GENE_SMOKE === "1";
const checkLibrary = process.argv.includes("--check-library");
if (smoke) {
  if (
    !process.env.GENE_LIBRARY ||
    !process.env.GENE_LIBRARY.includes("gene-smoke-")
  )
    throw Error("An isolated smoke profile is required");
  app.setPath("userData", join(root, "profile"));
}
const ui =
  !app.isPackaged && process.env.GENE_DEV === "1"
    ? "http://127.0.0.1:5175/"
    : pathToFileURL(resolve(__dirname, "../../dist/index.html")).href;
const agent = new AgentBridge();
let db: Store;
let windowRef: BrowserWindow;
protocol.registerSchemesAsPrivileged([
  {
    scheme: "register-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);
async function directory(title: string) {
  const out = await dialog.showOpenDialog(windowRef, {
    title,
    properties: ["openDirectory", "createDirectory"],
  });
  return out.canceled ? "" : out.filePaths[0];
}
async function call<K extends keyof Requests>(op: K, args: Requests[K]) {
  switch (op) {
    case "geography":
      return geography(db, z.string().max(500).parse(args));
    case "stats":
      return db.stats(agent.enabled);
    case "find":
      return find(db, search.parse(args));
    case "entry":
      return db.entry(key.parse(args));
    case "write":
      return db.write(args as Requests["write"]);
    case "terms":
      return db.list("terms");
    case "setTerm":
      return db.setTerm(args as Requests["setTerm"]);
    case "impact":
      return impact(db, key.parse(args));
    case "setBook":
      return db.setBook(args as Requests["setBook"]);
    case "setPage":
      return db.setPage(args as Requests["setPage"]);
    case "addPages": {
      const { book, folder } = z
        .object({ book: key, folder: z.boolean() })
        .parse(args);
      const result = await dialog.showOpenDialog(windowRef, {
        title: "Import original scans",
        properties: folder
          ? ["openDirectory"]
          : ["openFile", "multiSelections"],
        filters: [
          { name: "Scans and PDF", extensions: ["jpg", "jpeg", "png", "pdf"] },
        ],
      });
      if (result.canceled) return [];
      const files = folder
        ? readdirSync(result.filePaths[0], { withFileTypes: true })
            .filter((f) => f.isFile() && /\.(pdf|jpe?g|png)$/i.test(f.name))
            .map((f) => join(result.filePaths[0], f.name))
        : result.filePaths;
      if (!files.length)
        throw Error("No JPEG, PNG or PDF files in this folder");
      return importFiles(
        db,
        book,
        files,
        (b) => !nativeImage.createFromBuffer(b).isEmpty(),
      );
    }
    case "pdf": {
      const p = db.data<Scan>("pages", key.parse(args));
      if (!p?.pdfPage) throw Error("Choose a PDF");
      return readFileSync(mediaFile(db.folder, p.asset));
    }
    case "renderPage": {
      const { id, page, data } = args as Requests["renderPage"];
      if (
        !(data instanceof Uint8Array) ||
        data.length > 100_000_000 ||
        nativeImage.createFromBuffer(Buffer.from(data)).isEmpty()
      )
        throw Error("Invalid rendered page");
      return renderPdfPage(db, key.parse(id), page, data);
    }
    case "candidates":
    case "graph": {
      const { id, person } = z.object({ id: key, person: key }).parse(args);
      return op === "graph" ? db.graph(id, person) : candidates(db, id, person);
    }
    case "setLink":
      return db.setLink(args as Requests["setLink"]);
    case "draft":
      return db.data("drafts", key.parse(args)) ?? null;
    case "saveDraft":
      return db.saveDraft(args as Requests["saveDraft"]);
    case "dropDraft":
      db.run("DELETE FROM drafts WHERE id=?", key.parse(args));
      return true;
    case "agent": {
      if (z.boolean().parse(args)) {
        const choice = await dialog.showMessageBox(windowRef, {
          type: "question",
          title: "Local agent",
          message: "Allow local MCP clients for this session?",
          detail:
            "Clients can search all active entries, look up names, read assigned scans and submit drafts and leads. A connected client may send this material to a cloud model. Only enable this for trusted clients.",
          buttons: ["Cancel", "Enable agent"],
          cancelId: 0,
          defaultId: 0,
        });
        if (choice.response === 1)
          await agent.start(db, () => windowRef.webContents.send("refresh"));
      } else agent.stop();
      return agent.enabled;
    }
    case "backup": {
      const dest = await directory("Choose where to create a verified backup");
      return dest ? backup(db, dest) : "";
    }
    case "restore": {
      const from = await directory("Select a Register backup folder");
      if (!from) return "";
      const result = await dialog.showMessageBox(windowRef, {
        message: "Open a restored copy of this library?",
        detail:
          "The current library will stay on disk. Agent access will turn off.",
        buttons: ["Cancel", "Restore"],
        defaultId: 0,
        cancelId: 0,
      });
      if (!result.response) return "";
      const dest = restore(from, root);
      const next = new Store(dest);
      agent.stop();
      db.close();
      db = next;
      windowRef.reload();
      return dest;
    }
    case "exportData": {
      const { kind, query } = z
        .object({ kind: z.enum(["CSV", "JSON", "GEDCOM"]), query: search })
        .parse(args);
      const dest = await directory("Choose an export destination");
      return dest ? exportLibrary(db, dest, kind, query) : "";
    }
    default:
      throw Error("Unknown operation");
  }
}
function show() {
  const w = new BrowserWindow({
    width: 1470,
    height: 940,
    minWidth: 1060,
    minHeight: 720,
    title: "Register",
    show: !smoke && !checkLibrary,
    backgroundColor: "#f6f6f2",
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      preload: join(__dirname, "preload.js"),
    },
  });
  windowRef = w;
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (event) => event.preventDefault());
  w.webContents.session.setPermissionRequestHandler((_, __, cb) => cb(false));
  w.on("closed", () => agent.stop());
  return w.loadURL(ui);
}
async function start() {
  if (checkLibrary && !existsSync(join(active(), "register.sqlite")))
    throw Error("No library at " + active());
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!existsSync(active())) {
    const response = await dialog.showMessageBox({
      message: "Start your register",
      buttons: [
        "Import SQLite database",
        "Create empty library",
        "Restore backup",
        "Quit",
      ],
      cancelId: 3,
      defaultId: 0,
    });
    if (response.response === 0) {
      const f = await dialog.showOpenDialog({
        properties: ["openFile"],
        defaultPath: sourcePath,
      });
      if (f.canceled) {
        app.quit();
        return;
      }
      migrate(f.filePaths[0]);
    } else if (response.response === 1) {
      mkdirSync(join(active(), "media"), { recursive: true });
      new Store(active(), "create").close();
    } else if (response.response === 2) {
      const picked = await dialog.showOpenDialog({
        title: "Select a Register backup folder",
        properties: ["openDirectory"],
      });
      if (picked.canceled) {
        app.quit();
        return;
      }
      restore(picked.filePaths[0], root);
    } else {
      app.quit();
      return;
    }
  }
  db = new Store(active(), checkLibrary ? "read" : "open");
  protocol.handle("register-media", (request) => {
    const url = new URL(request.url);
    if (url.hostname !== "page") return new Response(null, { status: 404 });
    const p = db.data<Scan>("pages", url.pathname.slice(1));
    if (!p) return new Response(null, { status: 404 });
    const file = imageFile(db.folder, p);
    if (!existsSync(file)) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(readFileSync(file)), {
      headers: {
        "Content-Type":
          !p.pdfPage && /\.jpe?g$/i.test(p.file) ? "image/jpeg" : "image/png",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
  ipcMain.handle("register", (event, op, args) => {
    if (
      event.sender !== windowRef.webContents ||
      event.senderFrame !== windowRef.webContents.mainFrame ||
      event.senderFrame?.url !== ui
    )
      throw Error("Request outside Register");
    if (checkLibrary && !["stats", "terms", "find", "entry"].includes(op))
      throw Error("Read-only library check");
    return call(op, args);
  });
  app.on("activate", () => {
    if (!BrowserWindow.getAllWindows().length) void show();
  });
  await show();
  if (checkLibrary) {
    const status = await windowRef.webContents.executeJavaScript(`
      (async () => {
        const {folder,counts} = await window.register.call("stats", null);
        const {total} = await window.register.call("find", {});
        for (let attempt=0;attempt<100;attempt++){
          if(document.querySelector(".shell") && (!total || document.querySelector(".detail h1"))) return {folder,counts,total};
          await new Promise(r=>setTimeout(r,100));
        }
        throw Error("Register did not render");
      })()
    `);
    if (
      status.folder !== db.folder ||
      status.total !==
        db.one<{ n: number }>(
          "SELECT count(*) n FROM entries WHERE state!='Archived'",
        )?.n
    )
      throw Error("Register count mismatch");
    console.log("Library opened", JSON.stringify(status));
    app.quit();
    return;
  }
  if (smoke) await require("../../tests/smoke.cjs")(windowRef, db);
}
if (!app.requestSingleInstanceLock()) {
  if (checkLibrary) {
    console.error("Quit Register before checking the library");
    app.exit(1);
  } else app.quit();
} else {
  app.on("second-instance", () => {
    if (windowRef && !windowRef.isDestroyed()) windowRef.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    agent.stop();
    db?.close();
  });
  app
    .whenReady()
    .then(start)
    .catch((error) => {
      console.error(error);
      if (!smoke && !checkLibrary)
        dialog.showErrorBox("Register could not open", String(error));
      app.exit(1);
    });
}
