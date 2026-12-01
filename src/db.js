import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, verifyPassword } from './auth.js';
import { DEFAULT_ADMIN_PASSWORD } from './roles.js';

export function openDatabase(filePath) {
  mkdirSync(dirname(filePath), { recursive: true });
  const db = new DatabaseSync(filePath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      room INTEGER NOT NULL UNIQUE,
      floor INTEGER NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at);
    CREATE TABLE IF NOT EXISTS checkouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL,
      room INTEGER NOT NULL,
      floor INTEGER NOT NULL,
      role TEXT NOT NULL,
      check_in_at TEXT NOT NULL,
      checked_out_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_checkouts_at ON checkouts(checked_out_at);
  `);
  return db;
}

export function getSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

export function setSetting(db, key, value) {
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, String(value));
}

export function ensureAdmin(db, initialPassword) {
  let hash = getSetting(db, 'admin_password_hash');
  if (!hash) {
    hash = hashPassword(initialPassword || DEFAULT_ADMIN_PASSWORD);
    setSetting(db, 'admin_password_hash', hash);
  }
  if (getSetting(db, 'admin_password_is_default') === null) {
    setSetting(db, 'admin_password_is_default', verifyPassword(DEFAULT_ADMIN_PASSWORD, hash) ? '1' : '0');
  }
}

export function getAdminPasswordHash(db) {
  return getSetting(db, 'admin_password_hash');
}

export function setAdminPassword(db, password) {
  setSetting(db, 'admin_password_hash', hashPassword(password));
  setSetting(db, 'admin_password_is_default', '0');
}

export function adminUsesDefaultPassword(db) {
  return getSetting(db, 'admin_password_is_default') === '1';
}

export function getOrCreateTokenSecret(db) {
  const envSecret = process.env.TOKEN_SECRET;
  if (envSecret && envSecret.length >= 16) return envSecret;
  let secret = getSetting(db, 'token_secret');
  if (!secret) {
    secret = randomBytes(32).toString('hex');
    setSetting(db, 'token_secret', secret);
  }
  return secret;
}

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    nameKey: row.name_key,
    room: String(row.room),
    floor: row.floor,
    role: row.role,
    createdAt: row.created_at
  };
}

export function findUserByNameKey(db, nameKey) {
  return db.prepare('SELECT * FROM users WHERE name_key = ?').get(nameKey) || null;
}

export function findUserById(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}

export function findUserByRoom(db, room) {
  return db.prepare('SELECT * FROM users WHERE room = ?').get(room) || null;
}

export function listUsers(db) {
  return db.prepare('SELECT * FROM users ORDER BY room ASC').all().map(publicUser);
}

export function countUsers(db) {
  const row = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  return row ? Number(row.count) : 0;
}

export function createUser(db, { id, name, nameKey, password, room, floor, role, createdAt }) {
  db.prepare(`
    INSERT INTO users (id, name, name_key, password_hash, room, floor, role, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, name, nameKey, hashPassword(password), room, floor, role, createdAt);
  return publicUser(findUserById(db, id));
}

export function updateUserPassword(db, id, password) {
  const result = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), id);
  return Number(result.changes) > 0;
}

export function checkoutUser(db, id) {
  const checkedOutAt = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const user = findUserById(db, id);
    if (!user) {
      db.exec('ROLLBACK');
      return null;
    }
    db.prepare(`
      INSERT INTO checkouts (user_id, name, name_key, room, floor, role, check_in_at, checked_out_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(user.id, user.name, user.name_key, user.room, user.floor, user.role, user.created_at, checkedOutAt);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    db.exec('COMMIT');
    return {
      userId: user.id,
      name: user.name,
      nameKey: user.name_key,
      room: String(user.room),
      floor: user.floor,
      role: user.role,
      checkInAt: user.created_at,
      checkedOutAt
    };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (rollbackError) { /* ignore */ }
    throw error;
  }
}

export function listCheckouts(db, limit = 100) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 500));
  return db.prepare('SELECT * FROM checkouts ORDER BY checked_out_at DESC, id DESC LIMIT ?').all(safeLimit).map((row) => ({
    id: row.id,
    userId: row.user_id,
    name: row.name,
    nameKey: row.name_key,
    room: String(row.room),
    floor: row.floor,
    role: row.role,
    checkInAt: row.check_in_at,
    checkedOutAt: row.checked_out_at
  }));
}

export function databaseFileExists(filePath) {
  return existsSync(filePath);
}

export function closeDatabase(db) {
  try {
    db.close();
  } catch (error) {
    // Already closed.
  }
}
