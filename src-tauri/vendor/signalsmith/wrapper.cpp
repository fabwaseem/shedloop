// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
// A small C interface to Signalsmith Stretch (MIT). Written for Shedloop.
#include "signalsmith-stretch.h"

using Stretch = signalsmith::stretch::SignalsmithStretch<float>;

extern "C" {
// A fixed seed, so the same song always renders the same way.
Stretch *sl_new(int channels, int block, int interval) {
	auto *s = new Stretch(1);
	s->configure(channels, block, interval);
	return s;
}
void sl_free(Stretch *s) { delete s; }
void sl_reset(Stretch *s) { s->reset(); }
int sl_input_latency(const Stretch *s) { return s->inputLatency(); }
int sl_output_latency(const Stretch *s) { return s->outputLatency(); }
void sl_seek(Stretch *s, const float *const *in, int n, double rate) { s->seek(in, n, rate); }
void sl_process(Stretch *s, const float *const *in, int n, float *const *out, int m) { s->process(in, n, out, m); }
}
