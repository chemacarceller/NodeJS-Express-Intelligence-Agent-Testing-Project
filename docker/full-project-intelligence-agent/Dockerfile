FROM node:24-alpine3.22 AS frontend-builder
WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci

COPY frontend/ ./
RUN npm run build

FROM node:24-alpine3.22 AS backend-deps
WORKDIR /app

COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev

FROM node:24-alpine3.22 AS production
WORKDIR /app
ENV NODE_ENV=production

RUN --mount=type=cache,target=/root/.npm \
    npm install -g pm2

COPY --from=backend-deps /app/node_modules ./node_modules

COPY . .

COPY --from=frontend-builder /app/public/react ./public/react

EXPOSE 4500
CMD ["pm2-runtime", "start", "./bin/www", "--name", "AMVC_ReactJS_Testing"]