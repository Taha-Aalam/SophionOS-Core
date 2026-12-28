import test from "node:test";
import assert from "node:assert/strict";
import { SignJWT, generateKeyPair, exportJWK } from "jose";
import {
  handle,
  mintForClerkToken,
  nodeAdaptor,
  readConfig,
  stripPublicPrefix,
  verifyServiceRoleToken,
} from "./server.mjs";

const ISSUER = "https://clerk.test";
const JWT_SECRET = "test-secret-not-a-real-one";
const SECRET_KEY = new TextEncoder().encode(JWT_SECRET);

/** A service_role token signed with the gateway's own secret, as §2 mints it. */
const signServiceRole = (claims = {}) =>
  new SignJWT({ role: "service_role", iss: "supabase", ...claims })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime("157788000s")
    .sign(SECRET_KEY);

/** Decoded claims of whatever token the gateway actually forwarded. */
function forwardedClaims(seen) {
  const token = seen[0].init.headers.get("apikey");
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
}

/** Runs handle() with fetch stubbed; returns {status, seen}. */
async function throughGateway(req, context, { status = 200, body = "[]" } = {}) {
  const { seen, stub } = captureFetch(status, body);
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    const res = await handle(req, context);
    return { status: res.status, seen };
  } finally {
    globalThis.fetch = original;
  }
}

async function clerkKeys() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "clerk-test-key", alg: "RS256" };
  const jwks = async (header) => {
    if (header.kid && header.kid !== jwk.kid) throw new Error("unknown kid");
    return jwk;
  };
  // sign() lets each test override `iss`; the default matches the gateway config.
  const sign = (claims = {}) =>
    new SignJWT({ iss: ISSUER, ...claims })
      .setProtectedHeader({ alg: "RS256", kid: jwk.kid })
      .sign(privateKey);
  return { jwks, sign };
}

function ctx(env = {}) {
  return { config: readConfig({ ...env, ...baseEnv(env) }), jwks: env.jwks };
}

function baseEnv(env = {}) {
  return {
    CLERK_JWKS_URL: "https://clerk.test/.well-known/jwks.json",
    CLERK_ISSUER: ISSUER,
    PGRST_JWT_SECRET: JWT_SECRET,
    PGRST_ORIGIN: "http://postgrest.internal:3000/",
    ...env,
  };
}

/** Captures the forwarded request instead of performing it. */
function captureFetch(status = 200, body = "[]") {
  const seen = [];
  const stub = async (input, init) => {
    seen.push({ url: String(input), init });
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  };
  return { seen, stub };
}

