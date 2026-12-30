"""Synthetic paired research-policy interventions against an isolated Windows CLI."""
import sys, time, tempfile, sqlite3, json
from pathlib import Path

from check_release import invoke
def evaluate(exe):
    with tempfile.TemporaryDirectory() as tmp:
        data=Path(tmp)/'profile'
        work=Path(tmp)/'owner'
        work.mkdir()
        def view():
            return invoke(exe,work,data,'mind','periksa file')
        initial=view()
        db=sqlite3.connect(next((data/'continual-v1').glob('*.sqlite')))
        try:
            db.execute('create table research_outcomes(binding TEXT PRIMARY KEY,stamp INTEGER NOT NULL,forecast REAL NOT NULL,covered INTEGER NOT NULL)')
            now=int(time.time()*1000)
            for i in range(10):
                db.execute("INSERT INTO research_outcomes VALUES(?,?,?,?)",(str(i),now-i,0.8,1))
            db.commit()
            runtime=data/'cognition-v5'/'runtime.json'
            runtime.parent.mkdir(exist_ok=True)
            def measure(affect):
                observer=dict(version=5,turns=0,episodes=[],totals={},affect={"KHAWATIR":affect},drives=dict(CONTINUITY=0.30, AMBITION=0.45, APPETITION=0.4, EPISTEMIC=0.4),last_ms=int(time.time()*1000))
                runtime.write_text(json.dumps(observer))
                return view()
            modes=[]
            for i in range(10):
                quiet,alert,reset=measure(0),measure(1),measure(0)
                assert quiet['mind']['subject']==alert['mind']['subject']==reset['mind']['subject']==initial['mind']['subject']
                assert quiet['research']['forecast']==alert['research']['forecast']
                assert quiet['research']['strategy']==reset['research']['strategy']=='standard'
                assert alert['research']['strategy']=='parallel_translation'
                modes.append(alert['research']['strategy'])
            db.execute('update research_outcomes set covered=0 where binding="0"')
            db.commit()
            surprise=measure(0)
            assert surprise['research']['strategy']=='parallel_translation'
            assert abs(surprise['research']['brier']-0.1)<1e-7
            assert abs(surprise['research']['ece']-0.1)<1e-7
            assert db.execute("select count(*) from receipts").fetchone()==(0,)
            assert not list(work.iterdir())
            print('PASS',len(modes),'paired synthetic interventions and return to baseline, negative surprise, exact Brier and ECE, no live effects')
        finally:
            db.close()

if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    evaluate(Path(sys.argv[1]).resolve(strict=True))
