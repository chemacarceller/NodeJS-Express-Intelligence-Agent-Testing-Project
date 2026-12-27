# ==============================================================================
# @file Dockerfile
# @description Multi-stage Docker build configuration for the Intelligence Agent
#              Project (Node.js 24 Alpine).
#
# Build Stages:
#   1. frontend-builder : Installs frontend dependencies and compiles the React UI.
#   2. backend-deps     : Installs production-only Node.js backend dependencies.
#   3. production       : Assembles the lightweight runtime image with PM2,
#                         backend source code, and compiled frontend assets.
# ==============================================================================

# ------------------------------------------------------------------------------
# Stage 1: Frontend Builder (React Application)
# ------------------------------------------------------------------------------
FROM node:24-alpine3.22 AS frontend-builder
WORKDIR /app/frontend

# Copy frontend dependency manifests first to leverage Docker layer caching
COPY frontend/package*.json ./

# Install exact frontend dependencies using BuildKit cache mount for faster builds
RUN --mount=type=cache,target=/root/.npm \
    npm ci

# Copy frontend source files and build the production bundle into /app/public/react
COPY frontend/ ./
RUN npm run build

# ------------------------------------------------------------------------------
# Stage 2: Backend Production Dependencies
# ------------------------------------------------------------------------------
FROM node:24-alpine3.22 AS backend-deps
WORKDIR /app

# Copy root backend dependency manifests
COPY package*.json ./

# Install only production dependencies (excluding devDependencies)
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev

# ------------------------------------------------------------------------------
# Stage 3: Final Production Runtime Image
# ------------------------------------------------------------------------------
FROM node:24-alpine3.22 AS production
WORKDIR /app

# Set Node environment to production for optimal performance and security
ENV NODE_ENV=production

# Install PM2 globally to manage and monitor the Node.js process in foreground mode
RUN --mount=type=cache,target=/root/.npm \
    npm install -g pm2

# Copy pre-installed production node_modules from the backend-deps stage
COPY --from=backend-deps /app/node_modules ./node_modules

# Copy backend application source code into the container
COPY . .

# Copy compiled React static assets from the frontend-builder stage
COPY --from=frontend-builder /app/public/react ./public/react

# Document the network port on which the application listens
EXPOSE 4500

# Launch the application using pm2-runtime so logs stream to stdout/stderr
CMD ["pm2-runtime", "start", "./bin/www", "--name", "AMVC_ReactJS_Testing"]