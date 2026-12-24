import json, re
from pathlib import Path
from collections import defaultdict

BASE = Path(__file__).parent
ROOT = BASE.parent.parent
SIMPLE = ROOT / "evidencia" / "piloto-simple"

CANDIDATAS = [2, 5, 11, 14, 18, 21, 27, 30, 34, 40, 43, 47, 50, 56, 59, 63]
EXTRA_ERRORES = [17, 22, 24, 33, 42, 45, 46, 48, 51, 60]
OBJETIVO = CANDIDATAS + EXTRA_ERRORES


def extraer_medios_caso(prompt_simple: str):
    idx = prompt_simple.find("Medio: ")
    bloque = prompt_simple[idx:].strip()
    return sorted({m.strip().lower() for m in re.findall(r"^Medio:\s*(.+)$", bloque, re.M)})


def parse_json_loose(txt: str):
    try:
        return json.loads(txt)
    except Exception:
        s = txt.find("{")
        e = txt.rfind("}") + 1
        if s >= 0 and e > s:
            return json.loads(txt[s:e])
        raise


def extraer_sintesis(n: int):
    raw = json.loads((SIMPLE / f"crudos/{n:02}.txt").read_text())
    return parse_json_loose(raw["result"]["choices"][0]["message"]["content"])


def cargar_veredictos():
    out = defaultdict(dict)
    gasto = defaultdict(float)
    errores_json = []
    for line in (BASE / "llamadas.jsonl").read_text().splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        n = r["n"]
        m = r["modelo_corto"]
        gasto[m] += r.get("usd") or 0.0
        if r.get("http") != 200:
            errores_json.append((n, m, f"HTTP {r.get('http')} {r.get('error')}"))
            continue
        raw = json.loads((ROOT / r["archivo"]).read_text())
        txt = raw["result"]["choices"][0]["message"]["content"]
        try:
            out[n][m] = parse_json_loose(txt)
        except Exception as e:
            errores_json.append((n, m, f"JSON {e} fin={r.get('fin')}"))
    return out, gasto, errores_json


def norm_medios(lista, medios_validos):
    if not isinstance(lista, list):
        return set()
    valid = {x.lower() for x in medios_validos}
    res = set()
    for x in lista:
        if not isinstance(x, str):
            continue
        xl = x.strip().lower()
        if xl in valid:
            res.add(xl)
    return res


