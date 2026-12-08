/**
 * What an uploaded file really is, read from its bytes: PNG, JPEG, GIF or
 * WebP, and its pixel size. Anything else (SVG, HTML, a renamed file) is
 * null. The browser's Content-Type is never trusted: these bytes are served
 * back to other people with the type found here.
 */
export type ImageInfo = { mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; width: number; height: number };

export function imageInfo(b: Buffer): ImageInfo | null {
  if (b.length < 24) return null;
  // PNG: signature, then the IHDR chunk's width and height.
  if (b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a && b.toString("latin1", 12, 16) === "IHDR") {
    return sized("image/png", b.readUInt32BE(16), b.readUInt32BE(20));
  }
  // GIF: "GIF87a" / "GIF89a", then the logical screen size.
  const gif = b.toString("latin1", 0, 6);
  if (gif === "GIF87a" || gif === "GIF89a") return sized("image/gif", b.readUInt16LE(6), b.readUInt16LE(8));
  // WebP: a RIFF container, then one of three first chunks.
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" && b.length >= 30) {
    const chunk = b.toString("latin1", 12, 16);
    if (chunk === "VP8 ") return sized("image/webp", b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
    if (chunk === "VP8L" && b[20] === 0x2f) {
      const bits = b.readUInt32LE(21);
      return sized("image/webp", (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
    }
    if (chunk === "VP8X") return sized("image/webp", b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1);
    return null;
  }
  // JPEG: SOI, then segments until a start-of-frame holds the size.
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      if (marker === 0xff) {
        i++; // fill byte
        continue;
      }
      // SOF0..SOF15, except DHT (C4), JPG (C8) and DAC (CC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return sized("image/jpeg", b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        i += 2; // markers without a length
        continue;
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  }
  return null;
}

function sized(mime: ImageInfo["mime"], width: number, height: number): ImageInfo | null {
  return width > 0 && height > 0 ? { mime, width, height } : null;
}
