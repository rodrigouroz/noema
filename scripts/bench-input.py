"""Export only the two frozen Round 9 neighborhoods and their embedding inputs."""
import json
import sys
from pathlib import Path

root = Path("/workspace/noema-bench")
sys.path.insert(0, str(root / "round8"))
import engine_r8 as r
import exp_wave1 as w

out = Path(".wrangler/bench")
out.mkdir(parents=True, exist_ok=True)
qwen = {key: r.z[key] for key in ("hecho", "title")}
bge = (r.M_hecho, r.M_disp, w.M_vtf, w.M_vnt)

for day in ("30", "29"):
    indices = r.select_neighborhood(["2026-12-" + day])
    frozen = root / f"round9/r9_L2_frozen_{day}.json"
    expected = json.loads(frozen.read_text())["online_ev"]
    assert {r.notes[i] for i in indices} == set(expected)
    rows = []
    for i in indices:
        aid = r.notes[i]
        c = r.corpus[aid]
        rows.append(dict(
            id=aid,
            title=c["title"],
            summary=c.get("summary") or "",
            published_at=c["published_at"],
            fetched_at=c["fetched_at"],
            source_id=c["source_id"],
            card=c["card"],
            ficha=r.fichas[aid],
            bge=[m[i].tolist() for m in bge],
            qwen=[qwen[k][i].tolist() for k in ("hecho", "title")],
        ))
    print(day, len(rows))
    (out / f"{day}.json").write_text(json.dumps(rows))
