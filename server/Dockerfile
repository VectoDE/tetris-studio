# Tetris Studio multiplayer gateway.
FROM node:22-slim AS base
WORKDIR /app

# Install server deps.
COPY server/package.json server/package-lock.json* ./server/
RUN cd server && npm install --omit=dev

# Copy the server runtime + the shared TypeScript engine/net/db it imports.
COPY server ./server
COPY src ./src

WORKDIR /app/server
ENV PORT=8080
EXPOSE 8080
CMD ["npm", "run", "start"]
