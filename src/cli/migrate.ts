import { createDatabase } from "../db.js";
import { runMigrations } from "../migrate.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const db = createDatabase(databaseUrl, 1);
try {
  const applied = await runMigrations(db);
  console.log(applied.length ? `applied: ${applied.join(", ")}` : "schema is up to date");
} finally {
  await db.end();
}
