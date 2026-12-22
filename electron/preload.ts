import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("electronAPI", {
  isElectron: true,
  getAppInfo: () => ipcRenderer.invoke("app:get-info"),
  getPrinters: () => ipcRenderer.invoke("printer:list"),
  printDocument: (job: unknown) => ipcRenderer.invoke("printer:print", job),
  printPoster: () => ipcRenderer.invoke("poster:print"),
  showNotification: (title: string, body: string) =>
    ipcRenderer.invoke("app:notify", { title, body }),
  getConfigStatus: () => ipcRenderer.invoke("config:get-status"),
  testMongoConnection: (input: unknown) =>
    ipcRenderer.invoke("config:test-mongo", input),
  saveDesktopConfig: (input: unknown) => ipcRenderer.invoke("config:save", input),
  browseSofficeExecutable: () => ipcRenderer.invoke("dialog:browse-soffice"),
  getDiagnostics: () => ipcRenderer.invoke("diagnostics:get"),
  openLogsFolder: () => ipcRenderer.invoke("diagnostics:open-logs"),
  restartLocalServer: () => ipcRenderer.invoke("app:restart-server"),
});
