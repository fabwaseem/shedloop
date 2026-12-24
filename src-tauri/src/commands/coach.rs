// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
use super::State;
use crate::app::coach::{Learning, Overview, Wish, part_of};
use crate::app::lock;
use crate::error::{AppError, Result};

/// Passages, progress and what to practise next.
#[tauri::command(async)]
pub fn get_coach(app: State, id: &str, part: &str) -> Result<Overview> {
    app.coach_overview(id, part)
}

/// Every song in progress, the ones to check today first.
#[tauri::command(async)]
pub fn get_learning(app: State) -> Result<Vec<Learning>> {
    app.learning()
}

#[tauri::command(async)]
pub fn set_coach_goal(app: State, id: &str, part: &str, goal: f64) -> Result<()> {
    part_of(part)?;
    app.stop_coach();
    app.db.set_goal(id, part, goal)
}

#[tauri::command(async)]
pub fn start_coach(app: State, wish: Wish) -> Result<()> {
    app.start_coach(wish)
}

#[tauri::command(async)]
pub fn stop_coach(app: State) {
    app.stop_coach();
}

/// The player's own verdict on the last time through.
#[tauri::command(async)]
pub fn mark_coach(app: State, clean: bool) {
    if let Some(c) = lock(&app.coach).as_ref() {
        c.mark(clean);
    }
}

/// Skips the demonstration, or goes on to the next step.
#[tauri::command(async)]
pub fn next_coach(app: State) {
    if let Some(c) = lock(&app.coach).as_ref() {
        c.go_on();
    }
}

/// The player chose another speed. The current stretch starts again with it.
#[tauri::command(async)]
pub fn coach_speed(app: State, speed: f64) -> Result<()> {
    if !(0.25..=2.0).contains(&speed) {
        return Err(AppError::invalid("Speed goes from 25% to 200%."));
    }
    if let Some(c) = lock(&app.coach).as_ref() {
        c.speed(speed);
    }
    Ok(())
}

/// Forgets the progress of one part.
#[tauri::command(async)]
pub fn clear_coach(app: State, id: &str, part: &str) -> Result<()> {
    app.stop_coach();
    app.db.clear_attempts(id, part)
}
