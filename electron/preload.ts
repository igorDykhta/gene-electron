import { contextBridge, ipcRenderer } from "electron";
import type { Call } from "../src/types/model.js";
const call: Call = (op, payload) => ipcRenderer.invoke("register", op, payload);
contextBridge.exposeInMainWorld("register", {
  call,
  onRefresh(fn: () => void) {
    const handler = () => fn();
    ipcRenderer.on("refresh", handler);
    return () => ipcRenderer.removeListener("refresh", handler);
  },
});
