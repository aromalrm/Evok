// Turns a picked photo into a small square for the profile circle (D60). Drawing it on a canvas
// also drops the photo's metadata (EXIF: camera, location) before it leaves the device.

const SIZE = 256;

export async function squarePhoto(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("not_image");
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    if (!side) throw new Error("not_image");
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("not_image");
    ctx.imageSmoothingQuality = "high";
    // Centre crop to a square, then scale to SIZE.
    ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
    // Browsers that can't encode WebP (Safari) quietly return a PNG, which can be 5-10x larger
    // and pass the 200 KB limit for a detailed photo: use JPEG there instead.
    const webp = await toBlob(canvas, "image/webp", 0.85);
    if (webp?.type === "image/webp") return webp;
    const jpeg = await toBlob(canvas, "image/jpeg", 0.85);
    if (!jpeg) throw new Error("not_image");
    return jpeg;
  } finally {
    bitmap.close();
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}
