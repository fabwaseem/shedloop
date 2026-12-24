#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Waseem Anjum
# Fetches what is too large for the repository. Both scripts check pinned hashes.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/model.mjs
node scripts/fixtures.mjs
