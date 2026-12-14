#!/bin/sh
# Shared by the matching service and the optional Notestudio image.
set -eu
# homr (AGPL-3.0). bar_facts.py targets this MusicXML format.
"$1" -m pip install --no-cache-dir 'homr[cpu]==0.7.1'
# Bundle CPU weights (CC BY-SA 4.0) without title OCR for offline reads.
"$1" -c 'from homr.main import download_weights; download_weights(False, False, False)'
