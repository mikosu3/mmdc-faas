-- ローカル開発用: 貢献度ランキングのテストデータ(5人分)。本番には流さないこと。
-- 何度流しても同じ結果になる。クレジットには紐付けないので、件数や変更履歴には影響しない。
-- 消すとき: 下のDELETE文を実行してから DELETE FROM users WHERE uid LIKE 'dev-rank-%';
DELETE FROM credit_logs WHERE user_id IN (SELECT id FROM users WHERE uid LIKE 'dev-rank-%');

INSERT OR IGNORE INTO users (provider, uid, screen_name, name, created_at, updated_at) VALUES
  ('twitter', 'dev-rank-1', 'test_rank1', 'テスト太郎', datetime('now'), datetime('now')),
  ('twitter', 'dev-rank-2', 'test_rank2', 'テスト花子', datetime('now'), datetime('now')),
  ('twitter', 'dev-rank-3', 'test_rank3', 'テスト次郎', datetime('now'), datetime('now')),
  ('twitter', 'dev-rank-4', 'test_rank4', 'テスト三郎', datetime('now'), datetime('now')),
  ('twitter', 'dev-rank-5', 'test_rank5', 'テスト桜', datetime('now'), datetime('now'));

-- 1件が1pt。50, 40, 30, 20, 10pt
WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50)
INSERT INTO credit_logs (user_id, name, created_at, updated_at)
SELECT u.id, 'テストデータ', datetime('now'), datetime('now')
  FROM users u JOIN n ON n.i <= 60 - 10 * CAST(substr(u.uid, 10) AS INTEGER)
 WHERE u.uid LIKE 'dev-rank-%';
