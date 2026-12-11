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

# homr (AGPL-3.0), pinned: bar_facts.py is written against what 0.7.1 writes.
RUN pip install 'homr[cpu]==0.7.1'

# homr's model weights (CC BY-SA 4.0) go into the image, so a cold boot
# downloads nothing. The same call as the service makes (service.py,
# `HomrReader`): the CPU models, and no title OCR models, since the service
# never reads a title.
RUN python3 -c "from homr.main import download_weights; download_weights(False, False, False)"

RUN useradd --create-home --uid 10001 omr
WORKDIR /app
COPY bar_facts.py service.py ./
USER omr

CMD ["python3", "service.py"]
