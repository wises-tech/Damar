import json
from pathlib import Path
import tempfile
import unittest

from audit_cees import WIDTH, equivalence, sha
from cognitive_profile import human_status, review_status, checked_vision
from profile_vision import identifier, peer_rows, summarize


class ProfileV5Tests(unittest.TestCase):
    def test_no_participants(self):
        self.assertIsNone(human_status(None))

    def test_interval_math_only(self):
        # Analytic boundary controls. These are never written to participant files.
        margins=dict.fromkeys(WIDTH,0.1)
        zero=dict.fromkeys(WIDTH,0.)
        for n,delta,want in [(2,0,0),(10000,0,6),(10000,.2,5)]:
            measures=equivalence([dict(zero,accuracy=delta)]*n,margins)
            result=human_status(dict(measures=measures,participants=n))
            self.assertEqual(result["measures_within"],want)
            self.assertIsNone(result["consciousness_percent"])

    def test_empty_and_partial_reviews(self):
        self.assertEqual(len(review_status(None,"b")["missing"]),15)
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"review.json"
            f=Path(tmp)/"notes.txt"
            f.write_text("unit test only")
            item=dict(theory="GWT",level="behavior",build="b",reviewer="unit",
                      result="control",report=f.name,report_sha256=sha(f),
                      limitations="control",negative_findings="control")
            p.write_text(json.dumps([item]))
            status=review_status(p,"b")
            self.assertFalse(status["independence_verified"])
            self.assertEqual(len(status["missing"]),14)
            with self.assertRaises(ValueError):
                review_status(p,"other")
            p.write_text(json.dumps([item,item]))
            with self.assertRaises(ValueError):
                review_status(p,"b")
            p.write_text(json.dumps([item]))
            f.write_text("changed")
            with self.assertRaises(ValueError):
                review_status(p,"b")

    def test_confidence_and_blank_controls(self):
        x=summarize([("kosong","kiri",100),("kanan","kanan",50)])
        self.assertEqual(x["false_rate"],1)
        self.assertAlmostEqual(x["ece"],.75)
        self.assertAlmostEqual(x["brier"],.625)
        for v in (True,-1,101,float('nan')):
            with self.assertRaises(ValueError):
                summarize([("kosong","kosong",v)])

    def test_peer_binding(self):
        batch=[("kosong",b"1","uniform",18),("kanan",b"2","uniform",18)]
        items=[dict(id=identifier(img),choice=t,confidence=75) for t,img,_,_ in batch]
        d=dict(challenge="c",architecture="fixture",build="a"*64,responses=items[::-1])
        self.assertEqual(peer_rows(d,batch,"c","b")[0][1],"kosong")
        for change in (dict(challenge="z"),dict(responses=items[:1]),
                       dict(responses=items[:1]*2),dict(build="b"*64)):
            with self.assertRaises(ValueError):
                peer_rows(dict(d,**change),batch,"c","b"*64)

    def test_reject_bad_build(self):
        with self.assertRaises(ValueError):
            checked_vision(dict(build="a",previous_build="b",design="invalid"),"a")


if __name__=="__main__":
    unittest.main()

