// One shared set of database connections for the whole server.
import pg from "pg";

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// Neon closes idle connections. Without this handler that would crash the server.
pool.on("error", (error) => console.error("Database connection error:", error.message));
