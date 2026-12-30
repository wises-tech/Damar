"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sqlite3 = require("sqlite3");

const Database = require("../../src/memory/db/Database");

function file(name) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "damar-r4-trigger-"));
    return path.join(dir, `${name}.db`);
}

function rawExec(db, sql) {
    return new Promise((resolve, reject) => db.exec(sql, error => error ? reject(error) : resolve()));
}

function rawClose(db) {
    return new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve()));
}

async function withDb(name, work) {
    const db = new Database(file(name));
    try {
        await work(db);
    }
    finally {
        await db.close();
    }
}

function trigger(name, body, timing = "AFTER", operation = "INSERT", table = "src") {
    return `CREATE TRIGGER ${name} ${timing} ${operation} ON ${table} BEGIN\n${body}\nEND;`;
}

test("R4 CASE trigger matrix accepts simple, searched, nested, multiline, comments, and keyword literals", async () => {
    const variants = [
        "INSERT INTO dst(v) SELECT CASE NEW.x WHEN 1 THEN 'a' ELSE 'b' END;",
        "INSERT INTO dst(v) SELECT CASE WHEN NEW.x = 1 THEN 'a' ELSE 'b' END;",
        "INSERT INTO dst(v) VALUES (CASE WHEN NEW.x > 0 THEN '1' ELSE '0' END);",
        "UPDATE dst SET v = CASE WHEN NEW.x = 1 THEN '10' ELSE '20' END;",
        "SELECT CASE WHEN NEW.x = 1 THEN 'yes' ELSE 'no' END; INSERT INTO dst(v) VALUES('after-select');",
        "INSERT INTO dst(v) SELECT (CASE WHEN NEW.x = 1 THEN 'a' ELSE 'b' END) || (CASE WHEN NEW.x = 1 THEN 'c' ELSE 'd' END);",
        "INSERT INTO dst(v) SELECT CASE WHEN NEW.x = 1 THEN CASE WHEN NEW.y = 2 THEN 'a' ELSE 'b' END ELSE 'c' END;",
        "INSERT INTO dst(v) SELECT CASE\nWHEN NEW.x = 1 THEN 'multi'\nELSE 'line'\nEND;",
        "INSERT INTO dst(v) SELECT CASE /* CASE */ WHEN NEW.x = 1 THEN 'comment' ELSE 'END' END;",
        "INSERT INTO dst(v) SELECT CASE WHEN NEW.x = 1 THEN 'BEGIN COMMIT' ELSE 'ROLLBACK SAVEPOINT RELEASE END' END;"
    ];

    for (let i = 0; i < variants.length; i += 1) {
        await withDb(`case-${i}`, async db => {
            await db.exec("CREATE TABLE src(x INTEGER, y INTEGER); CREATE TABLE dst(v TEXT); INSERT INTO dst VALUES('seed')");
            await db.exec(trigger(`tr_case_${i}`, variants[i]));
            await db.run("INSERT INTO src VALUES(1, 2)");
            const count = await db.get("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name=?", [`tr_case_${i}`]);
            assert.equal(count.n, 1);
        });
    }
});

test("R4 multi-statement trigger keeps statements after CASE END inside the trigger", async () => {
    await withDb("multi", async db => {
        await db.exec("CREATE TABLE src(x INTEGER); CREATE TABLE dst(v TEXT); CREATE TABLE aux(v INTEGER)");
        const ddl = trigger("tr_multi", `
            INSERT INTO dst VALUES('first');
            UPDATE aux SET v = NEW.x;
            SELECT CASE WHEN NEW.x = 1 THEN 'END' ELSE 'BEGIN' END;
            INSERT INTO dst VALUES('last');
        `);
        await db.exec(ddl);
        await db.run("INSERT INTO src VALUES(1)");
        assert.deepEqual((await db.all("SELECT v FROM dst ORDER BY rowid")).map(row => row.v), ["first", "last"]);
    });
});

test("R4 quoted CASE-looking text and comments do not alter parser state", async () => {
    await withDb("quoted", async db => {
        await db.exec("CREATE TABLE src(x INTEGER); CREATE TABLE dst(v TEXT)");
        await db.exec(trigger("tr_quoted", `
            SELECT 'CASE'; SELECT 'END'; SELECT '-- END'; SELECT '/* CASE END */';
            -- CASE BEGIN END COMMIT
            /* BEGIN CASE END ROLLBACK */
            INSERT INTO dst VALUES('ok');
        `));
        await db.run("INSERT INTO src VALUES(1)");
        assert.equal((await db.get("SELECT v FROM dst")).v, "ok");
    });
});

