FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --include=dev

COPY . .
RUN npm run build && npm prune --omit=dev && rm -rf node_modules/shaka-player/dist/*.map node_modules/shaka-player/dist/*.debug.* node_modules/shaka-player/dist/*.externs.js && chmod -R a+rX /app

ENV NODE_ENV=production
ENV PORT=7860

EXPOSE 7860

CMD ["npm", "start"]
