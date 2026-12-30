"""Local chat recall. The migrated store and Control profile remain read-only."""
import collections
import hashlib
import json
import re
import sqlite3
import sys
import time
from pathlib import Path

TYPES = ('episodic', 'semantic', 'procedural', 'preference')
SECRET = re.compile(r'(?i)password|kata sandi|rahasia|bearer\s|api[_ -]?key|token\s*[:=]|private key|sk-[\w-]{12,}|[a-z0-9_=-]{36,}|\b(?:\d[ -]?){13,19}\b|jangan (?:di)?(?:ingat|simpan)|off the record|data:image/')
STOP = set('aku gue gua gw saya lu kamu damar apa bisa ada ini itu dan untuk dari yang sama dengan tentang tadi lagi coba tolong dong mau kita ingat pernah sebelumnya sudah apakah adalah saya masih dulu pada cara'.split())


_SECRET_CACHE = {}
_WORDS_CACHE = {}

def is_secret(text):
    h = hashlib.sha256(text.encode('utf-8', 'surrogatepass')).hexdigest()
    hit = _SECRET_CACHE.get(h)
    if hit is not None:
        return hit
    value = bool(SECRET.search(text))
    if len(_SECRET_CACHE) >= 4096:
        _SECRET_CACHE.clear()
    _SECRET_CACHE[h] = value
    return value

def words(text):
    h = hashlib.sha256(text.encode('utf-8', 'surrogatepass')).hexdigest()
    hit = _WORDS_CACHE.get(h)
    if hit is not None:
        return hit
    value = {w for w in re.findall(r'\w+', text.lower()) if len(w) > 2 and w not in STOP}
    if len(_WORDS_CACHE) >= 4096:
        _WORDS_CACHE.clear()
    _WORDS_CACHE[h] = value
    return value


def key(text):
    return hashlib.sha256(text.strip().casefold().encode()).hexdigest()


def legacy(root):
    profile = root / 'profile.json'
    if not profile.exists():
        return []
    notes = json.loads(profile.read_text(encoding='utf-8-sig')).get('memories', [])
    source = root / 'memory.db'
    rows = {}
    if source.exists():
        c = sqlite3.connect(source.resolve().as_uri()+'?mode=ro', uri=True, timeout=1)
        try:
            for i, t, text, date, valid in c.execute("""
              SELECT id,type,content,occurred_at,
              sensitive=0 AND superseded_by IS NULL
              AND (valid_until IS NULL OR julianday(valid_until)>julianday('now'))
              AND (valid_from IS NULL OR julianday(valid_from)<=julianday('now'))
              FROM memories ORDER BY id"""):
                h = key(text[:2000])
                # Never reclassify a filtered migration row as an ordinary profile note.
                if rows.get(h, True):
                    rows[h] = (t, date) if valid and t in TYPES else None
        finally:
            c.close()
    out = []
    for text in notes:
        h = key(text)
        record = rows.get(h, ('semantic', None))
        if record and not is_secret(text):
            out.append(('p'+h[:20], record[0], text, record[1]))
    return out


