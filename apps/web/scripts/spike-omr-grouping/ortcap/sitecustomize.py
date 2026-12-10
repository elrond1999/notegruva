"""Caps ONNX Runtime threads for homr: put this folder on PYTHONPATH and set ORT_THREADS.

homr builds its sessions with the default options, which use every core and spin
while waiting. Several homr processes at once then run slower than one.
"""
import os

_n = int(os.environ.get("ORT_THREADS", "0") or 0)
if _n > 0:
    try:
        import onnxruntime as _ort

        _orig = _ort.InferenceSession.__init__

        def _init(self, path_or_bytes, sess_options=None, *args, **kwargs):
            if sess_options is None:
                sess_options = _ort.SessionOptions()
            sess_options.intra_op_num_threads = _n
            sess_options.inter_op_num_threads = 1
            sess_options.add_session_config_entry("session.intra_op.allow_spinning", "0")
            _orig(self, path_or_bytes, sess_options, *args, **kwargs)

        _ort.InferenceSession.__init__ = _init
    except Exception as error:  # never break homr over this
        import sys

        print("ortcap: not applied:", error, file=sys.stderr)
