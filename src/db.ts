import pg from "pg";

export type Database = pg.Pool;

export function createDatabase(connectionString: string, max = 10): Database {
  return new pg.Pool({ connectionString, max });
}

export async function withTransaction<T>(db: Database, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
