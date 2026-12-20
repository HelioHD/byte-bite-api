import { readFile } from "node:fs/promises";
import { z } from "zod";
import { withTransaction, type Database } from "../db.js";
import { countReviews, insertReview } from "./repository.js";
import { reviewCreateSchema, reviewIdSchema } from "./schema.js";

const seedFileSchema = z.array(z.intersection(reviewCreateSchema, z.object({ id: reviewIdSchema })));

export async function seedReviews(db: Database, seedPath: string): Promise<number> {
  const records = seedFileSchema.parse(JSON.parse(await readFile(seedPath, "utf8")));

  return withTransaction(db, async (client) => {
    await client.query("lock table restaurants in exclusive mode");
    if ((await countReviews(client)) > 0) {
      throw new Error("restaurants table is not empty; refusing to seed twice");
    }
    for (const [position, { id, ...input }] of records.entries()) {
      await insertReview(client, id, input, position);
    }
    return records.length;
  });
}
