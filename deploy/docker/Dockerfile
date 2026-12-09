FROM node:24.12.0-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
# 构建上下文不含 .git，跳过 husky 钩子安装。
ENV HUSKY=0
# 新增 workspace 子包时，同步复制该包的 package.json。
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
COPY packages/database/package.json packages/database/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @loom/web build \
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
# OCI 标准标签：GHCR 依据 source 自动把镜像包关联到 GitHub 仓库。
LABEL org.opencontainers.image.title="Loom" \
      org.opencontainers.image.description="自托管的域名管理工具" \
      org.opencontainers.image.source="https://github.com/huaiminyetnotsleep/loom" \
      org.opencontainers.image.licenses="MIT"
# 基础镜像没有 curl/wget，用 Node 内置 fetch 探测健康检查接口。
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "--experimental-sqlite", "/app/server.mjs"]
