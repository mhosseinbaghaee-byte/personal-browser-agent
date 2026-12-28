FROM node:22-bookworm

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app

COPY package*.json ./
RUN npm install

COPY tsconfig.json ./
COPY src ./src
COPY public ./public
RUN npm run build \
    && npx playwright install --with-deps chromium \
    && chmod -R a+rX /ms-playwright \
    && npm prune --omit=dev

ENV NODE_ENV=production

ENV PORT=3000
EXPOSE 3000

USER node
CMD ["node", "dist/http.js"]
