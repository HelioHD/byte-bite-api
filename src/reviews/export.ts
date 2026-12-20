import { randomBytes } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Database } from "../db.js";
import { listReviews } from "./repository.js";
import type { Review } from "./schema.js";

export function serializeReviews(reviews: Review[]): string {
  return `${JSON.stringify(reviews, null, 2)}\n`;
}

export async function exportReviews(db: Database, exportPath: string): Promise<{ count: number; bytes: number }> {
  const reviews = await listReviews(db);
  const content = serializeReviews(reviews);
  const target = path.resolve(exportPath);
  const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(temporary, content, "utf8");
  await rename(temporary, target);
  return { count: reviews.length, bytes: Buffer.byteLength(content) };
}
