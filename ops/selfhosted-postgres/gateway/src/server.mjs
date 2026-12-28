/**
 * PostgREST JWT gateway.
 *
 * Sits in front of PostgREST and is the ONLY way anything reaches it. The
 * browser speaks Clerk (RS256, verified against Clerk's JWKS); PostgREST
 * speaks HS256 signed with PGRST_JWT_SECRET and reads the role from the
 * claims. This process bridges the two:
 *
 *   no bearer                    -> mint { role: "anon" }
 *   service_role JWT (HS256)     -> forward as-is (see verifyServiceRoleToken)
 *   valid Clerk JWT              -> mint { sub, role: "authenticated" }, 60s TTL
 *   ANY other token              -> 401, never forwarded
 *
 * The minted token is what sets request.jwt.claims, which is what auth.jwt()
 * / auth.uid() / auth.role() read inside Postgres. Fail closed: a token we
 * cannot verify must never reach the database.
 *
 * See ops/selfhosted-postgres/README.md for the env vars and the key ceremony.
 */
import http from "node:http";
import { SignJWT, createRemoteJWKSet, jwtVerify } from "jose";

/** This repo has known ~1s clock skew on Clerk tokens; do not tighten this. */
const CLOCK_TOLERANCE_SECONDS = 5;
/** Short-lived on purpose: a leaked minted token is worthless in 60s. */
const MINTED_TTL_SECONDS = 60;

/** Headers that must not be copied in either direction. */
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

function required(name, env) {
  const value = env[name];
  if (!value) {
    throw new Error(`[gateway] missing required env var: ${name}`);
  }
  return value;
}

export function readConfig(env = process.env) {
  const port = Number(env.PORT || 3001);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`[gateway] PORT must be a positive integer, got: ${env.PORT}`);
  }
  return {
    clerkJwksUrl: required("CLERK_JWKS_URL", env),
    clerkIssuer: required("CLERK_ISSUER", env),
    // Optional: Clerk session tokens carry no `aud` by default, so audience is
    // only enforced when an operator explicitly pins one.
    clerkAudience: env.CLERK_AUDIENCE || null,
    jwtSecret: new TextEncoder().encode(required("PGRST_JWT_SECRET", env)),
    postgrestOrigin: required("PGRST_ORIGIN", env).replace(/\/+$/, ""),
    // Traefik exposes only this prefix; PostgREST itself mounts at "/".
    publicPrefix: env.PUBLIC_PREFIX ?? "/rest/v1",
    port,
  };
}

/**
 * Verify a Clerk token and mint the PostgREST token. Returns null for every
 * failure mode — expired, wrong issuer, wrong audience, bad signature, no sub,
 * JWKS unreachable — so the caller can answer 401 without distinguishing why.
 */
export async function mintForClerkToken(token, ctx) {
  let payload;
  try {
    ({ payload } = await jwtVerify(token, ctx.jwks, {
      issuer: ctx.config.clerkIssuer,
      ...(ctx.config.clerkAudience ? { audience: ctx.config.clerkAudience } : {}),
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    }));
  } catch {
    return null; // expired, wrong issuer/audience, bad signature, JWKS unreachable
  }
  if (typeof payload.sub !== "string" || payload.sub.length === 0) {
    return null;
  }
  return mint({ sub: payload.sub, role: "authenticated" }, ctx);
}

/**
 * Verify a service_role token signed with OUR OWN HS256 secret and return it for
 * forwarding verbatim, or null for any failure mode.
 *
 * Why this path exists at all: supabase-js appends "/rest/v1" to whatever base
 * URL it is handed, so `createAdminClient()` — which reads SUPABASE_URL_INTERNAL —
 * asks PostgREST for "/rest/v1/…", and PostgREST mounts at "/" and answers 404.
 * Pointing SUPABASE_URL_INTERNAL at the gateway makes the two prefixes meet here
 * instead: the gateway is already mounted at PUBLIC_PREFIX for the browser, and
 * it already strips that prefix before forwarding. Verified live — direct
 * PostgREST `/contacts` → 200, `/rest/v1/contacts` → 404.
 *
 * `algorithms: ["HS256"]` IS LOAD-BEARING. This process holds two unrelated
 * verification keys: the HS256 secret below, and Clerk's remote JWKS (RS256) on
 * the other branch. Without the pin, a token declaring `alg: RS256` would be
 * routed to a completely different key and the "never forward what we cannot
 * verify" guarantee would rest on jose's key-type inference rather than on this
 * check. It also rejects `alg: none` and an HS256 token signed with a different
 * secret, both of which otherwise reach the role check.
 *
 * Only `role: "service_role"` is honoured. A token signed with this same secret
 * carrying anon/authenticated returns null and falls through to the Clerk branch,
 * which will refuse it — a stolen short-lived minted token gains nothing here.
 */
export async function verifyServiceRoleToken(token, ctx) {
  let payload;
  try {
    ({ payload } = await jwtVerify(token, ctx.config.jwtSecret, {
      algorithms: ["HS256"],
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    }));
  } catch {
    return null; // wrong key, bad signature, expired, alg not HS256, malformed
  }
  if (payload.role !== "service_role") return null;
  return token; // already what PostgREST wants; re-signing would only churn it
}

async function mint(claims, ctx) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime(`${MINTED_TTL_SECONDS}s`) // relative; a bare number is epoch seconds
    .sign(ctx.config.jwtSecret);
}

