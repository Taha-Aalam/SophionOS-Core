import pg from "pg";
if (process.env.AUDIT_DISPOSABLE !== "yes" || !process.env.AUDIT_PASSWORD)
  throw Error("Use a disposable fixture only");
export const db = new pg.Client({
  host: "127.0.0.1",
  port: 55846,
  database: "postgres",
  user: "postgres",
  password: process.env.AUDIT_PASSWORD,
});
await db.connect();
export const q = async (sql) => (await db.query(sql)).rows;
