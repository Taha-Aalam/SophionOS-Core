# SophionOS PostgREST gateway image.
#
# Standalone package: `jose` is the only dependency and there is deliberately no
# pnpm workspace involvement (ops/ is outside packages/* in pnpm-workspace.yaml).
# The committed gateway/package-lock.json is ignored by the root .gitignore's
# blanket package-lock.json rule, so the build installs from package.json alone.

FROM node:22-bookworm-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3001 \
    HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 gateway \
  && useradd --system --uid 1001 --gid gateway gateway

# --omit=dev keeps the tree minimal; jose has no native binaries.
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY src ./src
RUN chown -R gateway:gateway /app

USER gateway
EXPOSE 3001

# The gateway re-mints a token for EVERY request, including the anon path, so a
# 200 here proves the whole chain is up: process alive, config complete, JWKS
# reachable (or cached), PGRST_ORIGIN forwardable. PostgREST itself is covered
# transitively — see the postgrest service in compose.yaml, whose image carries
# no shell or curl to run a check inside.
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/rest/v1/').then(()=>process.exit(0)).catch(()=>process.exit(1))"

CMD ["node", "src/server.mjs"]
