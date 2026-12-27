-- 変更履歴の画面で、履歴ごとの作者を引くため
CREATE INDEX index_authors_credit_logs_on_credit_log_id ON authors_credit_logs (credit_log_id);
