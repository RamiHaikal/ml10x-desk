import { connection } from "next/server";
import { libraryFromUnknown } from "@/lib/pedal-library";
import { readSharedPedalLibrary, writeSharedPedalLibrary } from "@/lib/pedal-database";

export async function GET() {
  await connection();
  return Response.json(readSharedPedalLibrary());
}

export async function PUT(request: Request) {
  await connection();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a pedal library." }, { status: 400 });
  }
  if (!libraryFromUnknown(body)) return Response.json({ error: "Expected a pedal library." }, { status: 400 });
  return Response.json(writeSharedPedalLibrary(body));
}
