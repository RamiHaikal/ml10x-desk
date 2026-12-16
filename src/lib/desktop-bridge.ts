/** What the Electron preload (electron/preload.cjs) exposes. Absent in a browser. */
export type DesktopAppInfo = {
  version: string;
  dataDirectory: string;
  serverLog: string;
};

declare global {
  interface Window {
    ml10xDesk?: {
      chooseBackupPath: (filename: string) => Promise<string | null>;
      writeBackup: (filePath: string, contents: string) => Promise<boolean>;
      copyText: (text: string) => Promise<boolean>;
      appInfo: () => Promise<DesktopAppInfo>;
      openDataFolder: () => Promise<boolean>;
    };
  }
}