/**
 * Traefik routes PathPrefix("/rest/v1") here; PostgREST mounts at "/". Strip the
 * public prefix off before forwarding, and refuse anything outside it — a request
 * that reached us without the prefix was misrouted and must not become a
 * PostgREST query. Returns null when the path is outside the mounted prefix.
 */
export function stripPublicPrefix(pathname, prefix) {
  if (!prefix || prefix === "/") return pathname || "/";
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
  const rest = pathname.slice(prefix.length);
  return rest.startsWith("/") ? rest : `/${rest}`;
}

/**
 * Statuses for which the fetch spec forbids a body. `new Response(body, {
 * status: 204 })` throws `TypeError: Response constructor: Invalid response
 * status code 204`, and the throw is caught by nodeAdaptor's handler, which
 * answers 502 — so a server-side success was reported to the client as a
 * gateway failure. Every void RPC (`returns void`, `return=minimal` writes,
 * `Prefer: return=minimal` PATCH/DELETE) goes through here.
 */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

/** Core handler. Path-agnostic: forwards everything under the mounted prefix. */
export async function handle(request, ctx) {
  const incoming = new URL(request.url);
  const header = request.headers.get("authorization") ?? request.headers.get("Authorization");
  const match = header ? /^Bearer\s+(.+)$/i.exec(header.trim()) : null;
  const bearer = match ? match[1].trim() : null;

  const upstreamPath = stripPublicPrefix(incoming.pathname, ctx.config.publicPrefix);
  if (upstreamPath === null) {
    return new Response("Not Found", { status: 404, headers: { "content-type": "text/plain" } });
  }

  let forwarded;
  if (!bearer) {
    forwarded = await mint({ role: "anon" }, ctx);
  } else {
    // service_role is checked FIRST and on its own key: it is the one token
    // already signed for PostgREST, so it needs no translation. Everything
    // else falls through to the unchanged Clerk flow below.
    forwarded = await verifyServiceRoleToken(bearer, ctx);
    if (!forwarded) {
      try {
        forwarded = await mintForClerkToken(bearer, ctx);
      } catch {
        forwarded = null;
      }
    }
    if (!forwarded) {
      return new Response("Unauthorized", {
        status: 401,
        headers: { "content-type": "text/plain" },
      });
    }
  }

  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (HOP_BY_HOP.has(name) || name === "authorization" || name === "apikey") continue;
    headers.set(name, value);
  }
  headers.set("authorization", `Bearer ${forwarded}`);
  headers.set("apikey", forwarded);

  const target = new URL(ctx.config.postgrestOrigin + upstreamPath + incoming.search);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const upstream = await fetch(target, {
    method: request.method,
    headers,
    ...(hasBody ? { body: Buffer.from(await request.arrayBuffer()) } : {}),
  });

  const responseHeaders = new Headers();
  for (const [name, value] of upstream.headers) {
    if (HOP_BY_HOP.has(name)) continue;
    responseHeaders.set(name, value);
  }
  // Null-body statuses must be rebuilt with a null body: passing a Buffer to
  // the Response constructor for 204/205/304 throws, and the throw surfaced as
  // a 502 for what was a successful upstream call (PostgREST answers 204 to
  // `Prefer: return=minimal` writes and to `returns void` RPCs). Retrying a
  // 502 that was really a 204 risks the duplicate the client was trying to
  // avoid, so this is a correctness fix, not cosmetics.
  const nullBody = NULL_BODY_STATUSES.has(upstream.status);
  // Pass the stream through the header rewrite. The HTTP adapter consumes it once.
  const body = nullBody ? null : upstream.body;
  if (nullBody) {
    // A Content-Length describing a body this response cannot carry would
    // leave the client waiting for bytes that never arrive. 204/205/304 have no
    // body by definition, so the header goes with it.
    responseHeaders.delete("content-length");
  }
  return new Response(body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

/** node:http adaptor around the fetch-based handler. */
export function nodeAdaptor(handler) {
  return http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("error", () => {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    });
    req.on("end", async () => {
      const origin = req.headers.host ? `http://${req.headers.host}` : "http://127.0.0.1";
      const request = new Request(new URL(req.url ?? "/", origin), {
        method: req.method,
        headers: req.headers,
        ...(["GET", "HEAD"].includes(req.method ?? "") ? {} : { body: Buffer.concat(chunks) }),
      });
      try {
        const response = await handler(request);
        // Finish reading before committing headers so a truncated upstream
        // response still produces a 502, never a partial success.
        const body = Buffer.from(await response.arrayBuffer());
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(body);
      } catch (err) {
        console.error("[gateway] upstream error", err);
        if (!res.headersSent) res.writeHead(502);
        res.end();
      }
    });
  });
}

export function start(config = readConfig()) {
  const ctx = { config, jwks: createRemoteJWKSet(new URL(config.clerkJwksUrl)) };
  const server = nodeAdaptor((request) => handle(request, ctx));
  server.listen(config.port, () => {
    console.log(
      `[gateway] listening on :${config.port} -> ${config.postgrestOrigin} ` +
        `(issuer ${config.clerkIssuer}, skew ${CLOCK_TOLERANCE_SECONDS}s)`,
    );
  });
  return server;
}

// Started only when run directly, so tests can import the pieces.
if (import.meta.url === `file://${process.argv[1]}`) {
  start();
}
