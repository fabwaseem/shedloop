# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Waseem Anjum
"""Compares the ONNX file with Deezer's own TensorFlow graph on the same input.

  python tools/check_parity.py <checkpoint dir> <model.onnx> <dir with spleeter's unet.py>
"""
import sys, types, time, importlib.util
import numpy as np, onnxruntime as ort, tensorflow as tf
tf.compat.v1.disable_eager_execution()
# unet.py imports `apply` from its package; it is not needed for one stem at a time.
pkg = types.ModuleType("sp"); pkg.__path__ = []; pkg.apply = None; sys.modules["sp"] = pkg
spec = importlib.util.spec_from_file_location("sp.unet", sys.argv[3] + "/unet.py")
unet = importlib.util.module_from_spec(spec); sys.modules["sp.unet"] = unet; spec.loader.exec_module(unet)
rng = np.random.default_rng(1)
x = (rng.random((1, 512, 1536, 2)) ** 6 * 40 * np.linspace(1, 0.02, 1536)[None, None, :, None]).astype(np.float32)
P = {"conv_activation": "ELU", "deconv_activation": "ELU"}
with tf.Graph().as_default(), tf.compat.v1.Session() as s:
    inp = tf.compat.v1.placeholder(tf.float32, x.shape)
    outs = [unet.apply_unet(inp, f"{n}_out", P) for n in ["vocals", "drums", "bass", "other"]]
    tf.compat.v1.train.Saver().restore(s, sys.argv[1] + "/model")
    ref = s.run(outs, {inp: x})
o = ort.SessionOptions(); o.intra_op_num_threads = 4
sess = ort.InferenceSession(sys.argv[2], o, providers=["CPUExecutionProvider"])
t = time.time(); got = sess.run(None, {"mix": x.transpose(0, 3, 1, 2)}); dt = time.time() - t
bad = False
for n, a, b in zip(["vocals", "drums", "bass", "other"], ref, got):
    b = b.transpose(0, 2, 3, 1)
    snr = 10 * np.log10((a**2).sum() / ((a - b) ** 2).sum())
    bad |= snr < 50
    print(f"{n}: agreement {snr:.1f} dB, largest difference {np.abs(a-b).max():.5f} of {np.abs(a).max():.2f}")
print(f"11.9 s of music in {dt:.2f} s on 4 threads")
sys.exit(bad)
