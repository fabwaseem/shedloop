// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
// Makes the separation model: downloads Deezer's Spleeter 4-stem weights (MIT)
// from a pinned address, checks their hash, and writes them as one ONNX file
// with 16-bit weights. Needs only Node. Does nothing when the file is there.
//
//   node scripts/model.mjs [path of an already downloaded 4stems.tar.gz]
//
// The graph is the U-net from spleeter/model/functions/unet.py in NCHW order.
// tools/check_parity.py compares the result with the original in TensorFlow.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { gunzipSync } from "node:zlib";

const URL = "https://github.com/deezer/spleeter/releases/download/v1.4.0/4stems.tar.gz";
const ARCHIVE = "3adb4a50ad4eb18c7c4d65fcf4cf2367a07d48408a5eb7d03cd20067429dfaa8";
const MODEL = "df70cb265948f912ce6e02707088bfde06a8c4f310c32426cf510e1d3fa132a1";
const out = resolve(import.meta.dirname, "../src-tauri/assets/model/spleeter-4stems.onnx");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const must = (ok, message) => {
  if (!ok) throw new Error(message);
};

/** The files of a tar archive that we need. */
function untar(b, wanted) {
  const files = {};
  for (let at = 0; at + 512 <= b.length && b[at]; ) {
    const text = (from, to) => b.toString("latin1", at + from, at + to).replace(/\0.*$/s, "");
    const size = Number.parseInt(text(124, 136), 8);
    const name = text(0, 100).replace(/^.*\//, "");
    if (wanted.includes(name)) files[name] = b.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return wanted.map((n) => (must(files[n], `${n} is missing from the archive`), files[n]));
}

/** Reads the small numbers of the protobuf and LevelDB formats. */
class Reader {
  constructor(b) {
    this.b = b;
    this.at = 0;
  }
  varint() {
    let v = 0;
    for (let m = 1; ; m *= 128) {
      const x = this.b[this.at++];
      v += (x & 127) * m;
      if (x < 128) return v;
    }
  }
  bytes(n) {
    this.at += n;
    return this.b.subarray(this.at - n, this.at);
  }
}
/** Protobuf fields as [number, value]. */
function fields(b) {
  const r = new Reader(b);
  const list = [];
  while (r.at < b.length) {
    const tag = r.varint();
    const kind = tag % 8;
    list.push([Math.floor(tag / 8), kind === 0 ? r.varint() : r.bytes(kind === 2 ? r.varint() : kind === 5 ? 4 : 8)]);
  }
  return list;
}
/** One block of a LevelDB table: keys share their beginnings. */
function block(b, offset, size) {
  must(b[offset + size] === 0, "The index is compressed, which this script does not expect");
  const r = new Reader(b.subarray(offset, offset + size));
  const end = size - 4 - 4 * r.b.readUInt32LE(size - 4);
  const list = [];
  let key = Buffer.alloc(0);
  while (r.at < end) {
    const [shared, rest, length] = [r.varint(), r.varint(), r.varint()];
    key = Buffer.concat([key.subarray(0, shared), r.bytes(rest)]);
    list.push([key.toString("latin1"), r.bytes(length)]);
  }
  return list;
}
/** Finds tensors in a TensorFlow checkpoint. */
function checkpoint(index, data) {
  const foot = new Reader(index.subarray(index.length - 48));
  foot.varint();
  foot.varint();
  const where = {};
  for (const [, handle] of block(index, foot.varint(), foot.varint())) {
    const h = new Reader(handle);
    for (const [key, entry] of block(index, h.varint(), h.varint())) {
      const f = Object.fromEntries(fields(entry));
      if (!key || f[1] !== 1) continue;
      const shape = fields(f[2]).map(([, dim]) => Object.fromEntries(fields(dim))[1]);
      where[key] = { shape, from: f[4] ?? 0, size: f[5] };
    }
  }
  return (key) => {
    const t = where[key];
    must(t, `The checkpoint has no ${key}`);
    const b = data.subarray(t.from, t.from + t.size);
    return { shape: t.shape, values: new Float32Array(new Uint8Array(b).buffer) };
  };
}

/** (h, w, a, b) to (b, a, h, w): how TensorFlow and ONNX keep kernels. */
function kernel({ shape: [h, w, a, b], values }) {
  const to = new Float32Array(values.length);
  let i = 0;
  for (let q = 0; q < b; q++)
    for (let p = 0; p < a; p++)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) to[i++] = values[((y * w + x) * a + p) * b + q];
  return { shape: [b, a, h, w], values: to };
}
/** 32-bit to 16-bit floats, rounding halves to even. */
function half(values) {
  const bits = new Uint32Array(values.buffer, values.byteOffset, values.length);
  const b = Buffer.alloc(values.length * 2);
  for (let i = 0; i < bits.length; i++) {
    const v = bits[i];
    const sign = (v >>> 16) & 0x8000;
    const e = ((v >>> 23) & 255) - 112;
    let m = v & 0x7fffff;
    let r = 0;
    must(e < 31, "A weight is too large for 16 bits");
    if (e >= -10) {
      let drop = 13;
      if (e <= 0) {
        m |= 0x800000;
        drop = 14 - e;
      }
      r = (Math.max(e, 0) << 10) + (m >>> drop);
      const left = m & ((1 << drop) - 1);
      const middle = 1 << (drop - 1);
      if (left > middle || (left === middle && r & 1)) r++;
    }
    b.writeUInt16LE(sign | r, i * 2);
  }
  return b;
}

// Just enough protobuf to write an ONNX file, fields in ascending order.
const varint = (v) => {
  const b = [];
  for (; v > 127; v = Math.floor(v / 128)) b.push((v % 128) | 128);
  return Buffer.from([...b, v]);
};
const num = (f, v) => Buffer.concat([varint(f * 8), varint(v)]);
const real = (f, v) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return Buffer.concat([varint(f * 8 + 5), b]);
};
const len = (f, v) => {
  const b = Buffer.isBuffer(v) ? v : Buffer.from(v);
  return Buffer.concat([varint(f * 8 + 2), varint(b.length), b]);
};
const FLOAT = 1;
const FLOAT16 = 10;
const attribute = (name, v) => {
  if (Array.isArray(v)) return len(5, Buffer.concat([len(1, name), ...v.map((x) => num(8, x)), num(20, 7)]));
  if (name === "epsilon" || name === "alpha") return len(5, Buffer.concat([len(1, name), real(2, v), num(20, 1)]));
  return len(5, Buffer.concat([len(1, name), num(3, v), num(20, 2)]));
};
const tensor = (name, shape, type, raw) => Buffer.concat([...shape.map((d) => num(1, d)), num(2, type), len(8, name), len(9, raw)]);
const value = (name, shape) => {
  const dims = Buffer.concat(shape.map((d) => len(1, num(1, d))));
  return Buffer.concat([len(1, name), len(2, len(1, Buffer.concat([num(1, FLOAT), len(2, dims)])))]);
};

