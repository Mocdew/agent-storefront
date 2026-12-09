import "server-only";
import pg from "pg";
import { createDatabaseConnector } from "@aws-amplifygen3/db-js";

// One connection pool per server instance, through @aws-amplifygen3/db-js:
// deployed, it reaches the branch's Postgres relay with short-lived AWS Sign-In
// tokens (a new one per connection when the old one nears expiry); under
// `aws amplifygen3 local run`, the local stack.
//
// It logs in as amplify_admin, which owns the tables and bypasses row level
// security. Keep it in server code, and choose there what each caller may see.

let pool: Promise<pg.Pool> | undefined;

export function database(): Promise<pg.Pool> {
  pool ??= createDatabaseConnector()
    .pgConfig()
    .then((config) => {
      const created = new pg.Pool({ ...config, max: 3 });
      // An idle connection the relay drops must not crash the process.
      created.on("error", (error) => console.error("postgres pool error", error));
      return created;
    })
    .catch((error) => {
      pool = undefined; // let the next request try again
      throw error;
    });
  return pool;
}
