FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production SPARROW_DB=/data/sparrow.db PORT=8080 HOST=0.0.0.0
VOLUME /data
EXPOSE 8080
CMD ["node", "server.js"]
