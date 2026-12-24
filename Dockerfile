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
COPY server/server.mjs server/box.mjs server/partner.mjs server/push.mjs server/room.mjs server/share.mjs server/sync.mjs ./
COPY --from=build /app/dist ./public
# starts as root only to take over the volume, then runs as "node" (1000)
ENV RUN_AS=1000
EXPOSE 8080
# the machine has 256 MB in total
CMD ["node", "--max-old-space-size=96", "--disable-warning=ExperimentalWarning", "server.mjs"]
