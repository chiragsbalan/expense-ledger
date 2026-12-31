FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 DATA_DIR=/data BACKUP_DIR=/backups
RUN mkdir -p /data/attachments /backups && chown -R node:node /data /backups
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/dist/worker.js /app/dist/cli.js ./dist/
COPY --from=build /app/scripts/external-backup-*.sh /app/scripts/external-backup-windows.ps1 /app/scripts/mac-collector.sh ./scripts/
USER node
EXPOSE 3000
CMD ["node", "server.js"]
