-- Additive changes for quiet retries, the contest network allowance, open lessons and the Android link.
ALTER TABLE game_settings ADD COLUMN contest_allowance_seconds INTEGER NOT NULL DEFAULT 6 CHECK (contest_allowance_seconds BETWEEN 0 AND 30);

-- The last result is kept so that an answer sent again after a lost reply gets the same result.
ALTER TABLE game_sessions ADD COLUMN last_question_id TEXT;
ALTER TABLE game_sessions ADD COLUMN last_result TEXT;
ALTER TABLE game_sessions ADD COLUMN awaiting_next INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lesson_quiz_sessions ADD COLUMN last_token TEXT;
ALTER TABLE lesson_quiz_sessions ADD COLUMN last_result TEXT;

-- A saved round can continue from an online round that lost its connection.
ALTER TABLE offline_game_runs ADD COLUMN base_session_id TEXT;
CREATE UNIQUE INDEX offline_game_runs_base ON offline_game_runs (base_session_id) WHERE base_session_id IS NOT NULL;

ALTER TABLE course_progress ADD COLUMN quiz_done_at TEXT;
UPDATE course_progress
SET quiz_done_at = COALESCE(read_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
WHERE quiz_passed = 1 OR best_quiz_score IS NOT NULL;

ALTER TABLE discovery_settings ADD COLUMN android_app_url TEXT NOT NULL DEFAULT '';
