FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
ENV PUERTO=8097 DATOS=/datos NODE_ENV=production
EXPOSE 8097
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD wget -qO- http://127.0.0.1:8097/api/v1/salud >/dev/null || exit 1
CMD ["node", "server.js"]
