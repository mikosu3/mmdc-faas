-- 配布先のアップローダーごとの必須クレジット(category = 'uploader')。
-- 動画で使ったクレジットのURLにurl_keywordが含まれるときだけ、credit.csvとtree.txtに載せる。
ALTER TABLE musts ADD COLUMN url_keyword TEXT;

-- 旧DBのmustsはIDごと移行するため、ぶつからない番号にする
INSERT INTO musts (id, video, name, author_name, category, url_keyword, created_at, updated_at) VALUES
  (1000, 'im4855495', 'BowlRoll', 'BowlRoll', 'uploader', 'bowlroll.net', datetime('now'), datetime('now'));
