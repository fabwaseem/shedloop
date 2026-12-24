// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
/** Which system the page runs on. Known before the first paint, so nothing jumps. */
const agent = navigator.userAgent;
export const mac = /Macintosh/.test(agent);
export const windows = /Windows/.test(agent);
