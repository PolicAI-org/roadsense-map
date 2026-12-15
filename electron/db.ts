import Database from 'better-sqlite3';

const db = new Database('roadsense.db');

db.pragma('foreign_keys = ON')

db.exec(`
  CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name TEXT NOT NULL,
    title TEXT NOT NULL,
    stored_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    min_lat REAL,
    max_lat REAL,
    min_lon REAL,
    max_lon REAL,
    section_name TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS section_coordinates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lat REAL,
    lon REAL,
    section_id INTEGER,
    FOREIGN KEY (section_id) REFERENCES sections(id) 
  );

  CREATE TABLE IF NOT EXISTS coordinates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lat REAL,
    lon REAL,
    quality INTEGER,
    file_id INTEGER NOT NULL,
    section_id INTEGER,
    FOREIGN KEY (file_id) REFERENCES files(id),
    FOREIGN KEY (section_id) REFERENCES sections(id) 
  );

  CREATE TABLE IF NOT EXISTS packets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id INTEGER NOT NULL,
    unix_ts_ms INTEGER NOT NULL,
    rel_ts_ms INTEGER NOT NULL,
    packet_counter INTEGER NOT NULL,
    sensor TEXT NOT NULL CHECK (sensor IN ('gyro', 'mag', 'accel')),
    x REAL,
    y REAL,
    z REAL,
    lat REAL,
    lon REAL,
    speed_ms REAL,
    gps_accuracy REAL,
    is_stale INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_packets_file_id ON packets(file_id);
`);

try { 
  db.exec('ALTER TABLE coordinates ADD COLUMN ts INTEGER') 
} catch {
  console.error("Unable to update database to new format. Database is most likely already up to date.")
}

export default db;