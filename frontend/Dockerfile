FROM node:26-bookworm-slim

WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN npm install -g pnpm@12.29.0

COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
# Playwright installs Debian's older Liberation fonts. Match Ubuntu CI metrics.
RUN pnpm install --frozen-lockfile \
    && pnpm exec playwright install --with-deps --only-shell chromium \
    && apt-get install -y --no-install-recommends fonts-dejavu-core fonts-liberation2 \
    && rm -rf /var/lib/apt/lists/*

COPY --chown=node:node frontend/ ./

EXPOSE 5173
CMD ["sh", "docker-dev.sh"]
