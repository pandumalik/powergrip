# ==============================================================================
# Multi-stage Dockerfile for PowerGrip React/Vite Frontend
# ==============================================================================

# Stage 1: Build static bundle with pinned Node Alpine
FROM node:22-alpine AS builder

WORKDIR /app

# Install exact locked dependencies first for Docker layer caching
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG VITE_API_URL=http://localhost:4000/api/v1
ENV VITE_API_URL=${VITE_API_URL}

RUN npm run build

# Stage 2: Unprivileged Nginx runtime (runs as UID 101 by default)
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

LABEL org.opencontainers.image.title="powergrip-frontend" \
      org.opencontainers.image.description="PowerGrip MSP & Privileged Access Governance Web UI" \
      org.opencontainers.image.source="https://github.com/powergrip/powergrip"

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder --chown=101:101 /app/dist /usr/share/nginx/html

USER 101:101

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
