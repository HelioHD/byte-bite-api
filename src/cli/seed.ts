import { createDatabase } from "../db.js";
import { runMigrations } from "../migrate.js";
import { seedReviews } from "../reviews/seed.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const seedPath = process.argv[2] ?? process.env.SEED_PATH ?? "../byte-bite/src/data/reviews.json";

const db = createDatabase(databaseUrl, 1);
try {
  await runMigrations(db);
  const count = await seedReviews(db, seedPath);
  console.log(`seeded ${count} reviews from ${seedPath}`);
} catch (error) {
  console.error(`seed failed: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
