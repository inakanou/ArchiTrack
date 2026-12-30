# Build stage
FROM node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f AS build

WORKDIR /app

# Pin npm via package.json's "packageManager" field (corepack) so the lockfile is
# (Node 25+ no longer bundles corepack, so install a pinned version first)
# validated by the same npm that generated it, regardless of the image's bundled npm
RUN npm install -g corepack@0.37.0 && corepack enable npm

# Copy package files
COPY package*.json ./

# Copy Prisma schema and config
COPY prisma ./prisma/
COPY prisma.config.ts ./

# Install all dependencies (including devDependencies for build)
RUN npm ci

# Copy source files
COPY . .

# Set dummy DATABASE_URL for prisma generate (not used for actual DB connection)
# Prisma generate only creates client code and doesn't connect to the database
ARG DATABASE_URL="postgresql://dummy:dummy@localhost:5432/dummy?schema=public"
ENV DATABASE_URL=${DATABASE_URL}

# Generate Prisma Client and build TypeScript
RUN npm run build

# Production stage
FROM node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f

# node:26-alpineには既にnodeユーザー(UID/GID 1000)が存在するため、それを使用

# Install bash for wait-for-it.sh script
RUN apk add --no-cache bash

WORKDIR /app

# Pin npm via package.json's "packageManager" field (corepack), matching the build stage
RUN npm install -g corepack@0.37.0 && corepack enable npm

# Copy package files
COPY package*.json ./

# corepack が取得した npm を、実行ユーザー（node）からも使える場所に置いてイメージに含める。
# 既定の場所は root のホームで node ユーザーから使えず、起動のたびに registry から取り直していた（#1023）
ENV COREPACK_HOME=/usr/local/share/corepack
RUN corepack install && chmod -R a+rX "$COREPACK_HOME"

# Copy Prisma schema, config, and migrations for runtime
COPY prisma ./prisma/
COPY prisma.config.ts ./

# Install production dependencies only
RUN npm ci --omit=dev && \
    npm cache clean --force

# Copy built files from build stage
COPY --from=build /app/dist ./dist

# Copy migration files from build stage
COPY --from=build /app/prisma/migrations ./prisma/migrations

# Generate Prisma Client for production
# Set dummy DATABASE_URL for prisma generate (not used for actual DB connection)
ARG DATABASE_URL="postgresql://dummy:dummy@localhost:5432/dummy?schema=public"
RUN DATABASE_URL=${DATABASE_URL} npx prisma generate

# Install tsx for running seed scripts in production
# Note: Only needed for initial seeding when RUN_SEED=true
RUN npm install tsx@4.21.0

# Copy docker-entrypoint.sh and wait-for-it.sh for initialization
COPY docker-entrypoint.sh /usr/local/bin/
COPY wait-for-it.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh /usr/local/bin/wait-for-it.sh

# Copy seed helpers and scripts (built files already in dist/)
COPY scripts ./scripts

# /appディレクトリの所有権を変更
RUN chown -R node:node /app

# 非rootユーザーに切り替え
USER node

# Railway uses PORT env variable
ENV NODE_ENV=production
ENV PORT=3000

# Expose port
EXPOSE $PORT

# Healthcheck
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 \
  CMD node -e "require('http').get('http://localhost:' + (process.env.PORT || 3000) + '/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1))"

# Use docker-entrypoint.sh for initialization (migrations, seeding, etc.)
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

# Start the application
CMD ["node", "dist/src/index.js"]
