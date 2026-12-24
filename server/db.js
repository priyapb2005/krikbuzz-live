import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('fan', 'admin')) DEFAULT 'fan',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      short_title TEXT NOT NULL,
      format TEXT NOT NULL,
      venue TEXT NOT NULL,
      overs_per_innings INTEGER NOT NULL,
      team_home_json TEXT NOT NULL,
      team_away_json TEXT NOT NULL,
      toss_text TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('upcoming', 'live', 'innings_break', 'completed')) DEFAULT 'live',
      current_innings INTEGER NOT NULL DEFAULT 1,
      loop_number INTEGER NOT NULL DEFAULT 1,
      last_seq INTEGER NOT NULL DEFAULT 0,
      target INTEGER,
      result_text TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      loop_number INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL CHECK(innings IN (1, 2)),
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      is_legal INTEGER NOT NULL CHECK(is_legal IN (0, 1)),
      runs_off_bat INTEGER NOT NULL DEFAULT 0,
      extras INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      total_runs INTEGER NOT NULL,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      dismissed_batter TEXT,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      event_label TEXT NOT NULL,
      commentary TEXT,
      commentary_provider TEXT,
      score_runs INTEGER NOT NULL,
      score_wickets INTEGER NOT NULL,
      score_overs TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      UNIQUE(match_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq
      ON balls(match_id, seq ASC);
    CREATE INDEX IF NOT EXISTS idx_balls_match_loop_innings
      ON balls(match_id, loop_number, innings, seq ASC);

    CREATE TABLE IF NOT EXISTS predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      loop_number INTEGER NOT NULL DEFAULT 1,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      innings INTEGER NOT NULL CHECK(innings IN (1, 2)),
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
      actual_runs INTEGER,
      actual_bucket TEXT,
      points_awarded INTEGER,
      status TEXT NOT NULL CHECK(status IN ('pending', 'scored')) DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      scored_at INTEGER,
      UNIQUE(match_id, loop_number, user_id, innings, over_num)
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_match_lookup
      ON predictions(match_id, loop_number, innings, over_num);
    CREATE INDEX IF NOT EXISTS idx_predictions_user
      ON predictions(match_id, user_id);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_time
      ON chat_messages(match_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      loop_number INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL CHECK(innings IN (1, 2)),
      headline TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      provider TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(match_id, loop_number, innings)
    );
  `);
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function formatBallRow(row) {
  if (!row) return null;
  return {
    type: 'ball',
    id: row.id,
    matchId: row.match_id,
    seq: row.seq,
    loopNumber: row.loop_number,
    innings: row.innings,
    over: row.over_num,
    ballInOver: row.ball_in_over,
    overBallLabel: `${row.over_num - 1}.${row.ball_in_over}`,
    isLegal: Boolean(row.is_legal),
    runsOffBat: row.runs_off_bat,
    extras: row.extras,
    extraType: row.extra_type || null,
    totalRuns: row.total_runs,
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type || null,
    dismissedBatter: row.dismissed_batter || null,
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    eventLabel: row.event_label,
    commentary: row.commentary || null,
    commentaryProvider: row.commentary_provider || null,
    scoreRuns: row.score_runs,
    scoreWickets: row.score_wickets,
    scoreOvers: row.score_overs,
    timestamp: row.timestamp,
  };
}

export function formatInningsSummaryRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    matchId: row.match_id,
    loopNumber: row.loop_number,
    innings: row.innings,
    headline: row.headline,
    highlights: JSON.parse(row.highlights_json),
    provider: row.provider,
    createdAt: row.created_at,
  };
}
