import { connection } from "next/server";
import { layoutRequest } from "@/lib/api-input";
import { readSharedConnectionLayouts, writeSharedConnectionLayout } from "@/lib/pedal-database";

export async function GET() {
  await connection();
  return Response.json(
    readSharedConnectionLayouts().map((row) => ({
      bank: row.bank,
      preset: row.preset,
      ...row.layout,
    })),
  );
}

export async function PUT(request: Request) {
  await connection();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Expected a board layout." }, { status: 400 });
  }
  const parsed = layoutRequest(body);
  if (!parsed) return Response.json({ error: "Expected a board layout." }, { status: 400 });
  writeSharedConnectionLayout(parsed.bank, parsed.preset, parsed.layout);
  return Response.json({ bank: parsed.bank, preset: parsed.preset, ...parsed.layout });
}
