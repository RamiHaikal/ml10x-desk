// Renders the generic pedal photos from assets/generics/*.svg to public/generics/*.jpg.
// The .jpg paths stay the same, because saved libraries refer to them.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const root = path.join(import.meta.dirname, "..");
const source = path.join(root, "assets", "generics");
const target = path.join(root, "public", "generics");
fs.mkdirSync(target, { recursive: true });
for (const file of fs.readdirSync(source).filter((name) => name.endsWith(".svg"))) {
  const out = path.join(target, file.replace(/\.svg$/, ".jpg"));
  await sharp(fs.readFileSync(path.join(source, file)), { density: 144 })
    .resize(1024, 1024)
    .jpeg({ quality: 86, mozjpeg: true })
    .toFile(out);
  console.log(`Wrote ${path.relative(root, out)}`);
}
