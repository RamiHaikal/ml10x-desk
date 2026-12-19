// Renders assets/icon/icon.svg (and icon-small.svg for 16–32 px) into build/icon.png (512), build/icon-mac.png
// (1024, turned into the macOS .icns by electron-builder) and build/icon.ico
// (16–256, PNG entries) for electron-builder. Run: npm run icon
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(projectRoot, "assets", "icon", "icon.svg"));
// 16–32 px use a simpler drawing: the full one blurs at that size.
const small = fs.readFileSync(path.join(projectRoot, "assets", "icon", "icon-small.svg"));
const outDir = path.join(projectRoot, "build");
fs.mkdirSync(outDir, { recursive: true });

const render = (size) => sharp(size <= 32 ? small : source, { density: Math.max(72, (72 * size) / 1024 * 4) }).resize(size, size).png().toBuffer();

await fs.promises.writeFile(path.join(outDir, "icon.png"), await render(512));
await fs.promises.writeFile(path.join(outDir, "icon-mac.png"), await render(1024));

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = await Promise.all(sizes.map(render));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2); // icon
header.writeUInt16LE(sizes.length, 4);
const entries = [];
let offset = 6 + 16 * sizes.length;
sizes.forEach((size, i) => {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0);
  entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(images[i].length, 8);
  entry.writeUInt32LE(offset, 12);
  offset += images[i].length;
  entries.push(entry);
});
await fs.promises.writeFile(path.join(outDir, "icon.ico"), Buffer.concat([header, ...entries, ...images]));
console.log(`Wrote build/icon.png, build/icon-mac.png and build/icon.ico (${sizes.join(", ")} px).`);
