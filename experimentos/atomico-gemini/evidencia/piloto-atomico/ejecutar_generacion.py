import fcntl
import json
import os
import signal
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

BASE = Path(__file__).parent
ROOT = BASE.parent.parent
SIMPLE = ROOT / "evidencia" / "piloto-simple"

TOPE_GENERACION_USD = 0.11  # Subtope seguro para la fase 1 (tope global: USD 0.20)
INSTRUCCION_EXTRA = 'Cada oración de "comun" y del "titular" debe afirmar un solo dato verificable.'
MARCA_INSERCION = "No cites fragmentos ni números de nota."
ACCOUNT_ID = "8fc393cfb28394d5126b0c756f9af8c4"


def limite(*args):
    raise TimeoutError()


signal.signal(signal.SIGALRM, limite)


def leer(path: Path):
    return json.loads(path.read_text())


def anotar(path: Path, obj: dict):
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(obj, ensure_ascii=False) + "\n")
        f.flush()
        os.fsync(f.fileno())


def agregar_instruccion_atomica(prompt_simple: str) -> str:
    assert prompt_simple.count(MARCA_INSERCION) == 1, "No se encontró la marca única de inserción"
    return prompt_simple.replace(
        MARCA_INSERCION,
        f"{INSTRUCCION_EXTRA}\n\n{MARCA_INSERCION}",
        1,
    )


def main():
    token = os.environ["CLOUDFLARE_WORKERS_AI_TOKEN"]
    plan = leer(SIMPLE / "plan.json")
    entradas = leer(SIMPLE / "entradas.json")
    assert len(plan) == 64

    (BASE / "crudos").mkdir(parents=True, exist_ok=True)
    log_path = BASE / "llamadas_generacion.jsonl"
    reservas_path = BASE / "reservas_generacion.jsonl"

    lock = open(reservas_path, "a+")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)

    hechos = set()
    gastado = 0.0
    if log_path.exists():
        for line in log_path.read_text().splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            gastado += r.get("usd") or 0.0
            if r.get("http") == 200:
                hechos.add(r["n"])

    # Guardar una muestra del prefijo exacto del prompt usado
    muestra_path = BASE / "prefijo_prompt_atomico.txt"
    if not muestra_path.exists():
        primer_prompt = agregar_instruccion_atomica(entradas[plan[0]["caso"]]["prompt"])
        idx = primer_prompt.find("Medio: ")
        muestra_path.write_text(primer_prompt[:idx], encoding="utf-8")

    for p in plan:
        n = p["n"]
        if n in hechos:
            continue
        if gastado >= TOPE_GENERACION_USD:
            raise SystemExit(f"TOPE de generación alcanzado: {gastado:.6f} >= {TOPE_GENERACION_USD}")

        c = p["caso"]
        m = p["modelo"]
        prompt = agregar_instruccion_atomica(entradas[c]["prompt"])
        ruta = BASE / f"crudos/{n:02}.txt"
        cuerpo = dict(messages=[dict(role="user", content=prompt)], **p["parametros"])
        inicio = datetime.now(timezone.utc).isoformat()
        anotar(
            reservas_path,
            dict(n=n, inicio=inicio, caso=c, modelo=m, gastado_previo=round(gastado, 8)),
        )
        reg = dict(
            **p,
            inicio=inicio,
            archivo=str(ruta.relative_to(ROOT)),
            http=None,
            uso=None,
            usd=None,
            fin=None,
        )
        t0 = time.monotonic()
        try:
            signal.alarm(90)
            try:
                r = requests.post(
                    f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/run/{m}",
                    headers={"Authorization": f"Bearer {token}"},
                    json=cuerpo,
                    timeout=90,
                    allow_redirects=False,
                )
            finally:
                signal.alarm(0)
            reg.update(ms=round((time.monotonic() - t0) * 1000), http=r.status_code)
            ruta.write_bytes(r.content.replace(token.encode(), b"[oculto]"))
            obj = r.json()
            res = obj.get("result") or {}
            u = res.get("usage")
            reg.update(uso=u, fin=(res.get("choices") or [{}])[0].get("finish_reason"))
            if u:
                a, b = p["usd_millon"]
                x = u.get("prompt_tokens", u.get("input_tokens"))
                y = u.get("completion_tokens", u.get("output_tokens"))
                if x is not None and y is not None:
                    reg["usd_tokens"] = round((x * a + y * b) / 1e6, 10)
                reg["usd"] = (
                    round(u["neurons"] * 0.000011, 10)
                    if u.get("neurons") is not None
                    else reg.get("usd_tokens")
                )
                gastado += reg["usd"] or 0.0
        except Exception as e:
            reg.update(error=type(e).__name__, ms=round((time.monotonic() - t0) * 1000))
            if not ruta.exists():
                reg["archivo"] = None
        anotar(log_path, reg)
        print(
            f"n={n:02} {c} {m.split('/')[-1][:14]:14} http={reg['http']} ms={reg.get('ms')} "
            f"fin={reg.get('fin')} usd={reg.get('usd')} acum={gastado:.6f}",
            flush=True,
        )

    print(f"FIN GENERACION: 64 previstas, gastado_usd={gastado:.6f}", flush=True)


if __name__ == "__main__":
    main()