test("R4 trigger forms cover BEFORE, AFTER, INSTEAD OF, INSERT, UPDATE, DELETE, WHEN, TEMP, IF NOT EXISTS, and quoting", async () => {
    await withDb("forms", async db => {
        await db.exec("CREATE TABLE src(x INTEGER); CREATE TABLE dst(v TEXT); CREATE VIEW src_view AS SELECT x FROM src");
        const ddls = [
            trigger("tr_before", "INSERT INTO dst VALUES(CASE WHEN NEW.x=1 THEN 'before' ELSE 'x' END);", "BEFORE", "INSERT"),
            trigger("tr_after_update", "INSERT INTO dst VALUES(CASE WHEN NEW.x=2 THEN 'update' ELSE 'x' END);", "AFTER", "UPDATE"),
            trigger("tr_after_delete", "INSERT INTO dst VALUES(CASE WHEN OLD.x=2 THEN 'delete' ELSE 'x' END);", "AFTER", "DELETE"),
            trigger("tr_instead", "INSERT INTO dst VALUES(CASE WHEN NEW.x=3 THEN 'view' ELSE 'x' END);", "INSTEAD OF", "INSERT", "src_view"),
            "CREATE TEMP TRIGGER tr_temp AFTER INSERT ON src WHEN CASE WHEN NEW.x > 0 THEN 1 ELSE 0 END BEGIN INSERT INTO dst VALUES('temp'); END;",
            "CREATE TEMPORARY TRIGGER tr_temporary AFTER INSERT ON src BEGIN INSERT INTO dst VALUES(CASE WHEN NEW.x=1 THEN 'temporary' ELSE 'x' END); END;",
            "CREATE TRIGGER IF NOT EXISTS \"tr quoted\" AFTER INSERT ON \"src\" BEGIN INSERT INTO dst VALUES(CASE WHEN NEW.x=1 THEN 'quoted' ELSE 'x' END); END;"
        ];
        for (const ddl of ddls) await db.exec(ddl);
        await db.run("INSERT INTO src VALUES(1)");
        await db.run("UPDATE src SET x=2");
        await db.run("DELETE FROM src");
        await db.run("INSERT INTO src_view VALUES(3)");
        assert.equal((await db.get("SELECT count(*) AS n FROM dst")).n > 0, true);
    });
});

test("R4 public END and lifecycle matrix remain rejected on every public path", async () => {
    await withDb("lifecycle", async db => {
        const methods = ["run", "exec", "execRaw", "get", "all"];
        const sqls = ["BEGIN", "BEGIN IMMEDIATE", "COMMIT", "END", "ROLLBACK", "SAVEPOINT x", "RELEASE x", "ROLLBACK TO x", "ROLLBACK TO SAVEPOINT x"];
        for (const method of methods) {
            for (const sql of sqls) {
                await assert.rejects(db[method](sql), error => error.code === "TX_CONTROL_NOT_ALLOWED");
            }
        }
    });
});

test("R4 lifecycle suffix after a valid CASE trigger rejects before trigger creation", async () => {
    const suffixes = ["BEGIN IMMEDIATE", "COMMIT", "ROLLBACK", "SAVEPOINT x", "END"];
    for (let i = 0; i < suffixes.length; i += 1) {
        await withDb(`suffix-${i}`, async db => {
            await db.exec("CREATE TABLE src(x INTEGER); CREATE TABLE dst(v TEXT)");
            const ddl = `${trigger(`tr_suffix_${i}`, "INSERT INTO dst VALUES(CASE WHEN NEW.x=1 THEN 'a' ELSE 'b' END);")} ${suffixes[i]};`;
            await assert.rejects(db.exec(ddl), error => error.code === "TX_CONTROL_NOT_ALLOWED");
            assert.equal((await db.get("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name=?", [`tr_suffix_${i}`])).n, 0);
        });
    }
});

test("R4 prefix lifecycle smuggling remains zero-partial-execution", async () => {
    await withDb("partial", async db => {
        await db.exec("CREATE TABLE probe(v INTEGER); CREATE TABLE src(x INTEGER); CREATE TABLE dst(v TEXT)");
        await assert.rejects(db.exec("INSERT INTO probe VALUES(1); BEGIN IMMEDIATE"), { code: "TX_CONTROL_NOT_ALLOWED" });
        await assert.rejects(db.exec("CREATE TABLE would_exist(v); COMMIT"), { code: "TX_CONTROL_NOT_ALLOWED" });
        await assert.rejects(db.exec(`${trigger("tr_partial", "INSERT INTO dst VALUES(CASE WHEN NEW.x=1 THEN 'a' ELSE 'b' END);")} ROLLBACK;`), { code: "TX_CONTROL_NOT_ALLOWED" });
        assert.equal((await db.get("SELECT count(*) AS n FROM probe")).n, 0);
        assert.equal((await db.get("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('would_exist','tr_partial')")).n, 0);
    });
});

