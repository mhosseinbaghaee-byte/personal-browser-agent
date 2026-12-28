FROM node:22-bookworm

ENV NODE_ENV=production
WORKDIR /app

COPY package*.json ./
RUN npm install

COPY tsconfig.json ./
COPY src ./src
RUN npm run build \
    && npx playwright install --with-deps chromium \
    && npm prune --omit=dev

ENV PORT=3000
EXPOSE 3000

USER node
CMD ["node", "dist/http.js"]
