# syntax=docker/dockerfile:1
FROM node:22-alpine AS builder
RUN apk add --no-cache openssl

WORKDIR /app

COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

COPY . .
# Колоды проверяются тестами — битая колода не попадёт в образ
RUN npm run lint && npm test && npm run build

# Production Runner
FROM node:22-alpine AS runner
RUN apk add --no-cache openssl

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/app/data

COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev && npm cache clean --force

# Колоды встроены в dist/server.cjs при сборке
COPY --from=builder /app/dist ./dist

RUN mkdir -p /app/data

VOLUME ["/app/data"]

EXPOSE 3000

CMD ["node", "dist/server.cjs"]
