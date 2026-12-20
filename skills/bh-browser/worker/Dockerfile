# Headless Chromium from the official Playwright image; the app only adds playwright-core and its own code.
FROM mcr.microsoft.com/playwright:v1.65.0-noble
WORKDIR /worker
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund --silent && npm cache clean --force
COPY server.js ./
COPY lib ./lib
USER pwuser
ENV NODE_ENV=production NODE_NO_WARNINGS=1 TOKEN_FILE=/run/bh-browser/token DATA_DIR=/data PORT=3810
# nice: the server has one CPU, the browser must never starve the other services.
CMD ["nice", "-n", "10", "node", "server.js"]
