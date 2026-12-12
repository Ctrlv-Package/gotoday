import {Pool} from "pg";

// ---- Connection settings (env-configurable, so the Hetzner cutover can pick its own) ----
// DATABASE_SSL_MODE (or PGSSLMODE):
//   verify-full (default) — verify the server certificate against a public CA. This is
//     the right mode for Neon (public CA) and the default everywhere.
//   verify-ca — same verification as verify-full here (pg/Node check the hostname too).
//   require — encrypt the connection but don't verify the certificate. Use this for a
//     self-hosted Postgres with a self-signed certificate (the Hetzner box generates one).
//   disable — no TLS at all. Only for a local socket / same-host connection that never
//     leaves the machine (e.g. the app and Postgres on the same Hetzner box).
// Never paste a certificate or a connection string here: the value comes from the
// environment, and on Hetzner it is entered straight into the server console.
export type SslMode="verify-full"|"verify-ca"|"require"|"disable";
export function dbPoolOptions(env:NodeJS.ProcessEnv=process.env){
 const raw=String(env.DATABASE_SSL_MODE||env.PGSSLMODE||"verify-full").toLowerCase();
 const mode:(SslMode|"")=["verify-full","verify-ca","require","disable"].includes(raw as SslMode)?raw as SslMode:"verify-full";
 const ssl=mode==="disable"?false:mode==="require"?{rejectUnauthorized:false}:{rejectUnauthorized:true};
 // Pool size: one pool per serverless instance, so keep it modest. Neon and a small
 // self-hosted Postgres both cope with 10 per instance; raise PG_POOL_MAX only if
 // the database shows idle connections piling up, never to dodge a slow query.
 const max=Math.max(1,Math.min(50,Number(env.PG_POOL_MAX)||10));
 // Any single statement that runs longer than this is cancelled by Postgres: a slow
 // query fails one request instead of holding a connection (and the page) forever.
 // Admin jobs that legitimately run long statements can raise PG_STATEMENT_TIMEOUT_MS.
 const statement_timeout=Math.max(1000,Number(env.PG_STATEMENT_TIMEOUT_MS)||30000);
 return{connectionString:env.DATABASE_URL,ssl,max,statement_timeout,connectionTimeoutMillis:5000};
}
const g=globalThis as typeof globalThis&{gotodayPool?:Pool};
export const db=g.gotodayPool??new Pool(dbPoolOptions());
if(process.env.NODE_ENV!=="production")g.gotodayPool=db;
