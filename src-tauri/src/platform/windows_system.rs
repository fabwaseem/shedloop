// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use std::path::Path;

use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_HIGHEST};
use windows::core::HSTRING;

/// Bytes free for this user on the disk that holds `path`.
pub fn free_space(path: &Path) -> Option<u64> {
    let mut free = 0u64;
    // SAFETY: the out-pointer is valid and the string is null-terminated.
    unsafe { GetDiskFreeSpaceExW(&HSTRING::from(path.as_os_str()), Some(&mut free), None, None) }.ok()?;
    Some(free)
}

/// Playback goes first when the computer is busy.
pub fn raise_thread() {
    // SAFETY: changes only the calling thread.
    let _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST) };
}
