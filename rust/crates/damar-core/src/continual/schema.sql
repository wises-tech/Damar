PRAGMA foreign_keys=ON;
PRAGMA secure_delete=ON;
CREATE TABLE policy(workspace TEXT PRIMARY KEY, generation TEXT NOT NULL, next_version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE episodes(id TEXT PRIMARY KEY, app TEXT NOT NULL, revision TEXT NOT NULL,
 generation TEXT NOT NULL, opened_utc INTEGER NOT NULL, build TEXT NOT NULL, cursor INTEGER NOT NULL DEFAULT 0);
CREATE INDEX by_app ON episodes(app);
CREATE TABLE events(event_id TEXT PRIMARY KEY,episode_id TEXT REFERENCES episodes ON DELETE CASCADE,
 seq INTEGER NOT NULL CHECK(seq>0),boot_id TEXT NOT NULL,monotonic_ms INTEGER,
 kind TEXT NOT NULL,payload_ref TEXT NOT NULL,schema_version INTEGER NOT NULL,UNIQUE(episode_id,seq));
CREATE TABLE receipts(action_id TEXT PRIMARY KEY REFERENCES episodes ON DELETE CASCADE,
 effect_key TEXT UNIQUE,attempt TEXT,journal_ref TEXT,status TEXT CHECK(status IN ('confirmed','failed','unknown','cancelled')),
 before_ref TEXT,after_ref TEXT,artifact_ref TEXT);
CREATE INDEX by_status ON receipts(status);
CREATE TABLE observations(action_id TEXT PRIMARY KEY REFERENCES episodes ON DELETE CASCADE,
 source TEXT,observed_utc INTEGER,verified INTEGER,dnoi_persisted INTEGER);
CREATE TABLE verdicts(verdict_id TEXT PRIMARY KEY,claim_ref TEXT,receipt_ref TEXT REFERENCES receipts ON DELETE CASCADE,
 independent_source TEXT,checker_version TEXT,label TEXT CHECK(label IN ('supported','contradicted','insufficient','conflict')),rationale TEXT,coverage TEXT);
CREATE TABLE skills(skill_id TEXT,version INTEGER,generation TEXT,body TEXT,PRIMARY KEY(skill_id,version));
CREATE TABLE dependencies(skill_id TEXT,version INTEGER,source_id TEXT,PRIMARY KEY(skill_id,version,source_id),
 FOREIGN KEY(skill_id,version) REFERENCES skills ON DELETE CASCADE);
CREATE TABLE revocations(source_id TEXT PRIMARY KEY,revoked_utc INTEGER);
CREATE TABLE trials(trial_id TEXT PRIMARY KEY,result TEXT);
CREATE TABLE releases(scope TEXT,release_generation INTEGER,decision TEXT,PRIMARY KEY(scope,release_generation));
CREATE TABLE outbox(event_id TEXT PRIMARY KEY REFERENCES events ON DELETE CASCADE);
PRAGMA user_version=1;