function build(get) {
  const nodes = [];
  const weights = [];
  const node = (op, inputs, output, attributes = {}) => {
    const a = Object.keys(attributes).sort().map((k) => attribute(k, attributes[k]));
    nodes.push(Buffer.concat([...inputs.map((i) => len(1, i)), len(2, output), len(4, op), ...a]));
    return output;
  };
  const nth = (kind, i) => (i ? `${kind}_${i}` : kind);
  // Stored in 16 bits, widened once when the model loads.
  const weight = (key, t) => {
    weights.push(tensor(`${key}_h`, t.shape, FLOAT16, half(t.values)));
    return node("Cast", [`${key}_h`], key, { to: FLOAT });
  };
  const layer = (op, kind, i, x, output, attributes) => {
    const n = nth(kind, i);
    const w = weight(`${n}_w`, kernel(get(`${n}/kernel`)));
    return node(op, [x, w, weight(`${n}_b`, get(`${n}/bias`))], output, attributes);
  };
  const norm = (i, x, output) => {
    const n = nth("batch_normalization", i);
    // Kept at full precision: tiny, and the variances span many decades.
    const p = ["gamma", "beta", "moving_mean", "moving_variance"].map((k) => {
      const t = get(`${n}/${k}`);
      weights.push(tensor(`${n}_${k}`, t.shape, FLOAT, Buffer.from(t.values.buffer)));
      return `${n}_${k}`;
    });
    return node("BatchNormalization", [x, ...p], output, { epsilon: 1e-3 });
  };
  const elu = (x, output) => node("Elu", [x], output, { alpha: 1 });
  const step = { strides: [2, 2], kernel_shape: [5, 5], pads: [1, 1, 2, 2] };
  const stems = ["vocals", "drums", "bass", "other"];
  stems.forEach((stem, s) => {
    const skips = [];
    let x = "mix";
    for (let k = 0; k < 6; k++) {
      skips.push(layer("Conv", "conv2d", s * 7 + k, x, `${stem}_c${k}`, step));
      const y = norm(s * 12 + k, skips[k], `${stem}_n${k}`);
      if (k < 5) x = elu(y, `${stem}_e${k}`);
    }
    x = skips[5];
    for (let k = 0; k < 6; k++) {
      const y = elu(layer("ConvTranspose", "conv2d_transpose", s * 6 + k, x, `${stem}_u${k}`, step), `${stem}_ue${k}`);
      x = norm(s * 12 + 6 + k, y, `${stem}_un${k}`);
      if (k < 5) x = node("Concat", [skips[4 - k], x], `${stem}_m${k}`, { axis: 1 });
    }
    const last = { dilations: [2, 2], kernel_shape: [4, 4], pads: [3, 3, 3, 3] };
    const y = layer("Conv", "conv2d", s * 7 + 6, x, `${stem}_l`, last);
    node("Mul", [node("Sigmoid", [y], `${stem}_s`), "mix"], stem);
  });
  const shape = [1, 2, 512, 1536];
  const graph = Buffer.concat([
    ...nodes.map((n) => len(1, n)),
    len(2, "spleeter-4stems"),
    ...weights.map((w) => len(5, w)),
    len(11, value("mix", shape)),
    ...stems.map((n) => len(12, value(n, shape))),
  ]);
  const about = [
    ["source", "github.com/deezer/spleeter v1.4.0 4stems.tar.gz"],
    ["license", "MIT, Copyright (c) 2019-present, Deezer SA."],
  ];
  return Buffer.concat([
    num(1, 8),
    len(2, "shedloop"),
    len(7, graph),
    len(8, Buffer.concat([len(1, ""), num(2, 17)])),
    ...about.map(([k, v]) => len(14, Buffer.concat([len(1, k), len(2, v)]))),
  ]);
}

if (existsSync(out) && sha(readFileSync(out)) === MODEL) {
  console.log("The separation model is ready.");
} else {
  let packed;
  if (process.argv[2]) packed = readFileSync(process.argv[2]);
  else {
    console.log(`Downloading ${URL} (146 MB)`);
    const r = await fetch(URL);
    must(r.ok, `The download failed: ${r.status} ${r.statusText}`);
    packed = Buffer.from(await r.arrayBuffer());
  }
  must(sha(packed) === ARCHIVE, "The downloaded weights do not match their known hash. Nothing was written.");
  const [index, data] = untar(gunzipSync(packed), ["model.index", "model.data-00000-of-00001"]);
  const model = build(checkpoint(index, data));
  if (process.env.MODEL_TRY) writeFileSync(process.env.MODEL_TRY, model);
  must(sha(model) === MODEL, `The model came out different: ${sha(model)}`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(`${out}.part`, model);
  renameSync(`${out}.part`, out);
  console.log(`Wrote ${out}`);
}
