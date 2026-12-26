import sharp from "sharp";

// The display service has little memory: one picture at a time, nothing kept by the image library.
sharp.concurrency(1);
sharp.cache(false);
const MAX_PROGRESSIVE = 16_000_000; // progressive files are decoded whole, whatever the target size

/** A picture fitted to the screen as JPEG; throws for one that would not fit into memory. */
export async function shrink(input) {
  const { width = 0, height = 0, isProgressive } = await sharp(input, { failOn: "none" }).metadata();
  if (isProgressive && width * height > MAX_PROGRESSIVE) throw new Error("picture too large");
  return sharp(input, { failOn: "none" }).rotate().resize(1920, 1080, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
}
