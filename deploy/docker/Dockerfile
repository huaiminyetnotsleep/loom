FROM node:24.12.0-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
# 构建上下文不含 .git，跳过 husky 钩子安装。
ENV HUSKY=0
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @loom/web build \
    && pnpm --filter @loom/api exec tsup --config tsup.docker.config.ts

FROM node:24.12.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/dist/docker/docker.js /app/server.mjs
COPY --from=build /app/apps/web/dist /app/web
COPY --from=build /app/packages/database/migrations /app/migrations
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
CMD ["node", "--experimental-sqlite", "/app/server.mjs"]
