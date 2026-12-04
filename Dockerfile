FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY client/package*.json client/
RUN npm --prefix client ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=10000 TRUST_PROXY=true
COPY package*.json ./
RUN npm ci --omit=dev
COPY server server
COPY --from=build /app/client/dist client/dist
USER node
EXPOSE 10000
CMD ["node", "server/src/server.js"]
