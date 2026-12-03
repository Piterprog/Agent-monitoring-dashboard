# syntax=docker/dockerfile:1
# the build stage runs once on the builder's own platform (no QEMU for arm64): its output is plain JS, and the
# production dependencies have no native code, so the same node_modules work on every platform below
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY shared shared
COPY server server
COPY web web
RUN npm -w shared run build && npm -w server run build && npm -w web run build \
 && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
ENV NODE_ENV=production NODE_NO_WARNINGS=1 \
    AV_CLAUDE_DIR=/claude AV_CLAUDE_JSON=/claude-json/claude.json AV_LIMITS_FILE=/limits/limits.json \
    AV_DATA_DIR=/data AV_HOST=0.0.0.0 AV_PORT=7420
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/shared/package.json shared/package.json
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/package.json server/package.json
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 7420
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:7420/api/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/dist/index.js"]
