# The separation model and its licence

Shedloop ships Deezer's Spleeter 4-stem model, converted to ONNX with 16-bit weights. Checked on 24 December 2026 against the original
sources. This is a careful reading, not legal advice.

## Spleeter

| Question | Finding | Source |
|---|---|---|
| Code | MIT, "Copyright (c) 2019-present, Deezer SA." | [`LICENSE`](https://github.com/deezer/spleeter/blob/master/LICENSE) |
| Weights | The authors' paper says that source code and pre-trained models are both distributed under a MIT license. | [`paper.md`](https://github.com/deezer/spleeter/blob/master/paper.md), published as [JOSS 5(50), 2154](https://doi.org/10.21105/joss.02154) |
| File | `4stems.tar.gz` from release v1.4.0, SHA-256 `3adb4a50ad4eb18c7c4d65fcf4cf2367a07d48408a5eb7d03cd20067429dfaa8` | [release](https://github.com/deezer/spleeter/releases/tag/v1.4.0) |

MIT works may be combined with and distributed alongside AGPL-3.0 software, as long as their notice stays. It is in
[THIRD-PARTY-NOTICES.txt](../THIRD-PARTY-NOTICES.txt) and installed with the app.

**What is not certain.** Spleeter's README mentions only the code when it names the licence, and Deezer has not answered public
questions about the weights. This document relies on the paper, which is later and more specific. Spleeter was trained on Deezer's own
catalogue; whether a model inherits rights from its training music is unsettled for every such model.

## Why not a newer model

| Model | Reason |
|---|---|
| Demucs v3, v4, htdemucs | Their author states that the weights are [not covered by the MIT licence](https://github.com/facebookresearch/demucs/issues/327) and are for scientific use |
| Open-Unmix `umxl` | CC BY-NC-SA 4.0, non-commercial |
| Open-Unmix `umxhq`, MDX-Net, SCNet, most RoFormer files | Trained on MUSDB18, whose terms are for research |

Please do not propose these as defaults unless their terms change.
