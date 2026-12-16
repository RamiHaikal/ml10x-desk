import { connection } from "next/server";
import { layoutRecord, storedDeskFromUnknown } from "@/lib/desk-backup";
import { readSharedDeskArchive, replaceSharedDeskArchive } from "@/lib/pedal-database";

function archiveJson(archive: ReturnType<typeof readSharedDeskArchive>) {
  return {
    library: archive.library,
    layouts: archive.layouts.map(layoutRecord),
    revisions: archive.revisions,
  };
}

export async function GET() {
  await connection();
  return Response.json(archiveJson(readSharedDeskArchive()));
}

export async function PUT(request: Request) {
  await connection();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a desk backup." }, { status: 400 });
  }
  const desk = storedDeskFromUnknown(body);
  if (!desk) return Response.json({ error: "Expected a desk backup." }, { status: 400 });
  return Response.json(archiveJson(replaceSharedDeskArchive(desk)));
}
