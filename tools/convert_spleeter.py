# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Waseem Anjum
"""Turns Deezer's Spleeter 4-stem checkpoint (MIT) into one ONNX file with 16-bit weights.

  python tools/convert_spleeter.py <checkpoint dir> <out.onnx>

Needs tensorflow (only to read the checkpoint), onnx and numpy. The graph is the
U-net from spleeter/model/functions/unet.py, written out in NCHW.
"""
import sys
import numpy as np
import onnx
import tensorflow as tf
from onnx import TensorProto as T, helper as h, numpy_helper as nh

ckpt = tf.train.load_checkpoint(sys.argv[1] + "/model")
STEMS = ["vocals", "drums", "bass", "other"]
nodes, inits = [], []


def name(kind, i):
    return kind if i == 0 else f"{kind}_{i}"


def weight(key, value):
    """Stored as float16, widened once when the model loads."""
    inits.append(nh.from_array(value.astype(np.float16), key + "_h"))
    nodes.append(h.make_node("Cast", [key + "_h"], [key], to=T.FLOAT))
    return key


def conv(x, i, out, **kw):
    n = name("conv2d", i)
    w = weight(n + "_w", ckpt.get_tensor(n + "/kernel").transpose(3, 2, 0, 1))
    b = weight(n + "_b", ckpt.get_tensor(n + "/bias"))
    nodes.append(h.make_node("Conv", [x, w, b], [out], **kw))
    return out


def deconv(x, i, out):
    n = name("conv2d_transpose", i)
    # TF keeps (h, w, out, in); ONNX wants (in, out, h, w).
    w = weight(n + "_w", ckpt.get_tensor(n + "/kernel").transpose(3, 2, 0, 1))
    b = weight(n + "_b", ckpt.get_tensor(n + "/bias"))
    nodes.append(h.make_node("ConvTranspose", [x, w, b], [out], strides=[2, 2], kernel_shape=[5, 5], pads=[1, 1, 2, 2]))
    return out


def norm(x, i, out):
    n = name("batch_normalization", i)
    p = []
    for k in ("gamma", "beta", "moving_mean", "moving_variance"):
        # Kept at full precision: tiny, and the variances span many decades.
        inits.append(nh.from_array(ckpt.get_tensor(f"{n}/{k}").astype(np.float32), f"{n}_{k}"))
        p.append(f"{n}_{k}")
    nodes.append(h.make_node("BatchNormalization", [x, *p], [out], epsilon=1e-3))
    return out


def elu(x, out):
    nodes.append(h.make_node("Elu", [x], [out], alpha=1.0))
    return out


down = dict(strides=[2, 2], kernel_shape=[5, 5], pads=[1, 1, 2, 2])
for s, stem in enumerate(STEMS):
    c, d, b = s * 7, s * 6, s * 12
    x, skips = "mix", []
    for k in range(6):
        y = conv(x, c + k, f"{stem}_c{k}", **down)
        skips.append(y)
        y = norm(y, b + k, f"{stem}_n{k}")
        if k < 5:
            x = elu(y, f"{stem}_e{k}")
    x = skips[5]
    for k in range(6):
        y = elu(deconv(x, d + k, f"{stem}_u{k}"), f"{stem}_ue{k}")
        x = norm(y, b + 6 + k, f"{stem}_un{k}")
        if k < 5:
            nodes.append(h.make_node("Concat", [skips[4 - k], x], [f"{stem}_m{k}"], axis=1))
            x = f"{stem}_m{k}"
    y = conv(x, c + 6, f"{stem}_l", dilations=[2, 2], kernel_shape=[4, 4], pads=[3, 3, 3, 3])
    nodes.append(h.make_node("Sigmoid", [y], [f"{stem}_s"]))
    nodes.append(h.make_node("Mul", [f"{stem}_s", "mix"], [stem]))

shape = [1, 2, 512, 1536]
g = h.make_graph(
    nodes, "spleeter-4stems",
    [h.make_tensor_value_info("mix", T.FLOAT, shape)],
    [h.make_tensor_value_info(s, T.FLOAT, shape) for s in STEMS], inits,
)
m = h.make_model(g, opset_imports=[h.make_opsetid("", 17)], producer_name="shedloop")
m.ir_version = 8
for k, v in {"source": "github.com/deezer/spleeter v1.4.0 4stems.tar.gz", "license": "MIT, Copyright (c) 2019-present, Deezer SA."}.items():
    p = m.metadata_props.add(); p.key, p.value = k, v
onnx.checker.check_model(m)
onnx.save(m, sys.argv[2])
print("nodes", len(nodes), "weights", len(inits))
