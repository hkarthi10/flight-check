FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY src ./src
RUN npm ci && npm run build && chmod +x dist/src/cli.js && npm link
WORKDIR /work
ENTRYPOINT ["flight-check"]
