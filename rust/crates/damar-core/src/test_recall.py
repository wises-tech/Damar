import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from recall import run


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        rows = [
            ('episodic','latihan malam',0,None,None),
            ('procedural','urutan pemeriksaan',0,None,None),
            ('preference','gunakan bahasa Indonesia',0,None,None),
            ('semantic','nama tim',0,None,None),
            ('semantic','terbatas',1,None,None),
            ('semantic','kadaluarsa',0, '1999-01-01',None),
            ('episodic','diganti',0,None,1),
            ('semantic','tidak di profil',0,None,None)
        ]
        db = sqlite3.connect(self.root / 'memory.db')
        db.execute('CREATE TABLE memories(id INTEGER PRIMARY KEY,type,content,sensitive,valid_until,superseded_by,occurred_at,valid_from)')
        db.executemany('INSERT INTO memories(type,content,sensitive,valid_until,superseded_by) VALUES(?,?,?,?,?)',rows)
        db.commit()
        db.close()
        (self.root/'profile.json').write_text(json.dumps({'memories':[r[1] for r in rows[:-1]]+['nama tim']}))

    def test_archive(self):
        before=(self.root/'memory.db').read_bytes()
        self.assertEqual(run(self.root,{'op':'status'})['counts'],dict(semantic=1,episodic=1,preference=1,procedural=1))
        row=run(self.root,{'op':'search','kind':'episodic'})['hits'][0]
        run(self.root,{'op':'forget','id':row['id']})
        self.assertFalse(run(self.root,{'op':'search','kind':'episodic'})['hits'])
        self.assertEqual(before,(self.root/'memory.db').read_bytes())

    def test_correction(self):
        row=run(self.root,{'op':'search','kind':'procedural'})['hits'][0]
        run(self.root,{'op':'correct','id':row['id'],'text':'uji lanjutan'})
        out=run(self.root,{'op':'recall','text':'jelaskan uji lanjutan'})
        self.assertEqual(out['hits'][0]['text'],'uji lanjutan')
        self.assertEqual(out['hits'][0]['kind'],'procedural')
        self.assertFalse(run(self.root,{'op':'search','text':'urutan'})['hits'])

    def test_exclusion(self):
        for text in ['password uji','jangan simpan catatan','api_key: test']:
            self.assertTrue(run(self.root,{'op':'save','text':text})['excluded'])
        self.assertTrue(run(self.root,{'op':'save','text':'cuplikan','screen':'rahasia'})['excluded'])
        run(self.root,{'op':'off'})
        self.assertTrue(run(self.root,{'op':'save','text':'lewat'})['disabled'])
        run(self.root,{'op':'on'})
        self.assertFalse(run(self.root,{'op':'search','text':'lewat'})['hits'])


if __name__ == '__main__':
    unittest.main()
