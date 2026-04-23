import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("electronAPI", {
  getAvailableERPs: () => ipcRenderer.invoke("getAvailableERPs"),
  getAvailableScenarios: () => ipcRenderer.invoke("getAvailableScenarios"),
  getAvailableCountries: () => ipcRenderer.invoke("getAvailableCountries"),
  executeModification: (
    erpId: string,
    scenarioId: string,
    countryCode: string,
    accountingEntity: string,
    baseBodPath: string,
  ) => ipcRenderer.invoke("executeModification", erpId, scenarioId, countryCode, accountingEntity, baseBodPath),
  browseBaseBod: () => ipcRenderer.invoke("browseBaseBod"),
  downloadOutputFile: (sourcePath: string) =>
    ipcRenderer.invoke("downloadOutputFile", sourcePath),
});
