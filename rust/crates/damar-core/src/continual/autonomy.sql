CREATE TABLE reflections(
 id TEXT PRIMARY KEY, domain TEXT NOT NULL, observed INTEGER NOT NULL,
 verdict TEXT NOT NULL CHECK(verdict IN ('pass','fail','unknown','cancelled')),
 reason TEXT NOT NULL, episode TEXT UNIQUE REFERENCES episodes(id) ON DELETE CASCADE);
CREATE INDEX recent_reflection ON reflections(domain,observed DESC);
CREATE TABLE learning_goals(
 domain TEXT PRIMARY KEY, origin TEXT NOT NULL REFERENCES reflections(id) ON DELETE CASCADE,
 opened INTEGER NOT NULL, due INTEGER NOT NULL, progress INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('inspect','practice','monitor','met')));
CREATE TABLE retention(
 track TEXT PRIMARY KEY, started INTEGER NOT NULL, next_due INTEGER NOT NULL,
 stage INTEGER NOT NULL, failures INTEGER NOT NULL, last_result TEXT, recipe TEXT);
CREATE TABLE peer_forecasts(
 action_id TEXT PRIMARY KEY REFERENCES forecasts(action_id) ON DELETE CASCADE,
 probability REAL NOT NULL CHECK(probability BETWEEN 0 AND 1),
 peer_n INTEGER NOT NULL, peer_domains INTEGER NOT NULL);
CREATE TABLE transitions(
 first_id TEXT REFERENCES reflections(id) ON DELETE CASCADE,
 second_id TEXT REFERENCES reflections(id) ON DELETE CASCADE,
 PRIMARY KEY(first_id,second_id));
CREATE INDEX transitions_target ON transitions(second_id);
PRAGMA user_version=3;
