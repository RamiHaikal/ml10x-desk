"use client";

import { useEffect, useState } from "react";
import { StatusLine } from "@/components/status-line";
import { Button, LinkButton } from "@/components/ui/button";
import { SectionHeading } from "@/components/ui/section-heading";
import type { DesktopAppInfo } from "@/lib/desktop-bridge";

const ISSUES_URL = "https://github.com/RamiHaikal/ml10x-editor/issues";

/** App settings › About: version, what this desk is, where it keeps its files. */
export function AboutDesk() {
  const [desktop, setDesktop] = useState<DesktopAppInfo | null>(null);
  const [isDesktop, setIsDesktop] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);

  useEffect(() => {
    const bridge = window.ml10xDesk;
    if (!bridge?.appInfo) return;
    let live = true;
    setIsDesktop(true);
    void bridge
      .appInfo()
      .then((info) => {
        if (live) setDesktop(info);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const version = desktop?.version ?? process.env.ML10X_DESK_VERSION ?? "unknown";

  return (
    <div className="flex max-w-3xl flex-col gap-4 text-sm" data-about-desk="">
      <p>
        <span className="font-medium">ML10X Desk</span> <span data-app-version="">{version}</span>
      </p>
      <p className="text-muted-foreground">
        An unofficial editor for the Morningstar ML10X. It is not made, endorsed, or supported by Morningstar
        Engineering. Save and Restore write to the pedal, so keep a backup of the pedal before you change it. Tested
        on ML10X firmware 1.2.0.251124441. Free software under the MIT licence.
      </p>
      <div className="flex flex-col gap-1">
        <SectionHeading title="Where your files are" />
        {isDesktop ? (
          desktop ? (
            <>
              <p className="text-muted-foreground">
                Pedal photos, board layouts, and earlier saves: <code className="break-all">{desktop.dataDirectory}</code>
              </p>
              <p className="text-muted-foreground">
                Server log, useful in a problem report: <code className="break-all">{desktop.serverLog}</code>
              </p>
            </>
          ) : null
        ) : (
          <p className="text-muted-foreground">
            In this browser session the desk keeps its database in <code>data/ml10x-desk.sqlite</code> in the project
            folder.
          </p>
        )}
        <p className="text-muted-foreground">Uninstalling the app leaves these files in place.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {isDesktop ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setOpenFailed(false);
              void window.ml10xDesk
                ?.openDataFolder()
                .then((opened) => setOpenFailed(!opened))
                .catch(() => setOpenFailed(true));
            }}
          >
            Open data folder
          </Button>
        ) : null}
        <LinkButton variant="outline" href={ISSUES_URL} target="_blank" rel="noreferrer">
          Report a problem
        </LinkButton>
        {isDesktop ? (
          <LinkButton variant="ghost" href="/third-party-notices.txt" target="_blank" rel="noreferrer">
            Third-party notices
          </LinkButton>
        ) : null}
      </div>
      <StatusLine note={openFailed ? { tone: "error", text: "The folder could not be opened." } : null} />
    </div>
  );
}
