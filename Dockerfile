# Meganotes: build the web app, then serve it with our own small server.
FROM node:22-alpine AS build
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ .
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /srv
COPY server/server.mjs .
COPY --from=build /app/dist ./public
USER node
EXPOSE 8080
# the machine has 256 MB in total
CMD ["node", "--max-old-space-size=96", "server.mjs"]
