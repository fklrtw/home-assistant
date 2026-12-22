ARG BUILD_FROM=ghcr.io/home-assistant/base:latest
FROM ${BUILD_FROM}

# Install Node.js and npm
RUN apk add --no-cache nodejs npm

WORKDIR /app

# Install workspace dependencies first for better layer caching
COPY package.json package-lock.json tsconfig.base.json tsconfig.json /app/
COPY packages/has/package.json /app/packages/has/
COPY packages/haui/package.json /app/packages/haui/
COPY packages/haic/package.json /app/packages/haic/
RUN npm ci

# Copy workspace packages and compile production output (excluding unit tests)
COPY packages/has /app/packages/has
COPY packages/haui /app/packages/haui
COPY packages/haic /app/packages/haic
RUN npx tsc -b && npm prune --omit=dev

# Make run script executable and set entry command
RUN chmod a+x /app/packages/haic/run.sh
CMD [ "/app/packages/haic/run.sh" ]
