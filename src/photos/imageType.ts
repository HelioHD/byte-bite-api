export type ImageType = { extension: "jpg" | "png" | "webp"; contentType: string };

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(data: Uint8Array, bytes: number[], offset = 0): boolean {
  return data.length >= offset + bytes.length && bytes.every((byte, index) => data[offset + index] === byte);
}

function ascii(text: string): number[] {
  return [...text].map((char) => char.charCodeAt(0));
}

export function detectImageType(data: Uint8Array): ImageType | undefined {
  if (startsWith(data, [0xff, 0xd8, 0xff])) return { extension: "jpg", contentType: "image/jpeg" };
  if (startsWith(data, pngSignature)) return { extension: "png", contentType: "image/png" };
  if (startsWith(data, ascii("RIFF")) && startsWith(data, ascii("WEBP"), 8)) {
    return { extension: "webp", contentType: "image/webp" };
  }
  return undefined;
}

export const contentTypeByExtension: Record<ImageType["extension"], string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
