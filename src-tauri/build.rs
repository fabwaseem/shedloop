// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
fn main() {
    println!("cargo:rerun-if-changed=app.manifest");
    println!("cargo:rerun-if-changed=vendor/signalsmith");
    let mut c = cc::Build::new();
    c.file("vendor/signalsmith/wrapper.cpp").include("vendor/signalsmith").cpp(true).std("c++17").define("NDEBUG", None);
    // Optimised in debug builds too: it runs while music plays.
    c.opt_level(2);
    c.compile("signalsmith");
    let windows = tauri_build::WindowsAttributes::new().app_manifest(include_str!("app.manifest"));
    if let Err(e) = tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)) {
        println!("cargo:warning={e:#}");
        std::process::exit(1);
    }
}