def aplicar_regla(sintesis, vg, vd, medios_validos, modo="union_conservadora"):
    """Aplica veredictos de Gemma (vg) y DeepSeek (vd) de forma determinista."""
    def get_c(v, idx):
        if not v:
            return None
        cid = f"C{idx}"
        for x in v.get("comun") or []:
            if str(x.get("id", "")).upper() == cid:
                return x
        return None

    def get_d(v, idx):
        if not v:
            return None
        did = f"D{idx}"
        for x in v.get("diferencias") or []:
            if str(x.get("id", "")).upper() == did:
                return x
        return None

    # Titular: estricto (si cualquiera detecta problema, lo reemplaza o marca)
    tg = (vg or {}).get("titular") or {}
    td = (vd or {}).get("titular") or {}
    est_tg = tg.get("estado", "ok")
    est_td = td.get("estado", "ok")
    mg_t = norm_medios(tg.get("medios"), medios_validos)
    md_t = norm_medios(td.get("medios"), medios_validos)

    titular_final = sintesis["titular"]
    titular_accion = "ok"
    if est_tg != "ok" or est_td != "ok":
        # Preferimos correccion de Gemma si existe y estado!=ok, sino DeepSeek
        corr = None
        if est_tg != "ok" and tg.get("correccion"):
            corr = tg["correccion"]
            titular_accion = f"gemma:{est_tg}"
        elif est_td != "ok" and td.get("correccion"):
            corr = td["correccion"]
            titular_accion = f"deepseek:{est_td}"
        else:
            titular_accion = f"flag(g={est_tg},d={est_td})"
        if corr:
            titular_final = corr

    comun_final = []
    comun_bajas = []
    comun_flags = []
    for i, oracion in enumerate(sintesis["comun"]):
        cg = get_c(vg, i) or {}
        cd = get_c(vd, i) or {}
        est_g = cg.get("estado", "ok")
        est_d = cd.get("estado", "ok")
        mg = norm_medios(cg.get("medios"), medios_validos)
        md = norm_medios(cd.get("medios"), medios_validos)
        union_m = mg | md

        if modo == "union_conservadora":
            # Proteger oraciones con >=2 medios validos salvo que AMBOS digan conflicto/pronostico/sin_respaldo
            # O que uno diga parcial/solo_un_medio y el otro NO aporte un 2do medio real
            problemas_graves = {"conflicto", "pronostico_o_opinion", "sin_respaldo"}
            if est_g in problemas_graves and est_d in problemas_graves:
                comun_bajas.append((f"C{i}", oracion, f"ambos:{est_g}/{est_d}", sorted(union_m)))
            elif len(union_m) < 2 and (est_g != "ok" or est_d != "ok"):
                comun_bajas.append((f"C{i}", oracion, f"union<2({est_g}/{est_d})", sorted(union_m)))
            elif (est_g == "parcial" or est_d == "parcial") and not (est_g == "ok" and len(mg) >= 2 and est_d == "ok" and len(md) >= 2):
                # Si al menos uno detecta 'parcial', usamos su correccion o marcamos
                corr = (cg.get("correccion") if est_g == "parcial" else None) or (cd.get("correccion") if est_d == "parcial" else None)
                comun_flags.append((f"C{i}", oracion, f"parcial({est_g}/{est_d})", sorted(mg), sorted(md), corr))
                comun_final.append(corr if corr else oracion)
            elif est_g != "ok" or est_d != "ok":
                comun_flags.append((f"C{i}", oracion, f"desacuerdo({est_g}/{est_d})", sorted(mg), sorted(md), None))
                comun_final.append(oracion)
            else:
                comun_final.append(oracion)

    difs_final = []
    difs_cambios = []
    for j, d in enumerate(sintesis["diferencias"]):
        dg = get_d(vg, j) or {}
        dd = get_d(vd, j) or {}
        rg = dg.get("respaldado", True)
        rd = dd.get("respaldado", True)
        q_corr = dg.get("quien_corregido") or dd.get("quien_corregido")
        t_corr = dg.get("texto_corregido") or dd.get("texto_corregido")
        if rg is False and rd is False and not (q_corr or t_corr):
            difs_cambios.append((f"D{j}", "baja_ambos", d, dg.get("motivo"), dd.get("motivo")))
        elif q_corr or t_corr:
            nd = {"quien": q_corr or d["quien"], "texto": t_corr or d["texto"]}
            difs_cambios.append((f"D{j}", "corrige", d, nd, dg.get("motivo"), dd.get("motivo")))
            difs_final.append(nd)
        elif rg is False or rd is False:
            difs_cambios.append((f"D{j}", "flag_uno", d, dg.get("motivo"), dd.get("motivo")))
            difs_final.append(d)
        else:
            difs_final.append(d)

    return dict(
        titular=titular_final,
        titular_accion=titular_accion,
        titular_g=tg,
        titular_d=td,
        comun=comun_final,
        comun_bajas=comun_bajas,
        comun_flags=comun_flags,
        diferencias=difs_final,
        difs_cambios=difs_cambios,
    )


def main():
    plan = {p["n"]: p for p in json.loads((SIMPLE / "plan.json").read_text())}
    entradas = json.loads((SIMPLE / "entradas.json").read_text())
    veredictos, gasto, errs = cargar_veredictos()
    print("=== GASTO USD ===", dict(gasto), "TOTAL:", round(sum(gasto.values()), 6))
    print("=== ERRORES JSON/HTTP ===", len(errs), errs)

    print("\n=== INSPECCIÓN DE CASOS CLAVE ===")
    claves = [2, 17, 22, 24, 27, 30, 33, 40, 42, 45, 46, 48, 51, 59, 60]
    for n in claves:
        s = extraer_sintesis(n)
        medios_v = extraer_medios_caso(entradas[plan[n]["caso"]]["prompt"])
        res = aplicar_regla(s, veredictos[n].get("gemma"), veredictos[n].get("deepseek"), medios_v)
        print(f"\n--- n={n:02} ({plan[n]['caso']}, orig={plan[n]['modelo'].split('/')[-1]}) ---")
        print(f"  T orig : {s['titular']}")
        print(f"  T final: {res['titular']}  [{res['titular_accion']}]")
        if res["titular_accion"] != "ok":
            print(f"    gemma_T   : {res['titular_g']}")
            print(f"    deepseek_T: {res['titular_d']}")
        for x in res["comun_bajas"]:
            print(f"  BAJA {x[0]} ({x[2]}, m={x[3]}): {x[1]}")
        for x in res["comun_flags"]:
            print(f"  FLAG {x[0]} ({x[2]}, g={x[3]}, d={x[4]}): {x[1]}")
            if x[5]:
                print(f"    -> corr: {x[5]}")
        for x in res["difs_cambios"]:
            print(f"  DIF  {x[0]} ({x[1]}): {x[2:4]}")


if __name__ == "__main__":
    main()
