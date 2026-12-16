FROM node:26-alpine

WORKDIR /app

RUN npm install -g pnpm@12.29.0

COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY frontend/ ./

EXPOSE 5173
CMD ["sh", "-c", "pnpm generate:api && exec pnpm dev --mode docker --host 0.0.0.0 --strictPort"]
