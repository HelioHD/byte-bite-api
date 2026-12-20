import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ImageType } from "./imageType.js";

export type StoredPhoto = { key: string; url: string };

export interface PhotoStorage {
  save(data: Buffer, type: ImageType): Promise<StoredPhoto>;
}

export const photoKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

export class LocalPhotoStorage implements PhotoStorage {
  private readonly directory: string;

  constructor(directory: string, private readonly publicBaseUrl: string) {
    this.directory = path.resolve(directory);
  }

  async save(data: Buffer, type: ImageType): Promise<StoredPhoto> {
    const key = `${randomUUID()}.${type.extension}`;
    await mkdir(this.directory, { recursive: true });
    await writeFile(path.join(this.directory, key), data, { flag: "wx" });
    return { key, url: `${this.publicBaseUrl.replace(/\/+$/, "")}/${key}` };
  }

  async read(key: string): Promise<Buffer | undefined> {
    if (!photoKeyPattern.test(key)) return undefined;
    try {
      return await readFile(path.join(this.directory, key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }
}
