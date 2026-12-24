CREATE TABLE songs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL DEFAULT '',
  seconds REAL NOT NULL,
  -- none, separated or original (the sample was made from its parts)
  stems TEXT NOT NULL DEFAULT 'none',
  sample INTEGER NOT NULL DEFAULT 0,
  -- Loops, sections, notes, beats, key and chords, as one document
  doc TEXT NOT NULL,
  -- Speed, pitch and mixer
  mix TEXT NOT NULL,
  added INTEGER NOT NULL,
  opened INTEGER,
  trashed INTEGER
) STRICT;

CREATE TABLE takes (
  id TEXT PRIMARY KEY,
  song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  seconds REAL NOT NULL,
  created INTEGER NOT NULL,
  -- How the song played while recording: start, loop and mix
  setup TEXT NOT NULL
) STRICT;

CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  doc TEXT NOT NULL
) STRICT;

-- Not tied to songs by a key: practice done stays done when a song is deleted.
CREATE TABLE history (
  id INTEGER PRIMARY KEY,
  song_id TEXT NOT NULL,
  title TEXT NOT NULL,
  loop_id TEXT,
  loop_name TEXT,
  started INTEGER NOT NULL,
  seconds REAL NOT NULL,
  passes INTEGER NOT NULL,
  speed_from REAL NOT NULL,
  speed_to REAL NOT NULL
) STRICT;
CREATE INDEX history_started ON history(started);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

-- One row for each part of a song that is being learned.
CREATE TABLE coach (
  song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  part TEXT NOT NULL,
  -- Goal speed, 1 is the speed of the recording
  goal REAL NOT NULL DEFAULT 1,
  -- What the passages were measured from, and the passages
  measured_from TEXT NOT NULL DEFAULT '',
  passages TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (song_id, part)
) STRICT;

-- Every time through a passage.
CREATE TABLE attempts (
  id TEXT PRIMARY KEY,
  song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  part TEXT NOT NULL,
  at INTEGER NOT NULL,
  doc TEXT NOT NULL
) STRICT;
CREATE INDEX attempts_part ON attempts(song_id, part, at);
