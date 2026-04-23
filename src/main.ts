import { app, BrowserWindow, ipcMain, dialog } from "electron";
import * as path from "path";
import { ModificationController } from "./modification-controller";

const controller = new ModificationController();

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  return win;
}

function registerIpcHandlers(): void {
  ipcMain.handle("getAvailableERPs", () => {
    return controller.getAvailableERPs();
  });

  ipcMain.handle("getAvailableScenarios", () => {
    return controller.getAvailableScenarios();
  });

  ipcMain.handle("getAvailableCountries", () => {
    return controller.getAvailableCountries();
  });

  ipcMain.handle(
    "executeModification",
    (_event, erpId: string, scenarioId: string, countryCode: string, accountingEntity: string, baseBodPath: string) => {
      return controller.executeModification(erpId, scenarioId, countryCode, accountingEntity, baseBodPath);
    },
  );

  ipcMain.handle(
    "browseBaseBod",
    () => {
      const win = BrowserWindow.getFocusedWindow();
      if (!win) return { cancelled: true };
      return dialog.showOpenDialog(win, {
        title: "Select Base BOD File",
        filters: [{ name: "XML Files", extensions: ["xml"] }],
        properties: ["openFile"],
      }).then(({ canceled, filePaths }) => {
        if (canceled || filePaths.length === 0) return { cancelled: true };
        return { cancelled: false, filePath: filePaths[0] };
      });
    },
  );

  ipcMain.handle(
    "downloadOutputFile",
    (_event, sourcePath: string) => {
      const win = BrowserWindow.getFocusedWindow();
      if (!win) {
        return { success: false, error: "No active window" };
      }
      return controller.downloadOutputFile(sourcePath, win);
    },
  );
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
