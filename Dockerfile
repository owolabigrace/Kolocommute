# The API imports the mobile app's src/lib (one definition of signature verification) and the settlement
# package, so the build context is the repo root rather than services/api.
FROM node:26-alpine

# dumb-init gives us a real PID 1, so SIGTERM from Fly reaches node and the SQLite file is closed cleanly.
RUN apk add --no-cache dumb-init
WORKDIR /app

# The mobile lib's `import nacl from 'tweetnacl'` resolves by walking up from its own directory, so a copy
# at /app/node_modules serves it without installing the whole Expo app.
RUN npm install tweetnacl@1.0.3 --no-save --no-audit --no-fund

COPY packages/settlement/package.json packages/settlement/package-lock.json packages/settlement/
RUN cd packages/settlement && npm ci --omit=dev --no-audit --no-fund

COPY services/api/package.json services/api/package-lock.json services/api/
RUN cd services/api && npm ci --omit=dev --no-audit --no-fund

# Only the three source trees the service actually imports.
COPY KoloCommute-Mobile/src/lib       KoloCommute-Mobile/src/lib
COPY KoloCommute-Mobile/src/api/types.ts KoloCommute-Mobile/src/api/types.ts
# The wallet consent screen resolves the app icon relative to EXPO_PUBLIC_DAPP_URI, which points here.
COPY KoloCommute-Mobile/assets/icon.png KoloCommute-Mobile/assets/icon.png
COPY packages/settlement/src          packages/settlement/src
COPY services/api/src                 services/api/src

# The volume is mounted here; see fly.toml. Owned by node so the unprivileged user can write the database.
RUN mkdir -p /data && chown -R node:node /data /app
USER node

# Run from the service directory: `node --import tsx` resolves the bare specifier `tsx` against the
# working directory, and tsx lives in services/api/node_modules. The cross-package imports are all
# file-relative, so they are unaffected by the working directory.
WORKDIR /app/services/api

ENV NODE_ENV=production PORT=8787 KOLO_DB=/data/kolo.sqlite
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:8787/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "--import", "tsx", "src/index.ts"]
