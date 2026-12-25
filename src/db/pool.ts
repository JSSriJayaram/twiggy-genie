// One shared set of database connections for the whole server.
import pg from "pg";

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// Neon closes idle connections. Without this handler that would crash the server.
pool.on("error", (error) => console.error("Database connection error:", error.message));

/** Runs the work on one connection: everything is saved together, or nothing is. */
export async function transaction<T>(work: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("begin");
    const result = await work(db);
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    db.release();
  }
}