def run(root, req):
    root.mkdir(exist_ok=True, parents=True)
    db = sqlite3.connect(root / 'recall-v1.sqlite', timeout=2)
    try:
        db.execute('PRAGMA secure_delete=ON')
        db.execute('CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, body TEXT, created INTEGER, hash TEXT UNIQUE)')
        db.execute('CREATE TABLE IF NOT EXISTS blocked(hash TEXT PRIMARY KEY)')
        db.execute('CREATE TABLE IF NOT EXISTS prefs(id INTEGER PRIMARY KEY, enabled INTEGER)')
        active = db.execute('SELECT enabled FROM prefs WHERE id=1').fetchone() != (0,)
        op = req['op']
        if op in ('on','off'):
            db.execute('INSERT OR REPLACE INTO prefs VALUES(1,?)', (int(op=='on'),))
            db.commit()
            return {'enabled':op=='on'}
        if not active and op not in ('status','forget','list'):
            return {'disabled':True,'hits':[]}
        text = req.get('text','').strip()
        if op not in ('status','forget') and (is_secret(text) or is_secret(req.get('screen',''))):
            return {'excluded':True,'hits':[]}
        if op in ('save','correct','forget'):
            db.execute('BEGIN IMMEDIATE')
            kind = req.get('kind','semantic')
            if op in ('correct','forget'):
                ident = req['id']
                if ident.startswith('p'):
                    row = next((r for r in legacy(root) if r[0]==ident), None)
                    if not row or db.execute('SELECT 1 FROM blocked WHERE hash=?',(key(row[2]),)).fetchone():
                        return {'missing':True}
                    _,kind,old,_ = row
                else:
                    row = db.execute("SELECT kind,body FROM notes WHERE 'm'||id=?", (ident,)).fetchone()
                    if not row:
                        return {'missing':True}
                    kind,old = row
                if req.get('kind') in TYPES:
                    kind = req['kind']
                db.execute('INSERT OR IGNORE INTO blocked VALUES(?)',(key(old),))
                db.execute('DELETE FROM notes WHERE hash=?',(key(old),))
                # Suppress derived chat excerpts quoting the withdrawn text.
                if len(old.strip()) >= 5:
                    for h,b in db.execute("SELECT hash,body FROM notes WHERE kind='episodic'"):
                        if old.casefold() in b.casefold():
                            db.execute('INSERT OR IGNORE INTO blocked VALUES(?)',(h,))
                if op=='forget':
                    db.commit()
                    return {'forgotten':ident}
            if kind not in TYPES or not text or len(text)>2000:
                return {'invalid':True}
            if req.get('auto'):
                if db.execute('SELECT 1 FROM blocked WHERE hash=?',(key(text),)).fetchone():
                    return {'excluded':True}
            else:
                db.execute('DELETE FROM blocked WHERE hash=?',(key(text),))
            db.execute('INSERT OR IGNORE INTO notes(kind,body,created,hash) VALUES(?,?,?,?)',
                       (kind,text,int(time.time()),key(text)))
            idx=db.execute('SELECT id FROM notes WHERE hash=?',(key(text),)).fetchone()[0]
            db.execute("DELETE FROM notes WHERE kind='episodic' AND id NOT IN (SELECT id FROM notes WHERE kind='episodic' ORDER BY id DESC LIMIT 1000)")
            db.commit()
            return {'id':'m'+str(idx)}
        if op == 'list':
            hidden = {h for h, in db.execute('SELECT hash FROM blocked')}
            records = {}
            for i, k, b, at in db.execute("SELECT 'm'||id,kind,body,datetime(created,'unixepoch') FROM notes ORDER BY id DESC"):
                records[key(b)] = (i, k, b, at)
            for r in legacy(root):
                records.setdefault(key(r[2]), r)
            rows = [r for h, r in records.items() if h not in hidden and not is_secret(r[2])]
            q = str(req.get('q', '') or '').strip().casefold()
            if q:
                qw = words(q)
                rows = [r for r in rows if q in r[2].casefold() or (qw and (qw & words(r[2])))]
            total = len(rows)
            try:
                limit = max(1, min(500, int(req.get('limit', 200))))
            except Exception:
                limit = 200
            return {'total': total, 'items': [
                {'id': i, 'kind': k, 'text': b, 'time': str(at or '')}
                for i, k, b, at in rows[:limit]]}
        if op not in ('status','recall','search'):
            return {'invalid':True}
        hidden={h for h, in db.execute('SELECT hash FROM blocked')}
        records={key(r[2]):r for r in legacy(root)}
        for i,k,b,at in db.execute("SELECT 'm'||id,kind,body,datetime(created,'unixepoch') FROM notes ORDER BY id"):
            records[key(b)]=(i,k,b,at)
        rows=[r for h,r in records.items() if h not in hidden and not is_secret(r[2])]
        if op=='status':
            return {'enabled':active,'counts':dict(collections.Counter(r[1] for r in rows))}
        query=words(text)
        recent=bool(re.search(r'\b(lanjutkan|terakhir|sebelumnya|kemarin|tadi)\b',text.lower()))
        found=[]
        for i,k,b,at in rows:
            overlap=len(query & words(b))
            if req.get('kind') and req['kind']!=k:
                continue
            if op=='search':
                if text and text.casefold() not in b.casefold() and not overlap:
                    continue
            elif not (overlap>=2 or (recent and k=='episodic' and i.startswith('m')) or
                      (k in ('semantic','procedural','preference') and overlap) or
                      (k=='preference' and i.startswith('m'))):
                continue
            found.append((overlap, str(at or ''),i,k,b))
        found.sort(reverse=True)
        return {'hits':[{'id':i,'kind':k,'text':b[:420],'time':at} for _,at,i,k,b in found[:5]]}
    finally:
        db.close()


if __name__=='__main__':
    root=Path(sys.argv[1])
    if len(sys.argv)>2 and sys.argv[2]=='--serve':
        # Keep the interpreter warm between turns; one request/response per line.
        for line in sys.stdin:
            line=line.strip()
            if not line:
                continue
            try:
                out=run(root,json.loads(line))
            except Exception:
                out={'invalid':True}
            sys.stdout.write(json.dumps(out,ensure_ascii=True)+'\n')
            sys.stdout.flush()
    else:
        data=run(root,json.load(sys.stdin))
        print(json.dumps(data,ensure_ascii=True))