const request = (path, { bearer, method = "GET", body } = {}) => {
  const headers = {};
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request(`https://gateway.test${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
  });
};

test("valid Clerk token is verified and re-minted as an HS256 authenticated token", async () => {
  const { jwks, sign } = await clerkKeys();
  const clerkToken = await sign({ sub: "user_2abc", iat: Math.floor(Date.now() / 1000) });

  const { seen, stub } = captureFetch();
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    const res = await handle(request("/rest/v1/contacts", { bearer: clerkToken }), ctx({ jwks }));
    assert.equal(res.status, 200);
  } finally {
    globalThis.fetch = original;
  }

  assert.equal(seen.length, 1);
  const forwarded = seen[0];
  // Prefix stripped (PostgREST mounts at "/"), query preserved, org not forwarded.
  assert.equal(forwarded.url, "http://postgrest.internal:3000/contacts");
  const auth = forwarded.init.headers.get("authorization");
  const apikey = forwarded.init.headers.get("apikey");
  assert.equal(auth, `Bearer ${apikey}`, "Authorization carries the minted token; apikey is the bare token");
  assert.ok(auth.startsWith("Bearer "));
  // The Clerk token never leaves this process.
  assert.ok(!auth.includes(clerkToken));

  const [head, claims] = auth.slice(7).split(".");
  const payload = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.equal(JSON.parse(Buffer.from(head, "base64url").toString()).alg, "HS256");
  assert.equal(payload.sub, "user_2abc");
  assert.equal(payload.role, "authenticated");
  assert.ok(payload.exp > payload.iat && payload.exp - payload.iat === 60, "minted token is short-lived");
});

test("expired token gets 401 and is never forwarded", async () => {
  const { jwks, sign } = await clerkKeys();
  const now = Math.floor(Date.now() / 1000);
  // jose only rejects expiry when an `exp` claim is actually present.
  const stale = await sign({ sub: "user_2abc", iat: now - 600, exp: now - 300 });

  const { seen, stub } = captureFetch();
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    const res = await handle(request("/rest/v1/contacts", { bearer: stale }), ctx({ jwks }));
    assert.equal(res.status, 401);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(seen.length, 0, "fail closed: nothing reached PostgREST");
});

test("token signed by the wrong key gets 401 and is never forwarded", async () => {
  const { jwks } = await clerkKeys();
  const attacker = await generateKeyPair("RS256");
  const forged = await new SignJWT({ sub: "user_2abc" })
    .setProtectedHeader({ alg: "RS256", kid: "clerk-test-key" })
    .sign(attacker.privateKey);

  const { seen, stub } = captureFetch();
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    const res = await handle(request("/rest/v1/contacts", { bearer: forged }), ctx({ jwks }));
    assert.equal(res.status, 401);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(seen.length, 0);
});

test("garbage bearer gets 401 and is never forwarded", async () => {
  const { jwks } = await clerkKeys();
  const { seen, stub } = captureFetch();
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    const res = await handle(request("/rest/v1/contacts", { bearer: "not-a-jwt" }), ctx({ jwks }));
    assert.equal(res.status, 401);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(seen.length, 0);
});

test("no bearer mints an anon token with no sub", async () => {
  const { seen, stub } = captureFetch();
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    const res = await handle(request("/rest/v1/contacts"), ctx());
    assert.equal(res.status, 200);
  } finally {
    globalThis.fetch = original;
  }

  const sent = seen[0].init.headers;
  const payload = JSON.parse(Buffer.from(sent.get("apikey").split(".")[1], "base64url").toString());
  assert.equal(payload.role, "anon");
  assert.equal(payload.sub, undefined);
});

test("clock-skewed-into-the-future token still verifies (5s tolerance)", async () => {
  const { jwks, sign } = await clerkKeys();
  const now = Math.floor(Date.now() / 1000);
  // jose tolerance-checks `nbf`, not `iat` (a future iat is ignored entirely).
  const early = await sign({ sub: "user_2abc", nbf: now + 4 });
  const tooEarly = await sign({ sub: "user_2abc", nbf: now + 30 });

  assert.ok(await mintForClerkToken(early, ctx({ jwks })), "4s of skew passes");
  assert.equal(await mintForClerkToken(tooEarly, ctx({ jwks })), null, "30s of skew fails");
});

test("wrong issuer is rejected", async () => {
  const { jwks, sign } = await clerkKeys();
  const token = await sign({ sub: "user_2abc", iss: "https://evil.test" });
  assert.equal(await mintForClerkToken(token, ctx({ jwks })), null, "wrong issuer is rejected");
});

// B2 — `aud` is enforced only when an operator pins CLERK_AUDIENCE. Clerk
// session tokens carry no `aud` by default, so making it mandatory would 401
// every authenticated request on a stock Clerk app. Pinning it turns the check
// on; leaving it empty leaves `aud` unverified, which is the documented trade.
test("audience is enforced when CLERK_AUDIENCE is pinned, and ignored when it is not", async () => {
  const { jwks, sign } = await clerkKeys();
  const now = Math.floor(Date.now() / 1000);
  const right = await sign({ sub: "user_2abc", aud: "sophionos-api", iat: now });
  const wrong = await sign({ sub: "user_2abc", aud: "some-other-api", iat: now });
  const none = await sign({ sub: "user_2abc", iat: now });

  const pinned = ctx({ jwks, CLERK_AUDIENCE: "sophionos-api" });
  assert.ok(await mintForClerkToken(right, pinned), "matching aud is accepted");
  assert.equal(await mintForClerkToken(wrong, pinned), null, "mismatched aud is rejected");
  assert.equal(await mintForClerkToken(none, pinned), null, "absent aud is rejected when pinned");

  const unpinned = ctx({ jwks });
  assert.equal(unpinned.config.clerkAudience, null, "unset CLERK_AUDIENCE means no audience check");
  assert.ok(await mintForClerkToken(none, unpinned), "a stock Clerk token with no aud still works");
  assert.ok(await mintForClerkToken(wrong, unpinned), "and aud is not checked at all");
});

test("path outside the mounted prefix is 404 and never forwarded", async () => {
  const { seen, stub } = captureFetch();
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    for (const path of ["/storage/v1/object/x", "/auth/v1/token", "/", "/rest/v1contacts"]) {
      const res = await handle(request(path), ctx());
      assert.equal(res.status, 404, `${path} must not reach PostgREST`);
    }
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(seen.length, 0);
});

test("stripPublicPrefix", () => {
  assert.equal(stripPublicPrefix("/rest/v1/contacts", "/rest/v1"), "/contacts");
  assert.equal(stripPublicPrefix("/rest/v1", "/rest/v1"), "/");
  assert.equal(stripPublicPrefix("/rest/v1/rpc/fn", "/rest/v1"), "/rpc/fn");
  assert.equal(stripPublicPrefix("/contacts", "/rest/v1"), null);
  assert.equal(stripPublicPrefix("/rest/v1contacts", "/rest/v1"), null);
  assert.equal(stripPublicPrefix("/any/path", "/"), "/any/path");
  assert.equal(stripPublicPrefix("/any/path", ""), "/any/path");
});

test("caller-supplied apikey is overwritten by the minted token; body is forwarded verbatim", async () => {
  const { seen, stub } = captureFetch();
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    const req = request("/rest/v1/contacts", { method: "POST", body: '{"a":1}' });
    req.headers.set("apikey", "caller-supplied-key");
    await handle(req, ctx());
  } finally {
    globalThis.fetch = original;
  }
  const h = seen[0].init.headers;
  assert.notEqual(h.get("apikey"), "caller-supplied-key");
  assert.match(h.get("apikey"), /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\./);
  assert.equal(h.get("authorization"), `Bearer ${h.get("apikey")}`);
  assert.equal(seen[0].url, "http://postgrest.internal:3000/contacts");
  assert.equal(Buffer.from(seen[0].init.body).toString(), '{"a":1}', "request body is forwarded verbatim");
});

test("readConfig fails fast on missing required vars", () => {
  assert.throws(() => readConfig({}), /CLERK_JWKS_URL/);
  assert.throws(() => readConfig({ ...baseEnv(), PORT: "0" }), /PORT/);
  assert.throws(() => readConfig({ ...baseEnv(), PGRST_JWT_SECRET: "" }), /PGRST_JWT_SECRET/);
  assert.equal(readConfig(baseEnv()).postgrestOrigin, "http://postgrest.internal:3000");
});

test("mintForClerkToken returns null when the token carries no sub", async () => {
  const { jwks, sign } = await clerkKeys();
  const noSub = await sign({ role: "authenticated" });
  assert.equal(await mintForClerkToken(noSub, ctx({ jwks })), null);
});

// ---------------------------------------------------------------------------
// service_role through the gateway.
//
// supabase-js appends "/rest/v1" to SUPABASE_URL_INTERNAL, so createAdminClient()
// asks for "/rest/v1/contacts" while PostgREST mounts at "/" — measured live:
// direct `/contacts` → 200, `/rest/v1/contacts` → 404. The gateway is mounted at
// PUBLIC_PREFIX for the browser already, so pointing the admin client here makes
// both prefixes meet at one place.
// ---------------------------------------------------------------------------

test("service_role is accepted and forwarded verbatim, with the prefix stripped", async () => {
  const token = await signServiceRole();
  const { status, seen } = await throughGateway(
    request("/rest/v1/contacts?select=id", { bearer: token }),
    ctx(),
  );

  assert.equal(status, 200);
  assert.equal(seen.length, 1);
  // Same strip as every other path: PostgREST gets the path it actually serves.
  assert.equal(seen[0].url, "http://postgrest.internal:3000/contacts?select=id");

  const h = seen[0].init.headers;
  assert.equal(h.get("apikey"), token, "the verified token is forwarded, not re-signed");
  assert.equal(h.get("authorization"), `Bearer ${token}`);
  // The property that matters: PostgREST still sees role service_role, so RLS is
  // bypassed — this is the whole reason the app's admin client works at all.
  assert.equal(forwardedClaims(seen).role, "service_role");
});

test("service_role write (POST) is forwarded, so the admin client can mutate", async () => {
  const token = await signServiceRole();
  const { seen } = await throughGateway(
    request("/rest/v1/contacts", { bearer: token, method: "POST", body: '{"name":"x"}' }),
    ctx(),
    { status: 201, body: '[{"id":"11111111-1111-1111-1111-111111111111"}]' },
  );

  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].url, "http://postgrest.internal:3000/contacts");
  assert.equal(Buffer.from(seen[0].init.body).toString(), '{"name":"x"}', "body forwarded verbatim");
  assert.equal(forwardedClaims(seen).role, "service_role");
});

test("a tampered service_role token gets 401 and is never forwarded", async () => {
  const token = await signServiceRole();
  const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
  const { status, seen } = await throughGateway(
    request("/rest/v1/contacts", { bearer: tampered }),
    ctx(),
  );

  assert.equal(status, 401);
  assert.equal(seen.length, 0, "fail closed: nothing reached PostgREST");
});

test("an expired service_role token gets 401 and is never forwarded", async () => {
  const now = Math.floor(Date.now() / 1000);
  const stale = await new SignJWT({ role: "service_role", iss: "supabase" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt(now - 600)
    .setExpirationTime(now - 300)
    .sign(SECRET_KEY);

  const { status, seen } = await throughGateway(
    request("/rest/v1/contacts", { bearer: stale }),
    ctx(),
  );

  assert.equal(status, 401);
  assert.equal(seen.length, 0);
});

test("a service_role claim signed with a DIFFERENT secret gets 401", async () => {
  const foreign = await new SignJWT({ role: "service_role", iss: "supabase" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime("157788000s")
    .sign(new TextEncoder().encode("a-completely-different-secret"));

  const { status, seen } = await throughGateway(
    request("/rest/v1/contacts", { bearer: foreign }),
    ctx(),
  );

  assert.equal(status, 401);
  assert.equal(seen.length, 0);
});

test("an unsigned alg:none token claiming service_role gets 401", async () => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const none = `${b64({ alg: "none", typ: "JWT" })}.${b64({
    role: "service_role",
    iss: "supabase",
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.`;

  const { status, seen } = await throughGateway(
    request("/rest/v1/contacts", { bearer: none }),
    ctx(),
  );

  assert.equal(status, 401, "algorithms:['HS256'] must reject alg:none outright");
  assert.equal(seen.length, 0);
});

// The algorithm-confusion case the pin exists for: a REAL Clerk RS256 token
// carries role/signature that mean nothing here, and must never be treated as a
// service_role credential just because it verified against the other key.
test("a real Clerk RS256 token is NOT accepted as service_role", async () => {
  const { jwks, sign } = await clerkKeys();
  const clerkToken = await sign({ sub: "user_2abc", role: "service_role", iat: Math.floor(Date.now() / 1000) });

  // Straight through the service_role check: refused, because an RS256 signature
  // is not an HS256 signature.
  assert.equal(await verifyServiceRoleToken(clerkToken, ctx({ jwks })), null);

  // And end to end: it takes the Clerk branch, so what reaches PostgREST is a
  // freshly minted authenticated token — never the Clerk token itself.
  const { status, seen } = await throughGateway(
    request("/rest/v1/contacts", { bearer: clerkToken }),
    ctx({ jwks }),
  );

  assert.equal(status, 200);
  assert.equal(seen.length, 1);
  const claims = forwardedClaims(seen);
  assert.equal(claims.role, "authenticated", "downgraded to a normal Clerk session");
  assert.equal(claims.sub, "user_2abc");
  assert.notEqual(seen[0].init.headers.get("apikey"), clerkToken, "the Clerk token never leaves the process");
});

test("an HS256 token with a non-service_role claim falls through and is refused", async () => {
  // Signed with our secret, but not service_role: it must not be honoured, and
  // it is not a Clerk token either, so the net answer is 401.
  const noRole = await new SignJWT({ iss: "supabase" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime("157788000s")
    .sign(SECRET_KEY);

  for (const token of [await signServiceRole({ role: "anon" }), await signServiceRole({ role: "authenticated" }), noRole]) {
    assert.equal(await verifyServiceRoleToken(token, ctx()), null, "not service_role");

    const { status, seen } = await throughGateway(
      request("/rest/v1/contacts", { bearer: token }),
      ctx(),
    );
    assert.equal(status, 401);
    assert.equal(seen.length, 0);
  }
});

test("readConfig still requires PGRST_JWT_SECRET now that it verifies admin traffic", () => {
  assert.throws(() => readConfig({ ...baseEnv(), PGRST_JWT_SECRET: "" }), /PGRST_JWT_SECRET/);
});

/**
 * Regression: null-body statuses.
 *
 * PostgREST answers 204 to `Prefer: return=minimal` writes and to `returns
 * void` RPCs. Rebuilding that as `new Response(Buffer, { status: 204 })`
 * throws (`Invalid response status code 204`), nodeAdaptor catches it and
 * writes 502 — so a server-side success reached the client as a gateway
 * failure, and a retry could duplicate the write.
 */
test("a 204 from PostgREST reaches the client as 204, not a 502", async () => {
  const original = globalThis.fetch;
  // A 204 Response cannot carry a body, so this stub is the one shape the
  // shared captureFetch helper cannot express.
  globalThis.fetch = async () => new Response(null, { status: 204 });
  try {
    const res = await handle(
      request("/rest/v1/rpc/complete_recurring_task", { method: "POST", body: "{}" }),
      ctx(),
    );
    assert.equal(res.status, 204);
    assert.equal(await res.text(), "", "204 carries no body");
  } finally {
    globalThis.fetch = original;
  }
});

test("a 304 from PostgREST is passed through the same way", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 304 });
  try {
    const res = await handle(request("/rest/v1/areas"), ctx());
    assert.equal(res.status, 304);
  } finally {
    globalThis.fetch = original;
  }
});

test("a 204's Content-Length does not survive the rewrite", async () => {
  const original = globalThis.fetch;
  // An upstream that (wrongly or not) describes a body it did not send: the
  // gateway must not hand that header to a client whose body is empty, or the
  // client waits for bytes that never arrive.
  globalThis.fetch = async () =>
    new Response(null, { status: 204, headers: { "content-length": "7" } });
  try {
    const res = await handle(request("/rest/v1/areas"), ctx());
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("content-length"), null);
  } finally {
    globalThis.fetch = original;
  }
});

test("a 200 JSON body is forwarded byte-for-byte", async () => {
  const payload = JSON.stringify([{ id: "a1", name: "Health" }]);
  const original = globalThis.fetch;
  const upstream = new Response(payload, {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
  globalThis.fetch = async () => upstream;
  try {
    const res = await handle(request("/rest/v1/areas"), ctx());
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(res.body, upstream.body, "header rewrite preserves the original stream");
    assert.equal(await res.text(), payload);
  } finally {
    globalThis.fetch = original;
  }
});

test("the adapter reports a truncated upstream response before sending success headers", async (t) => {
  const server = nodeAdaptor(async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("partial"));
      controller.error(new Error("upstream disconnected"));
    },
  }), { status: 200, headers: { "x-upstream": "ok" } }));
  const errors = t.mock.method(console, "error", () => {});
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const result = await fetch("http://127.0.0.1:" + server.address().port);
    assert.equal(result.status, 502);
    assert.equal(result.headers.get("x-upstream"), null);
    assert.equal(await result.text(), "");
    assert.equal(errors.mock.callCount(), 1);
  } finally {
    server.close();
  }
});
