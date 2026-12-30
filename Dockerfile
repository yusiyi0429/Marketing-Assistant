# 三个镜像：fuseki、ontop、app（Node 服务和打包好的页面）。数据库用官方的 postgres:18。怎么连在一起见 compose.yaml。
FROM node:24-trixie-slim AS base
WORKDIR /app
ENV LISTEN_HOST=0.0.0.0
COPY package.json ./

# Fuseki、Ontop、JDBC 驱动，下载时核对校验值
FROM base AS tools
RUN apt-get update && apt-get install --yes --no-install-recommends unzip
COPY src/config.ts src/
COPY scripts/fetch-tools.ts scripts/
RUN node scripts/fetch-tools.ts && rm -r .local/tools/downloads

# 两个引擎共用：Java，和起停它的看护。看 Java 进程还在不在要用 ps，slim 镜像里没有
FROM base AS engine
RUN apt-get update && apt-get install --yes --no-install-recommends openjdk-21-jre-headless procps && rm -rf /var/lib/apt/lists/*
COPY src/config.ts src/
COPY src/engine/processes.ts src/engine/keeper.ts src/engine/
COPY scripts/keeper.ts scripts/
RUN mkdir -p .local/run .local/keeper && chown node:node .local/run .local/keeper
USER node

FROM engine AS fuseki
COPY --from=tools /app/.local/tools/apache-jena-fuseki-6.4.0 .local/tools/apache-jena-fuseki-6.4.0
CMD ["node", "scripts/keeper.ts", "fuseki"]

FROM engine AS ontop
COPY --from=tools /app/.local/tools/ontop-cli-5.5.0 .local/tools/ontop-cli-5.5.0
COPY --from=tools /app/.local/tools/jdbc .local/tools/jdbc
CMD ["node", "scripts/keeper.ts", "ontop"]

FROM base AS packages
RUN npm install --global pnpm@12
COPY pnpm-lock.yaml ./

FROM packages AS web
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src src
COPY web web
RUN pnpm build:web

# 不带打包和测试用的依赖
FROM packages AS runtime
RUN pnpm install --frozen-lockfile --prod

FROM base AS app
COPY --from=runtime /app/node_modules node_modules
COPY src src
COPY scripts scripts
COPY prompts prompts
COPY ontology ontology
COPY rules rules
COPY functions functions
COPY actions actions
COPY campaign_docs campaign_docs
COPY --from=web /app/build/web build/web
RUN chown node:node build
USER node
EXPOSE 8787
CMD ["sh", "-c", "node scripts/stack.ts up && exec node scripts/serve.ts"]
