# syntax=docker/dockerfile:1
# —— 前端构建 ——
FROM node:24-alpine AS web
WORKDIR /src/client
COPY client/package.json client/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY client/ ./
# vite 的 outDir 是 ../server/public，产物直接落到 /src/server/public
RUN npm run build

# —— 运行镜像（零依赖，只带代码 + 构建产物）——
FROM node:24-alpine AS runtime
ARG APP_VERSION=dev
LABEL org.opencontainers.image.title="net-watch" \
      org.opencontainers.image.description="家庭网络质量监控（ICMP/TCP/HTTP/DNS）" \
      org.opencontainers.image.source="https://github.com/androidmumo/net-watch" \
      org.opencontainers.image.version="${APP_VERSION}"

WORKDIR /app
ENV NODE_ENV=production \
    PORT=8000 \
    DATA_DIR=/app/data \
    PUBLIC_DIR=/app/public \
    TZ=Asia/Shanghai \
    APP_VERSION=${APP_VERSION}

# ping 用于 ICMP 探测（alpine 里提供 /bin/ping 的包是 iputils-ping），tzdata 让 TZ 生效
RUN apk add --no-cache tzdata \
 && (apk add --no-cache iputils-ping || apk add --no-cache iputils) \
 && test -x "$(command -v ping)"

COPY server/package.json ./
COPY server/index.js ./
COPY server/src ./src
COPY --from=web /src/server/public ./public

RUN mkdir -p /app/data
VOLUME /app/data
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "index.js"]
