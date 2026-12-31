# Sidecar for https://github.com/0xramm/Indian-Stock-Market-API (wrangler dev needs glibc).
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates wget && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ARG STOCK_API_REPO=https://github.com/0xramm/Indian-Stock-Market-API.git
RUN git clone --depth 1 "${STOCK_API_REPO}" .
RUN npm install --no-audit --no-fund
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=10s --start-period=90s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:8787/" >/dev/null || exit 1
CMD ["npx", "wrangler", "dev", "--ip", "0.0.0.0", "--port", "8787", "--local"]