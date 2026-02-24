# ─── Stage 1: Build / Install ──────────────────────────────────────────────────
FROM node:18-slim AS base

# Install system dependencies:
#   python3  — required by yt-dlp
#   curl     — used to download the yt-dlp binary
#   ffmpeg   — used by yt-dlp to merge video+audio streams
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    curl \
    ffmpeg \
  && rm -rf /var/lib/apt/lists/*

# Download the latest yt-dlp binary directly from GitHub releases
RUN curl -L "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp" \
    -o /usr/local/bin/yt-dlp \
  && chmod +x /usr/local/bin/yt-dlp

# ─── Stage 2: App ──────────────────────────────────────────────────────────────
WORKDIR /app

# Copy manifests first to leverage Docker layer caching
COPY package*.json ./

# Install production dependencies only
RUN npm install --omit=dev

# Copy the rest of the project
COPY . .

# Expose the port Express will listen on
EXPOSE 3000

# Health-check so Render knows the container is alive
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -f http://localhost:3000/health || exit 1

CMD ["node", "server.js"]
