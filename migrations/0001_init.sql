-- 旧MySQLスキーマ(db/schemas)のD1版。IDは旧環境のものをそのまま引き継ぐ。
-- 日時は 'YYYY-MM-DD HH:MM:SS[.sss]' のUTC文字列。
-- 旧DBはutf8_unicode_ciで大文字小文字を区別しないため、照合に使う列はNOCASEにする。

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  uid TEXT NOT NULL,
  screen_name TEXT NOT NULL COLLATE NOCASE,
  name TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_ban INTEGER NOT NULL DEFAULT 0,
  lock_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (provider, uid)
);

-- 旧users.auto_login_tokenの置き換え。idはCookie内トークンのSHA-256
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX index_sessions_on_user_id ON sessions (user_id);
CREATE INDEX index_sessions_on_expires_at ON sessions (expires_at);

CREATE TABLE authors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  disp_name TEXT COLLATE NOCASE,
  url TEXT,
  twitter TEXT,
  pixiv TEXT,
  nico TEXT,
  email TEXT,
  updated_by INTEGER NOT NULL,
  lock_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX index_authors_on_created_at ON authors (created_at);

CREATE TABLE wanteds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name TEXT NOT NULL COLLATE NOCASE,
  folder_name TEXT NOT NULL COLLATE NOCASE,
  extension TEXT NOT NULL COLLATE NOCASE,
  lock_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (file_name, folder_name, extension)
);
CREATE INDEX index_wanteds_on_created_at ON wanteds (created_at);

CREATE TABLE credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wanted_id INTEGER NOT NULL UNIQUE REFERENCES wanteds (id),
  name TEXT NOT NULL COLLATE NOCASE,
  distribution TEXT NOT NULL COLLATE NOCASE,
  url TEXT,
  description TEXT DEFAULT '',
  updated_by INTEGER NOT NULL,
  lock_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX index_credits_on_created_at ON credits (created_at);

CREATE TABLE authors_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  credit_id INTEGER,
  author_id INTEGER
);
CREATE INDEX index_authors_credits_on_credit_id ON authors_credits (credit_id);
CREATE INDEX index_authors_credits_on_author_id ON authors_credits (author_id);

CREATE TABLE credit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users (id),
  credit_id INTEGER REFERENCES credits (id),
  author_id INTEGER REFERENCES authors (id),
  name TEXT,
  distribution TEXT,
  url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX index_credit_logs_on_user_id ON credit_logs (user_id);
CREATE INDEX index_credit_logs_on_credit_id ON credit_logs (credit_id);
CREATE INDEX index_credit_logs_on_author_id ON credit_logs (author_id);

CREATE TABLE authors_credit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  credit_log_id INTEGER,
  author_id INTEGER
);

CREATE TABLE videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT,
  user_id INTEGER REFERENCES users (id),
  is_show INTEGER DEFAULT 1,
  lock_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX index_videos_on_user_id ON videos (user_id, is_show, id);

CREATE TABLE emms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id INTEGER,
  original_name TEXT NOT NULL,
  -- 旧版の保存ファイル名。ファイルは保存せず、登録時の引き当てキーとして使う
  save_file_name TEXT NOT NULL,
  lock_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX index_emms_on_video_id ON emms (video_id);
CREATE INDEX index_emms_on_save_file_name ON emms (save_file_name);

CREATE TABLE mmd_objects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  emm_id INTEGER NOT NULL REFERENCES emms (id),
  file_name TEXT NOT NULL COLLATE NOCASE,
  folder_name TEXT NOT NULL COLLATE NOCASE,
  extension TEXT NOT NULL COLLATE NOCASE,
  full_path TEXT NOT NULL,
  lock_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX index_mmd_objects_on_emm_id ON mmd_objects (emm_id);
CREATE INDEX index_mmd_objects_on_file ON mmd_objects (file_name, folder_name, extension);

CREATE TABLE musts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video TEXT,
  name TEXT,
  author_name TEXT,
  category TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE infos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT,
  title TEXT NOT NULL,
  note TEXT,
  lock_version INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE histories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link TEXT,
  item TEXT,
  item_name TEXT,
  is_create INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
