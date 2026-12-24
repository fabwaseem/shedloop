// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Operating-system code. Everything the app needs is behind these functions.
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows_media;
#[cfg(windows)]
mod windows_system;
#[cfg(windows)]
pub mod windows_window;
#[cfg(unix)]
pub use unix::*;
#[cfg(windows)]
pub use windows_media::*;
#[cfg(windows)]
pub use windows_system::*;

/// The page where the person can allow the microphone, if the system has one.
pub const MIC_PRIVACY: Option<&str> = if cfg!(windows) {
    Some("ms-settings:privacy-microphone")
} else if cfg!(target_os = "macos") {
    Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
} else {
    None
};

/// Real speakers and microphones are never opened by a development build or a
/// test, unless SHEDLOOP_ALLOW_DEVICES says so.
pub fn devices_allowed() -> bool {
    let set = |n| std::env::var_os(n).is_some();
    !set("SHEDLOOP_SILENT") && (!cfg!(debug_assertions) || set("SHEDLOOP_ALLOW_DEVICES"))
}
