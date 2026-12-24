// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
//! Taking data out, and moving it.
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};

use zip::write::SimpleFileOptions;

use super::App;
use crate::error::{AppError, Result};

pub fn file_name(s: &str) -> String {
    let clean: String = s.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { ' ' } else { c }).collect();
    let short: String = clean.trim().trim_end_matches('.').chars().take(80).collect();
    if short.trim().is_empty() { "Song".into() } else { short.trim().to_string() }
}

impl App {
    /// Everything the player made, readable without Shedloop.
    pub fn export_all(&self, dst: &Path, with_audio: bool) -> Result<()> {
        let part = dst.with_extension("zip.part");
        let r = self.write_archive(&part, with_audio).and_then(|()| Ok(std::fs::rename(&part, dst)?));
        if r.is_err() {
            let _ = std::fs::remove_file(&part);
        }
        r
    }

    fn write_archive(&self, path: &Path, with_audio: bool) -> Result<()> {
        let bad = |e: zip::result::ZipError| match e {
            zip::result::ZipError::Io(e) => AppError::from(e),
            e => {
                tracing::error!(error = %e, "zip");
                AppError::new("export", "The archive could not be created.", "Choose another folder and try again.")
            }
        };
        let mut z = zip::ZipWriter::new(File::create(path)?);
        let text = SimpleFileOptions::default();
        let sound = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored).large_file(true);
        for s in self.db.songs()? {
            let dir = format!("{} {}", file_name(&s.title), &s.id[..6]);
            let takes = self.db.takes(&s.id)?;
            let mut coach = serde_json::Map::new();
            for part in ["mix", "vocals", "drums", "bass", "other"] {
                let a = self.db.attempts(&s.id, part)?;
                if !a.is_empty() {
                    coach.insert(part.into(), serde_json::to_value(a)?);
                }
            }
            let all = serde_json::json!({ "song": s, "work": self.db.doc(&s.id)?, "mix": self.db.mix(&s.id)?, "takes": takes, "coach": coach });
            z.start_file(format!("{dir}/song.json"), text).map_err(bad)?;
            z.write_all(&serde_json::to_vec_pretty(&all)?)?;
            let from = self.song_dir(&s.id)?;
            for t in &takes {
                z.start_file(format!("{dir}/takes/{} {}.wav", file_name(&t.name), &t.id[..6]), sound).map_err(bad)?;
                std::io::copy(&mut File::open(from.join("takes").join(format!("{}.wav", t.id)))?, &mut z)?;
            }
            if with_audio {
                for f in ["song", "vocals", "drums", "bass", "other"] {
                    if let Ok(mut file) = File::open(from.join(format!("{f}.wav"))) {
                        z.start_file(format!("{dir}/{f}.wav"), sound).map_err(bad)?;
                        std::io::copy(&mut file, &mut z)?;
                    }
                }
            }
        }
        let rest = serde_json::json!({ "plans": self.db.plans()?, "history": self.db.history(0)?, "settings": self.settings()? });
        z.start_file("practice.json", text).map_err(bad)?;
        z.write_all(&serde_json::to_vec_pretty(&rest)?)?;
        z.finish().map_err(bad)?.sync_all()?;
        Ok(())
    }

    /// Copies the library. The old copy stays until the person deletes it.
    pub fn copy_library(&self, parent: &Path) -> Result<PathBuf> {
        if !self.job_views().is_empty() || super::lock(&self.recording).is_some() {
            return Err(AppError::new("busy", "Shedloop is still working on a song.", "Wait for it to finish or cancel it, then move your data."));
        }
        let dst = parent.join("Shedloop");
        if dst.exists() && std::fs::read_dir(&dst)?.next().is_some() {
            return Err(AppError::new("not_empty", "That folder already has a Shedloop folder with files in it.", "Choose another folder."));
        }
        if dst.starts_with(&self.root) {
            return Err(AppError::invalid("Choose a folder outside the current data folder."));
        }
        let need = dir_size(&self.root)?;
        if crate::platform::free_space(parent).is_some_and(|f| f < need + 200_000_000) {
            return Err(AppError::new("disk_full", format!("That disk needs {:.1} GB free for your library.", need as f64 / 1e9 + 0.2), "Free some space or choose another disk."));
        }
        std::fs::create_dir_all(&dst)?;
        self.db.copy_to(&dst.join("library.db"))?;
        copy_tree(&self.root.join("songs"), &dst.join("songs"))?;
        Ok(dst)
    }
}

pub fn dir_size(p: &Path) -> Result<u64> {
    let mut n = 0;
    for e in std::fs::read_dir(p)? {
        let e = e?;
        let m = e.metadata()?;
        n += if m.is_dir() { dir_size(&e.path())? } else { m.len() };
    }
    Ok(n)
}

fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let dst = to.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_tree(&e.path(), &dst)?;
        } else if std::fs::copy(e.path(), &dst)? != e.metadata()?.len() {
            return Err(AppError::new("copy", "A file did not copy completely.", "Your original data is unchanged. Try again."));
        }
    }
    Ok(())
}
