/** What the Electron preload (electron/preload.cjs) exposes. Absent in a browser. */
export type DesktopAppInfo = {
  version: string;
  dataDirectory: string;
  serverLog: string;
};

declare global {
  interface Window {
    /** Set by the desk while it can talk to the pedal. The desktop app calls it before the window closes. */
    ml10xDeskLeave?: () => boolean;
    ml10xDesk?: {
      chooseBackupPath: (filename: string) => Promise<string | null>;
      writeBackup: (filePath: string, contents: string) => Promise<boolean>;
      copyText: (text: string) => Promise<boolean>;
      appInfo: () => Promise<DesktopAppInfo>;
      openDataFolder: () => Promise<boolean>;
    };
  }
}
