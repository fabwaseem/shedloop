// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use rusqlite::{OptionalExtension, Row, params};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use super::doc::Doc;
use super::{Db, now_ms};
use crate::core::analysis::coach::Passage;
use crate::core::coach::Attempt;
use crate::core::engine::Mix;
use crate::error::{AppError, Result};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SongRow {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub file_name: String,
    pub seconds: f64,
    pub stems: String,
    pub sample: bool,
    pub bpm: f64,
    pub key: String,
    pub added: i64,
    pub opened: Option<i64>,
    pub trashed: Option<i64>,
    /// Practised, all time.
    pub practised: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TakeSetup {
    pub start: f64,
    pub looped: Option<(f64, f64)>,
    pub mix: Mix,
    /// Milliseconds the recording arrived late by.
    pub late_ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TakeRow {
    pub id: String,
    pub song_id: String,
    pub name: String,
    pub seconds: f64,
    pub created: i64,
    pub setup: TakeSetup,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    pub id: String,
    pub song_id: String,
    pub loop_id: Option<String>,
    pub minutes: f64,
    /// Goal speed, 0.25 to 2.
    pub speed: f64,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub id: String,
    pub name: String,
    pub items: Vec<PlanItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Practice {
    pub song_id: String,
    pub title: String,
    pub loop_id: Option<String>,
    pub loop_name: Option<String>,
    pub started: i64,
    pub seconds: f64,
    pub passes: u32,
    pub speed_from: f64,
    pub speed_to: f64,
}

const SONG: &str = "SELECT id, title, artist, file_name, seconds, stems, sample, json_extract(doc, '$.analysis.bpm'), json_extract(doc, '$.analysis.key'),
  added, opened, trashed, (SELECT COALESCE(SUM(seconds), 0) FROM history h WHERE h.song_id = songs.id) FROM songs";

fn song(r: &Row) -> rusqlite::Result<SongRow> {
    Ok(SongRow {
        id: r.get(0)?,
        title: r.get(1)?,
        artist: r.get(2)?,
        file_name: r.get(3)?,
        seconds: r.get(4)?,
        stems: r.get(5)?,
        sample: r.get(6)?,
        bpm: r.get::<_, Option<f64>>(7)?.unwrap_or(0.0),
        key: r.get::<_, Option<String>>(8)?.unwrap_or_default(),
        added: r.get(9)?,
        opened: r.get(10)?,
        trashed: r.get(11)?,
        practised: r.get(12)?,
    })
}

fn title_ok(s: &str) -> Result<String> {
    let s = s.trim();
    if s.chars().count() > 300 {
        return Err(AppError::invalid("That name is too long."));
    }
    Ok(s.to_string())
}

/// One part of one song that is being learned.
pub struct Coached {
    pub song: String,
    pub title: String,
    pub part: String,
    pub goal: f64,
    pub passages: Vec<Passage>,
}

impl Db {
    pub fn setting<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let v: Option<String> = self.lock().query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional()?;
        Ok(v.and_then(|v| serde_json::from_str(&v).ok()))
    }

    pub fn set_setting(&self, key: &str, value: &impl Serialize) -> Result<()> {
        self.lock().execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![key, serde_json::to_string(value)?],
        )?;
        Ok(())
    }

    pub fn songs(&self) -> Result<Vec<SongRow>> {
        let c = self.lock();
        let mut q = c.prepare(&format!("{SONG} ORDER BY title COLLATE NOCASE, added"))?;
        Ok(q.query_map([], song)?.collect::<rusqlite::Result<_>>()?)
    }

    pub fn song(&self, id: &str) -> Result<SongRow> {
        self.lock().query_row(&format!("{SONG} WHERE id = ?1"), [id], song).optional()?.ok_or_else(|| AppError::not_found("song"))
    }

    pub fn add_song(&self, s: &SongRow, doc: &Doc) -> Result<()> {
        self.lock().execute(
            "INSERT INTO songs (id, title, artist, file_name, seconds, stems, sample, doc, mix, added) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![s.id, s.title, s.artist, s.file_name, s.seconds, s.stems, s.sample, serde_json::to_string(doc)?, serde_json::to_string(&Mix::default())?, s.added],
        )?;
        Ok(())
    }

    pub fn rename_song(&self, id: &str, title: &str, artist: &str) -> Result<()> {
        let title = title_ok(title)?;
        if title.is_empty() {
            return Err(AppError::invalid("A song needs a title."));
        }
        self.lock().execute("UPDATE songs SET title = ?2, artist = ?3 WHERE id = ?1", params![id, title, title_ok(artist)?])?;
        Ok(())
    }

    pub fn set_stems(&self, id: &str, stems: &str) -> Result<()> {
        self.lock().execute("UPDATE songs SET stems = ?2 WHERE id = ?1", params![id, stems])?;
        Ok(())
    }

    pub fn trash(&self, id: &str, on: bool) -> Result<()> {
        self.lock().execute("UPDATE songs SET trashed = ?2 WHERE id = ?1", params![id, on.then(now_ms)])?;
        Ok(())
    }

    pub fn delete_song(&self, id: &str) -> Result<()> {
        self.lock().execute("DELETE FROM songs WHERE id = ?1 AND trashed IS NOT NULL", [id])?;
        Ok(())
    }

    pub fn touch(&self, id: &str) -> Result<()> {
        self.lock().execute("UPDATE songs SET opened = ?2 WHERE id = ?1", params![id, now_ms()])?;
        Ok(())
    }

    pub fn doc(&self, id: &str) -> Result<Doc> {
        let s: Option<String> = self.lock().query_row("SELECT doc FROM songs WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        Ok(serde_json::from_str(&s.ok_or_else(|| AppError::not_found("song"))?)?)
    }

    pub fn set_doc(&self, id: &str, doc: &Doc) -> Result<()> {
        self.lock().execute("UPDATE songs SET doc = ?2 WHERE id = ?1", params![id, serde_json::to_string(doc)?])?;
        Ok(())
    }

    pub fn mix(&self, id: &str) -> Result<Mix> {
        let s: String = self.lock().query_row("SELECT mix FROM songs WHERE id = ?1", [id], |r| r.get(0))?;
        Ok(serde_json::from_str::<Mix>(&s).unwrap_or_default().cleaned())
    }

    pub fn set_mix(&self, id: &str, mix: &Mix) -> Result<()> {
        self.lock().execute("UPDATE songs SET mix = ?2 WHERE id = ?1", params![id, serde_json::to_string(mix)?])?;
        Ok(())
    }

    pub fn takes(&self, song: &str) -> Result<Vec<TakeRow>> {
        let c = self.lock();
        let mut q = c.prepare("SELECT id, song_id, name, seconds, created, setup FROM takes WHERE song_id = ?1 ORDER BY created DESC")?;
        let rows = q.query_map([song], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get::<_, String>(5)?)))?;
        let mut out = Vec::new();
        for r in rows {
            let (id, song_id, name, seconds, created, setup) = r?;
            out.push(TakeRow { id, song_id, name, seconds, created, setup: serde_json::from_str(&setup)? });
        }
        Ok(out)
    }

    pub fn take(&self, id: &str) -> Result<TakeRow> {
        let song: Option<String> = self.lock().query_row("SELECT song_id FROM takes WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        let all = self.takes(&song.ok_or_else(|| AppError::not_found("take"))?)?;
        all.into_iter().find(|t| t.id == id).ok_or_else(|| AppError::not_found("take"))
    }

    pub fn save_take(&self, t: &TakeRow) -> Result<()> {
        self.lock().execute(
            "INSERT INTO takes (id, song_id, name, seconds, created, setup) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT (id) DO UPDATE SET name = excluded.name, setup = excluded.setup",
            params![t.id, t.song_id, title_ok(&t.name)?, t.seconds, t.created, serde_json::to_string(&t.setup)?],
        )?;
        Ok(())
    }

    pub fn delete_take(&self, id: &str) -> Result<()> {
        self.lock().execute("DELETE FROM takes WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn plans(&self) -> Result<Vec<Plan>> {
        let c = self.lock();
        let mut q = c.prepare("SELECT doc FROM plans ORDER BY position")?;
        let rows = q.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
    }

    /// Replaces the whole list, which keeps order and undo simple.
    pub fn set_plans(&self, plans: &[Plan]) -> Result<()> {
        if plans.len() > 200 || plans.iter().any(|p| p.items.len() > 200) {
            return Err(AppError::invalid("That is more than a practice plan can hold."));
        }
        for i in plans.iter().flat_map(|p| &p.items) {
            if !(i.minutes.is_finite() && (0.5..=240.0).contains(&i.minutes) && i.speed.is_finite() && (0.25..=2.0).contains(&i.speed)) {
                return Err(AppError::invalid("Minutes go from 0.5 to 240 and speed from 25% to 200%."));
            }
        }
        let mut c = self.lock();
        let tx = c.transaction()?;
        tx.execute("DELETE FROM plans", [])?;
        for (i, p) in plans.iter().enumerate() {
            title_ok(&p.name)?;
            tx.execute("INSERT INTO plans (id, position, doc) VALUES (?1, ?2, ?3)", params![p.id, i as i64, serde_json::to_string(p)?])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn add_practice(&self, p: &Practice) -> Result<()> {
        self.lock().execute(
            "INSERT INTO history (song_id, title, loop_id, loop_name, started, seconds, passes, speed_from, speed_to) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![p.song_id, p.title, p.loop_id, p.loop_name, p.started, p.seconds, p.passes, p.speed_from, p.speed_to],
        )?;
        Ok(())
    }

    pub fn history(&self, since: i64) -> Result<Vec<Practice>> {
        let c = self.lock();
        let mut q = c.prepare("SELECT song_id, title, loop_id, loop_name, started, seconds, passes, speed_from, speed_to FROM history WHERE started >= ?1 ORDER BY started DESC")?;
        let rows = q.query_map([since], |r| {
            Ok(Practice {
                song_id: r.get(0)?,
                title: r.get(1)?,
                loop_id: r.get(2)?,
                loop_name: r.get(3)?,
                started: r.get(4)?,
                seconds: r.get(5)?,
                passes: r.get(6)?,
                speed_from: r.get(7)?,
                speed_to: r.get(8)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Goal speed and passages of a part, if they were measured from `source`.
    pub fn coach(&self, song: &str, part: &str, source: &str) -> Result<(f64, Option<Vec<Passage>>)> {
        let row: Option<(f64, String, String)> = self
            .lock()
            .query_row("SELECT goal, measured_from, passages FROM coach WHERE song_id = ?1 AND part = ?2", [song, part], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()?;
        let Some((goal, from, passages)) = row else { return Ok((1.0, None)) };
        Ok((goal, if from == source { serde_json::from_str(&passages).ok() } else { None }))
    }

    pub fn set_passages(&self, song: &str, part: &str, source: &str, passages: &[Passage]) -> Result<()> {
        self.lock().execute(
            "INSERT INTO coach (song_id, part, measured_from, passages) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (song_id, part) DO UPDATE SET measured_from = excluded.measured_from, passages = excluded.passages",
            params![song, part, source, serde_json::to_string(passages)?],
        )?;
        Ok(())
    }

    pub fn set_goal(&self, song: &str, part: &str, goal: f64) -> Result<()> {
        if !(0.4..=2.0).contains(&goal) {
            return Err(AppError::invalid("A goal goes from 40% to 200%."));
        }
        self.lock().execute(
            "INSERT INTO coach (song_id, part, goal) VALUES (?1, ?2, ?3) ON CONFLICT (song_id, part) DO UPDATE SET goal = excluded.goal",
            params![song, part, goal],
        )?;
        Ok(())
    }

    /// Oldest first.
    pub fn attempts(&self, song: &str, part: &str) -> Result<Vec<Attempt>> {
        let c = self.lock();
        let mut q = c.prepare("SELECT doc FROM attempts WHERE song_id = ?1 AND part = ?2 ORDER BY at, rowid")?;
        let rows = q.query_map([song, part], |r| r.get::<_, String>(0))?;
        rows.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
    }

    /// Every part practised with the coach, the latest first. Songs in the bin stay out.
    pub fn coached(&self) -> Result<Vec<Coached>> {
        let c = self.lock();
        let mut q = c.prepare(
            "SELECT c.song_id, s.title, c.part, c.goal, c.passages FROM coach c JOIN songs s ON s.id = c.song_id
             JOIN (SELECT song_id, part, MAX(at) AS last FROM attempts GROUP BY song_id, part) a ON a.song_id = c.song_id AND a.part = c.part
             WHERE s.trashed IS NULL ORDER BY a.last DESC",
        )?;
        let rows = q.query_map([], |r| {
            let p: String = r.get(4)?;
            Ok(Coached { song: r.get(0)?, title: r.get(1)?, part: r.get(2)?, goal: r.get(3)?, passages: serde_json::from_str(&p).unwrap_or_default() })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn save_attempt(&self, song: &str, part: &str, a: &Attempt) -> Result<()> {
        self.lock().execute(
            "INSERT INTO attempts (id, song_id, part, at, doc) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc",
            params![a.id, song, part, a.at, serde_json::to_string(a)?],
        )?;
        Ok(())
    }

    /// Forgets what was learned about one part.
    pub fn clear_attempts(&self, song: &str, part: &str) -> Result<()> {
        self.lock().execute("DELETE FROM attempts WHERE song_id = ?1 AND part = ?2", [song, part])?;
        Ok(())
    }

    pub fn clear_history(&self) -> Result<()> {
        self.lock().execute("DELETE FROM history", [])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::new_id;

    fn row(title: &str) -> SongRow {
        SongRow {
            id: new_id(),
            title: title.into(),
            artist: String::new(),
            file_name: String::new(),
            seconds: 60.0,
            stems: "none".into(),
            sample: false,
            bpm: 0.0,
            key: String::new(),
            added: now_ms(),
            opened: None,
            trashed: None,
            practised: 0.0,
        }
    }

    #[test]
    fn songs_keep_their_document_and_practice_outlives_them() {
        let db = Db::memory();
        let s = row("Étude, 'no. 1'");
        let mut doc = Doc::default();
        doc.analysis.bpm = 96.0;
        doc.analysis.key = "G major".into();
        db.add_song(&s, &doc).unwrap();
        let got = &db.songs().unwrap()[0];
        assert_eq!((got.title.as_str(), got.bpm, got.key.as_str()), ("Étude, 'no. 1'", 96.0, "G major"));
        assert_eq!(db.doc(&s.id).unwrap(), doc);
        let p = Practice { song_id: s.id.clone(), title: s.title.clone(), loop_id: None, loop_name: None, started: 5, seconds: 30.0, passes: 0, speed_from: 1.0, speed_to: 1.0 };
        db.add_practice(&p).unwrap();
        assert_eq!(db.song(&s.id).unwrap().practised, 30.0);
        db.delete_song(&s.id).unwrap();
        assert!(db.song(&s.id).is_ok(), "only from the bin");
        db.trash(&s.id, true).unwrap();
        db.delete_song(&s.id).unwrap();
        assert_eq!(db.song(&s.id).unwrap_err().code, "not_found");
        assert_eq!(db.history(0).unwrap().len(), 1);
    }

    #[test]
    fn coach_progress_is_kept_per_part_and_goes_with_the_song() {
        let db = Db::memory();
        let s = row("Song");
        db.add_song(&s, &Doc::default()).unwrap();
        let p = Passage { start: 0.0, end: 8.0, load: 0.4, why: None, rest: false, same_as: None };
        db.set_passages(&s.id, "bass", "v1", std::slice::from_ref(&p)).unwrap();
        db.set_goal(&s.id, "bass", 0.9).unwrap();
        assert!(db.set_goal(&s.id, "bass", 9.0).is_err());
        assert_eq!(db.coach(&s.id, "bass", "v1").unwrap(), (0.9, Some(vec![p])));
        assert_eq!(db.coach(&s.id, "bass", "v2").unwrap(), (0.9, None), "new stems are measured again");
        assert!(db.coached().unwrap().is_empty(), "nothing played yet");
        let mut a = Attempt { id: new_id(), start: 0.0, end: 8.0, speed: 0.6, clean: false, score: None, bars: vec![], at: 7 };
        db.save_attempt(&s.id, "bass", &a).unwrap();
        a.clean = true;
        db.save_attempt(&s.id, "bass", &a).unwrap();
        assert_eq!(db.attempts(&s.id, "bass").unwrap(), [a], "a corrected verdict replaces the old one");
        assert!(db.attempts(&s.id, "drums").unwrap().is_empty());
        assert_eq!(db.coached().unwrap().len(), 1);
        db.trash(&s.id, true).unwrap();
        assert!(db.coached().unwrap().is_empty());
        db.delete_song(&s.id).unwrap();
        assert!(db.attempts(&s.id, "bass").unwrap().is_empty());
    }

    #[test]
    fn plans_keep_their_order_and_refuse_nonsense() {
        let db = Db::memory();
        let plan = |name: &str, minutes| Plan {
            id: new_id(),
            name: name.into(),
            items: vec![PlanItem { id: new_id(), song_id: new_id(), loop_id: None, minutes, speed: 0.8, note: String::new() }],
        };
        db.set_plans(&[plan("B", 5.0), plan("A", 10.0)]).unwrap();
        assert_eq!(db.plans().unwrap().iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["B", "A"]);
        assert!(db.set_plans(&[plan("C", f64::NAN)]).is_err());
        assert_eq!(db.plans().unwrap().len(), 2, "a refused save changes nothing");
    }
}
