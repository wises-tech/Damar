CREATE TABLE forecasts(
 action_id TEXT PRIMARY KEY REFERENCES episodes(id) ON DELETE CASCADE,
 predictor TEXT NOT NULL,
 probability REAL NOT NULL CHECK(probability BETWEEN 0 AND 1),
 samples INTEGER NOT NULL CHECK(samples>=0),
 outcome INTEGER CHECK(outcome IN(0,1))
);
CREATE INDEX recent_episode ON episodes(app,opened_utc DESC,id);
PRAGMA user_version=2;
