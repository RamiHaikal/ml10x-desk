const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ml10xDesk", {
  chooseBackupPath: (filename) => ipcRenderer.invoke("choose-backup-path", filename),
  writeBackup: (filePath, contents) => ipcRenderer.invoke("write-backup", filePath, contents),
  copyText: (text) => ipcRenderer.invoke("copy-text", text),
  appInfo: () => ipcRenderer.invoke("app-info"),
  openDataFolder: () => ipcRenderer.invoke("open-data-folder"),
});
