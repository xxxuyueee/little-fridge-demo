FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production FRIDGE_DATA_DIR=/var/data/fridge PORT=10000
EXPOSE 10000
CMD ["node", "server.mjs"]
