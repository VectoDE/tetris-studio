# Tetris Studio multiplayer gateway. Build from the repository root:
#   docker build -f server/Dockerfile .
#
# Stage 1 compiles the TypeScript sources (server + shared ../src modules) into
# one ESM bundle with esbuild; the runtime image contains only that bundle and
# the production dependencies (mysql2, ws). No TypeScript loader at runtime.

# node:24-slim, pinned by digest (update together with the tag).
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --ignore-scripts
COPY server/tsconfig.json ./
COPY server/src ./src
COPY src /app/src
RUN npm run build

FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
ENV NODE_ENV=production \
    PORT=8080 \
    METRICS_PORT=9464
WORKDIR /app/server
# The runtime only runs `node`: drop npm, npx and corepack shipped with the base
# image (less attack surface; their bundled dependencies carry CVEs that never
# run here, e.g. undici and brace-expansion inside npm).
# Pull fixed Debian security packages the pinned base digest does not carry
# yet (Trivy gate: libpam, libzstd, libc, login/passwd, zlib HIGH findings
# with fixed deb12 versions). Package lists are dropped again afterwards.
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && rm -rf /var/lib/apt/lists/*
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack       /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack       /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx
# Application files stay root-owned and read-only for the runtime user.
COPY --from=deps /app/server/node_modules ./node_modules
COPY server/package.json ./
COPY --from=build /app/server/dist ./dist
# uid/gid 1000 = the unprivileged `node` user of the official image.
USER 1000:1000
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/index.js"]
