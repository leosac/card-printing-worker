# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS base
ENV NODE_ENV=production
ENV TEMPLATE_REPOSITORY=/data/repository
ENV HOSTNAME=0.0.0.0
ENV PORT=4000
ENV API_KEY_FILE=
ENV SECRET_KEY_FILE=
ENV LOGGING_TYPE=console
ENV LOGGING_LEVEL=http
ENV LOGGING_DIRECTORY=/data/logs
# Rendering allocates and frees large native buffers (canvas, GL readback, PNG encoding).
# With glibc's dynamic mmap threshold they end up in the main heap, which fragments and
# never shrinks: RSS grows to GBs while < 150 MB is in use. A fixed threshold keeps these
# buffers in mmap, returned to the OS on free.
ENV MALLOC_MMAP_THRESHOLD_=131072

VOLUME $TEMPLATE_REPOSITORY
VOLUME $LOGGING_DIRECTORY

WORKDIR /app
COPY ["package.json", "package-lock.json", "./"]
RUN apt-get update && apt-get install -y \
    tini libpango1.0-0 libjpeg62-turbo libgif7 librsvg2-2 \
    xvfb \
    libgl1-mesa-dri libglapi-mesa libosmesa6 mesa-utils

FROM base AS dev
RUN apt-get install -y build-essential libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev \
    libxi-dev libglu1-mesa-dev libglew-dev pkg-config python3 python-is-python3
COPY . .
RUN npm ci

FROM base AS release
COPY --from=dev /app/node_modules ./node_modules
COPY --from=dev /app/src ./src
COPY --from=dev /app/fonts ./fonts
COPY --from=dev /app/package.json ./
EXPOSE $PORT
# tini as PID 1: xvfb-run waits for a signal from Xvfb that never reaches it when it is PID 1 (the worker would never start), e.g. on Kubernetes; -s also keeps it quiet under `docker run --init` / Compose `init: true`
ENTRYPOINT [ "tini", "-s", "--", "xvfb-run", "--auto-servernum", "-s", "-noreset", "node", "src/run.js" ]