# Serwer HTTP dla ChatGPT i Claude w przeglądarce. Opis zmiennych: docs/POLACZENIE.md
FROM node:22-slim AS budowa
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3333
COPY --from=budowa /app/dist ./dist
COPY LICENSE NOTICE.md package.json ./
USER node
EXPOSE 3333
HEALTHCHECK --interval=60s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/zdrowie').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/index.js", "--http"]
