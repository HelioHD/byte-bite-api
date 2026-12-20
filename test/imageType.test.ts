import { describe, expect, it } from "vitest";
import { detectImageType } from "../src/photos/imageType.js";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);

describe("detectImageType", () => {
  it.each([
    ["jpeg", jpeg, "jpg"],
    ["png", png, "png"],
    ["webp", webp, "webp"],
  ])("detects %s by magic bytes", (_name, data, extension) => {
    expect(detectImageType(data)?.extension).toBe(extension);
  });

  it.each([
    ["empty buffer", Buffer.alloc(0)],
    ["truncated png signature", png.subarray(0, 4)],
    ["gif", Buffer.from("GIF89a")],
    ["svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ["html", Buffer.from("<!doctype html><script>alert(1)</script>")],
    ["riff that is not webp", Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE")])],
    ["pdf", Buffer.from("%PDF-1.7")],
  ])("rejects %s", (_name, data) => {
    expect(detectImageType(data)).toBeUndefined();
  });
});
