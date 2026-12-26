# syntax=docker/dockerfile:1
# BeforeTube has zero npm dependencies, so there is no install or build step.
# Node 24 is required for the built-in node:sqlite module (22.13+ works too).
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001 \
    BEFORETUBE_DATA_DIR=/app/data

WORKDIR /app

COPY package.json server.js LICENSE ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

RUN mkdir -p /app/data && chown -R node:node /app
USER node

# SQLite database, YouTube metadata cache, and home feed seed live here.
VOLUME ["/app/data"]
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then((r) => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1));"

CMD ["node", "server.js"]
