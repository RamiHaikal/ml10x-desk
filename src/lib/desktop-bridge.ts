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
    /** What closing the window now would lose or interrupt. The desktop app asks first. */
    ml10xDeskCloseState?: () => { restoring: boolean; unsaved: string[] };
    /** Save everything in that list. Not ok means the window should stay open. */
    ml10xDeskSaveAll?: () => Promise<{ ok: boolean; text: string }>;
    ml10xDesk?: {
      chooseBackupPath: (filename: string) => Promise<string | null>;
      writeBackup: (filePath: string, contents: string) => Promise<boolean>;
      copyText: (text: string) => Promise<boolean>;
      appInfo: () => Promise<DesktopAppInfo>;
      openDataFolder: () => Promise<boolean>;
    };
  }
}
