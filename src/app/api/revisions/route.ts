import { connection } from "next/server";
import { isLayoutIndex } from "@/lib/board-layout";
import { appendSharedPresetRevision, readSharedPresetRevisions } from "@/lib/pedal-database";
import { cleanPresetName } from "@/lib/ml10x-memory";
import { connectionsFromUnknown } from "@/lib/preset-revision";

function presetIndex(value: unknown): value is number {
  return typeof value === "number" && isLayoutIndex(value);
}

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const bank = Number(url.searchParams.get("bank"));
  const preset = Number(url.searchParams.get("preset"));
  if (!presetIndex(bank) || !presetIndex(preset)) {
    return Response.json({ error: "Expected a bank and preset." }, { status: 400 });
  }
  return Response.json({ revisions: readSharedPresetRevisions(bank, preset) });
}

export async function POST(request: Request) {
  await connection();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a replaced wiring." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Expected a replaced wiring." }, { status: 400 });
  }
  const record = body as { bank?: unknown; preset?: unknown; name?: unknown; connections?: unknown };
  const connections = connectionsFromUnknown(record.connections);
  if (!presetIndex(record.bank) || !presetIndex(record.preset) || !connections) {
    return Response.json({ error: "Expected a bank, preset, and wiring." }, { status: 400 });
  }
  if (record.name !== undefined && typeof record.name !== "string") {
    return Response.json({ error: "Expected a preset name." }, { status: 400 });
  }
  const revisions = appendSharedPresetRevision(
    record.bank,
    record.preset,
    connections,
    cleanPresetName(record.name ?? ""),
  );
  return Response.json({ revisions });
}
