FROM docker.io/oven/bun:1.4.0-alpine

RUN apk add --no-cache git
WORKDIR /opt/duxtea
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
