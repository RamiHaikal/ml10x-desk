import { TriangleAlert } from "lucide-react";

export type StatusNote = {
  tone: "info" | "error";
  text: string;
  /** Stays until the next save or another preset, so an edit does not wipe a failed save. */
  keep?: boolean;
};

export function StatusLine({ note }: { note: StatusNote | null }) {
  const failed = note?.tone === "error";
  return (
    <p
      aria-live={failed ? "assertive" : "polite"}
      data-status={note?.tone}
      className={`${note ? "flex items-start gap-1.5 text-sm" : "sr-only"} ${failed ? "text-destructive" : "text-muted-foreground"}`}
    >
      {failed ? <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : null}
      {note?.text ?? ""}
    </p>
  );
}
