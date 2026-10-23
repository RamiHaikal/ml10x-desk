import { connection } from "next/server";
import { revisionQuery, revisionRequest } from "@/lib/api-input";
import { appendSharedPresetRevision, readSharedPresetRevisions } from "@/lib/pedal-database";

export async function GET(request: Request) {
  await connection();
  const query = revisionQuery(new URL(request.url).searchParams);
  if (!query) return Response.json({ error: "Expected a bank and preset." }, { status: 400 });
  return Response.json({ revisions: readSharedPresetRevisions(query.bank, query.preset) });
}

export async function POST(request: Request) {
  await connection();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a replaced wiring." }, { status: 400 });
  }
  const parsed = revisionRequest(body);
  if (!parsed) return Response.json({ error: "Expected a bank, preset, and wiring." }, { status: 400 });
  const revisions = appendSharedPresetRevision(parsed.bank, parsed.preset, parsed.connections, parsed.name);
  return Response.json({ revisions });
}
