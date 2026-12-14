# syntax=docker/dockerfile:1.7
#
# Notegruva OMR service: reads the music on a page with homr.
# See apps/omr/README.md and docs/spec, *OMR service (Fly app)*.
#
# The build context is this folder (the service needs nothing else of the
# repo). Deploy from the repo root with `pnpm deploy:omr`.

FROM python:3.11-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# What OpenCV (headless) and ONNX Runtime load at run time.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libglib2.0-0 libgomp1 \
 && rm -rf /var/lib/apt/lists/*

COPY install-homr.sh /tmp/install-homr.sh
RUN sh /tmp/install-homr.sh python3

RUN useradd --create-home --uid 10001 omr
WORKDIR /app
COPY bar_facts.py service.py ./
USER omr

CMD ["python3", "service.py"]
