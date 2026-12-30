CREATE TABLE audit_chain(
 seq INTEGER PRIMARY KEY, at_ms INTEGER NOT NULL, kind TEXT NOT NULL,
 payload_digest TEXT NOT NULL, previous TEXT NOT NULL, digest TEXT NOT NULL UNIQUE);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_chain BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_chain BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TABLE checks(action_id TEXT PRIMARY KEY REFERENCES receipts ON DELETE CASCADE,
 checked INTEGER NOT NULL, binding TEXT NOT NULL, report TEXT NOT NULL);
CREATE TABLE certificates(skill TEXT,version INTEGER,verifier TEXT,build TEXT,recipe TEXT,PRIMARY KEY(skill,version));
CREATE TABLE heads(scope TEXT PRIMARY KEY, generation INTEGER NOT NULL, active INTEGER, candidate INTEGER,
 stage TEXT NOT NULL, started INTEGER NOT NULL, manifest TEXT);
CREATE TABLE quarantine(skill TEXT,version INTEGER,at_ms INTEGER,reason TEXT,PRIMARY KEY(skill,version));
CREATE TABLE used_cases(group_hash TEXT PRIMARY KEY,trial_id TEXT NOT NULL REFERENCES trials ON DELETE CASCADE);
CREATE INDEX source_usage ON dependencies(source_id,skill_id,version);
CREATE INDEX check_due ON checks(checked);
PRAGMA user_version=4;
