-- ローカル開発用。本番のデータはダンプから移行するので流さないこと。
INSERT INTO users (provider, uid, screen_name, name, is_admin, created_at, updated_at) VALUES
  ('twitter', 'dev-admin', 'dev_admin', '開発管理者', 1, datetime('now'), datetime('now'));
INSERT INTO musts (video, name, author_name, category, created_at, updated_at) VALUES
  ('sm2420025', 'MikuMikuDance', '樋口優', 'mmd', datetime('now'), datetime('now')),
  ('sm12149815', 'MikuMikuEffect', '舞力介入P', 'mmd', datetime('now'), datetime('now')),
  ('sm28375498', 'MMDクレジット', 'みこす', 'all', datetime('now'), datetime('now')),
  ('sm16653688', 'MikuMikuMoving', 'mogg', 'mmm', datetime('now'), datetime('now'));
INSERT INTO wanteds (file_name, folder_name, extension, lock_version, created_at, updated_at) VALUES
  ('sorairo1.52.x', '空色町1.52', 'x', 0, datetime('now'), datetime('now')),
  ('full_SimpleSoftShadow.fx', 'full_SimpleSoftShadow', 'fx', 0, datetime('now'), datetime('now')),
  ('秦こころVer1.21IK.pmx', '秦こころVer1.21', 'pmx', 0, datetime('now'), datetime('now'));
INSERT INTO infos (date, title, note, lock_version, created_at, updated_at) VALUES
  ('2026-12-27', 'ローカル環境です', '開発用のお知らせです。', 0, datetime('now'), datetime('now'));