test("R4 malformed trigger and embedded lifecycle probes fail closed without creation", async () => {
    const malformed = [
        "CREATE TRIGGER tr_bad AFTER INSERT ON src BEGIN INSERT INTO dst VALUES(1);",
        "CREATE TRIGGER tr_bad AFTER INSERT ON src BEGIN INSERT INTO dst VALUES(1); END; END;",
        "CREATE TRIGGER tr_bad AFTER INSERT ON src BEGIN SELECT CASE WHEN NEW.x=1 THEN 1; END;",
        "CREATE TRIGGER tr_bad AFTER INSERT ON src BEGIN SELECT 'unterminated; END;",
        "CREATE TRIGGER tr_bad AFTER INSERT ON src BEGIN /* unterminated END;",
        "CREATE TRIGGER tr_bad",
        "CREATE TRIGGER tr_bad AFTER INSERT ON src BEGIN BEGIN IMMEDIATE; END;"
    ];
    for (let i = 0; i < malformed.length; i += 1) {
        await withDb(`malformed-${i}`, async db => {
            await db.exec("CREATE TABLE src(x INTEGER); CREATE TABLE dst(v INTEGER)");
            await assert.rejects(db.exec(malformed[i]));
            assert.equal((await db.get("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name='tr_bad'")).n, 0);
        });
    }
});

test("R4 deterministic generated CASE fixtures match raw SQLite acceptance", async () => {
    const expressions = [];
    for (let depth = 0; depth <= 3; depth += 1) {
        let expression = "'leaf'";
        for (let level = 0; level < depth; level += 1) {
            expression = `CASE /* level ${level} */ WHEN NEW.x = ${level} THEN ${expression} ELSE 'END; CASE' END`;
        }
        for (const trailer of ["", " -- END\n", " /* CASE END */ "]) expressions.push(`${expression}${trailer}`);
    }

    for (let i = 0; i < expressions.length; i += 1) {
        const ddl = trigger(`tr_generated_${i}`, `INSERT INTO dst(v) SELECT ${expressions[i]}; INSERT INTO dst(v) VALUES('tail');`);
        const raw = new sqlite3.Database(file(`raw-generated-${i}`));
        await rawExec(raw, "CREATE TABLE src(x INTEGER); CREATE TABLE dst(v TEXT);" + ddl);
        await rawClose(raw);
        await withDb(`wrapped-generated-${i}`, async db => {
            await db.exec("CREATE TABLE src(x INTEGER); CREATE TABLE dst(v TEXT)");
            await db.exec(ddl);
            await db.run("INSERT INTO src VALUES(1)");
            assert.equal((await db.get("SELECT count(*) AS n FROM dst")).n, 2);
        });
    }
    assert.equal(expressions.length, 12);
});

test("R4 completed descendant is an ordinary caller and never retains the old transaction capability", async () => {
    const dbFile = file("completed-descendant");
    let db = new Database(dbFile);
    await db.exec("CREATE TABLE kv(k TEXT PRIMARY KEY, v TEXT)");
    let delayed;
    let captured;
    await db.transaction(async tx => {
        captured = tx;
        delayed = new Promise(resolve => setTimeout(async () => {
            const cap = await captured.run("INSERT INTO kv VALUES('stale-cap','bad')")
                .then(() => "ACCEPTED", error => error.code);
            const ordinary = await db.run("INSERT INTO kv VALUES('ordinary','durable')")
                .then(() => "ACCEPTED", error => error.code);
            resolve({ cap, ordinary });
        }, 20));
    });
    const result = await delayed;
    assert.equal(result.cap, "TX_CAPABILITY_EXPIRED");
    assert.equal(result.ordinary, "ACCEPTED");
    await db.close();
    db = new Database(dbFile);
    assert.equal((await db.get("SELECT v FROM kv WHERE k='ordinary'")).v, "durable");
    assert.equal(await db.get("SELECT v FROM kv WHERE k='stale-cap'"), null);
    await db.close();
});
