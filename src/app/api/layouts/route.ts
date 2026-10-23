import { connection } from "next/server";
import { boardLayoutFromUnknown, isLayoutIndex } from "@/lib/board-layout";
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
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Expected a board layout." }, { status: 400 });
  }
  const record = body as { bank?: unknown; preset?: unknown };
  if (typeof record.bank !== "number" || typeof record.preset !== "number") {
    return Response.json({ error: "Expected a bank and preset." }, { status: 400 });
  }
  if (!isLayoutIndex(record.bank) || !isLayoutIndex(record.preset)) {
    return Response.json({ error: "Expected a bank and preset." }, { status: 400 });
  }
  const layout = boardLayoutFromUnknown(body);
  if (!layout) return Response.json({ error: "Expected a board layout." }, { status: 400 });
  writeSharedConnectionLayout(record.bank, record.preset, layout);
  return Response.json({ bank: record.bank, preset: record.preset, ...layout });
}
