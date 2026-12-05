# 静态站点镜像（构建产物已在宿主机生成）
#
#   node tools/build.js --env prod --out dist/prod
#   docker build -f docker/Dockerfile --build-arg ENV=prod -t cursor-studio:prod .
#
# BASE_IMAGE 可覆盖：离线环境/本地镜像源里已有 nginx 时显式传本地 tag，就不会去拉网络。

ARG BASE_IMAGE=nginx:1.30.5-alpine
FROM ${BASE_IMAGE}

ARG ENV=prod

COPY dist/${ENV}/ /usr/share/nginx/html/
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1/health.json > /dev/null || exit 1

LABEL org.opencontainers.image.title="Cursor Studio" \
      org.opencontainers.image.description="任意图片 → Windows 创意光标" \
      org.opencontainers.image.licenses="MIT"
