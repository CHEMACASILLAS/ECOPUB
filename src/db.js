'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS teacher_sessions(token_hash TEXT PRIMARY KEY, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rooms(
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
  status TEXT NOT NULL, config_json TEXT NOT NULL, config_locked_at TEXT, assignment_json TEXT,
  current_round INTEGER NOT NULL DEFAULT 0, round_state TEXT, results_published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT);
CREATE TABLE IF NOT EXISTS participants(
  id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL REFERENCES rooms(id), pid TEXT NOT NULL,
  token_hash TEXT NOT NULL, recovery_hash TEXT NOT NULL, seat TEXT, is_bot INTEGER NOT NULL DEFAULT 0,
  treatment TEXT, property_type TEXT, property_label TEXT, value_v INTEGER,
  joined_at TEXT NOT NULL, last_seen TEXT, excluded INTEGER NOT NULL DEFAULT 0,
  instructions_ack_at TEXT, announcement_shown_at TEXT, announcement_ack_at TEXT,
  survey_done_at TEXT, UNIQUE(room_id, pid));
CREATE INDEX IF NOT EXISTS idx_part_token ON participants(token_hash);
CREATE TABLE IF NOT EXISTS rounds(
  room_id INTEGER NOT NULL REFERENCES rooms(id), round INTEGER NOT NULL, opened_at TEXT NOT NULL, closed_at TEXT,
  base_audit_bp INTEGER NOT NULL, t3_json TEXT, PRIMARY KEY(room_id, round));
CREATE TABLE IF NOT EXISTS decisions(
  id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL, participant_id INTEGER NOT NULL REFERENCES participants(id), round INTEGER NOT NULL,
  status TEXT NOT NULL, income_gen_c INTEGER NOT NULL, income_c INTEGER, start_balance_c INTEGER NOT NULL,
  declared INTEGER, current_tax_c INTEGER, correct_tax_c INTEGER, omitted_c INTEGER, compliance REAL,
  amnesty_available INTEGER NOT NULL DEFAULT 0, amnesty_remaining INTEGER, discount_bp INTEGER,
  eligible_c INTEGER, regularize INTEGER, arrears_paid_c INTEGER, condoned_c INTEGER, fine_forgiven_c INTEGER,
  audit_prob REAL NOT NULL, audit_u REAL, audited INTEGER, audit_principal_c INTEGER, audit_fine_c INTEGER, audit_fine_unpaid_c INTEGER,
  end_balance_c INTEGER, opened_at TEXT NOT NULL, decided_at TEXT, revealed_at TEXT, dismissed_at TEXT,
  absent_at TEXT, absent_by TEXT, UNIQUE(participant_id, round));
CREATE INDEX IF NOT EXISTS idx_dec_room ON decisions(room_id, round);
CREATE TABLE IF NOT EXISTS obligations(
  id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL, participant_id INTEGER NOT NULL, origin_round INTEGER NOT NULL,
  principal_c INTEGER NOT NULL, paid_amnesty_c INTEGER NOT NULL DEFAULT 0, paid_audit_c INTEGER NOT NULL DEFAULT 0,
  condoned_c INTEGER NOT NULL DEFAULT 0, closed_round INTEGER, close_reason TEXT, UNIQUE(participant_id, origin_round));
CREATE TABLE IF NOT EXISTS movements(
  id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL, participant_id INTEGER NOT NULL, round INTEGER NOT NULL,
  origin_round INTEGER, obligation_id INTEGER, type TEXT NOT NULL, amount_c INTEGER NOT NULL, cash_effect_c INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_mov_room ON movements(room_id);
CREATE TABLE IF NOT EXISTS survey_answers(
  id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL, participant_id INTEGER NOT NULL, code TEXT NOT NULL,
  value TEXT, value_label TEXT, missing INTEGER NOT NULL, other_text TEXT, scale_points INTEGER, scale_direction TEXT,
  survey_version TEXT NOT NULL, answered_at TEXT NOT NULL, UNIQUE(participant_id, code));
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, room_id INTEGER, participant_id INTEGER, type TEXT NOT NULL, data TEXT, at TEXT NOT NULL);
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  db.tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch (_) { /* */ } throw e; }
  };
  return db;
}
module.exports = { openDb };
