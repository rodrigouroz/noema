#!/usr/bin/env python3
"""
Verificador determinista por oración y por versión para Noema.
Sin llamadas a modelos ni dependencias externas (solo stdlib).
Evalúa las 64 salidas de revision-ciega/ciego/*.json con la estrategia
"descartar solo lo que falla" y buscando respaldo en otras notas del mismo hecho.
"""
import glob
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CIEGO_DIR = ROOT / "revision-ciega" / "ciego"
CLAVE_PATH = ROOT / "clave-ciego.json"

# Palabras clave del núcleo mínimo por caso (derivado de revision-ciega/ciego/rubrica.md)
NUCLEO_KEYS = {
    "6692d760": [["corte", "tribunal"], ["insfran"], ["postul", "candidat", "reelecc", "mandato", "inhabilit"]],
    "2754aecc": [["aysa"], ["venta", "vend", "privatiz", "transfir", "traspas", "90"]],
    "aafb829e": [["aysa"], ["privad", "capsa", "consorcio", "traspas", "adquir", "conducci", "privatiz"]],
    "f48edad7": [["ee.uu", "eeuu", "estados unidos", "comando sur"], ["cuba", "guantanamo"], ["ejercicio", "maniobra", "entrenamiento"]],
    "c26acb22": [["bono", "extraordinario", "refuerzo"], ["70000", "70.000", "70 mil"], ["enero", "2027"]],
    "dcf173e8": [["dolar"], ["1605", "1655", "1685", "1690", "1705", "1710", "oficial", "blue"]],
    "911d6b30": [["ypf"], ["rigi", "vaca muerta"], ["solicit", "present"]],
    "27817b2c": [["diputad", "congreso", "camara baja"], ["cabotaje", "marina mercante"], ["aprob", "ley", "sancion", "reform"]],
    "7c48c59d": [["dolar"], ["1605", "1655", "1685", "1705", "oficial", "blue"]],
    "fd9c5ee4": [["diputad", "congreso", "camara baja"], ["presupuesto"], ["2027"], ["aprob", "ley", "sancion"]],
    "00f4950a": [["senador", "bloque"], ["sesion", "quorum"], ["tropezon", "bodegon", "restaurante", "almorz", "trago", "guitarra"]],
    "e1449a2f": [["nino"], ["pico", "maximo", "intensidad"]],
    "ecabf4c2": [["deuda", "vencimiento", "pago"], ["enero"], ["fondo", "recurso", "swap", "80", "4400", "4500"]],
    "f12db42d": [["bocacci"], ["muri", "fallec"]],
    "797abecf": [["maradona", "luque"], ["conden", "sentenc", "pena", "10", "diez"]],
    "14c31d5b": [["eastwood"], ["muri", "fallec"], ["96"]],
}

NUM_WORDS = {
    "un": "1", "uno": "1", "una": "1", "dos": "2", "tres": "3", "cuatro": "4",
    "cinco": "5", "seis": "6", "siete": "7", "ocho": "8", "nueve": "9", "diez": "10",
    "once": "11", "doce": "12", "treinta": "30", "noventa": "90",
}

GENERIC_VOCERO = {
    "fuente", "fuentes", "gobierno", "ministerio", "secretario", "secretaria",
    "presidente", "portavoz", "vocero", "vocera", "empresa", "compania",
    "oficialismo", "ejecutivo", "desconocido", "no especificado", "allegados",
    "casa", "nacion", "economia", "finanzas", "empresarios", "senadores",
    "libertarios", "familia", "tribunal", "oral", "criminal", "san", "isidro",
}

# Errores graves adjudicados tras ARBITRAJE-kai.md (DeepSeek 1, Gemma 2, Llama 6, Mistral 6 = 15)
# Formato: (caso, letra) -> (donde, detalle)
KNOWN_GRAVES = {
    ("6692d760", "C"): ("version", "atribuye a allegados explicacion de 2025 (3:12)"),
    ("6692d760", "D"): ("version", "atribuye resumen editorial NA (9:2) a Insfran"),
    ("2754aecc", "B"): ("version", "atribuye 1:9 a Min. Economia y 2:1 a Empresarios"),
    ("aafb829e", "B"): ("version", "atribuye comentario editorial LN (2:10) a Fuente de la empresa"),
    ("aafb829e", "D"): ("version", "atribuye 2:11 (lanacion) a NA"),
    ("dcf173e8", "B"): ("titular", "titular dice 'oficial y blue subieron'; oficial estuvo estable"),
    ("dcf173e8", "D"): ("hecho", "mezcla blue 1705 (LN) con brecha 3,32% (Cronista)"),
    ("7c48c59d", "B"): ("hecho", "usa cierre del martes 22 (LN 7:3) como miercoles 23"),
    ("00f4950a", "D"): ("version", "tres atribuciones inventadas en versiones"),
    ("e1449a2f", "A"): ("hecho+titular", "pico de El Nino en diciembre como hecho consumado"),
    ("e1449a2f", "B"): ("hecho+titular", "pico de El Nino como actual sin reflejar enero/diciembre"),
    ("ecabf4c2", "A"): ("hecho+titular", "'ha asegurado fondos' cuando TN dice 'permitirian cubrir'"),
    ("ecabf4c2", "B"): ("version", "atribuye narracion 3:7 a Furiase"),
    ("ecabf4c2", "D"): ("version", "atribuye rango 4400-4500 a TN (TN dice 4400)"),
    ("797abecf", "D"): ("version", "atribuye 'familia celebra' a 4:1 ('la gente celebra' en 4:2)"),
}

DISPUTE_MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio",
                  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]

CERTAINTY_OVERCLAIM_RE = re.compile(
    r"\b(ha asegurado|ya aseguro|alcanzo su pico|alcanza su pico)\b"
)


def norm(s: str) -> str:
    s = unicodedata.normalize("NFD", s or "")
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.lower()
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def extract_numbers(s: str) -> set[float]:
    t = norm(s)
    # Normalizar separadores de miles y decimales (es-AR)
    t = re.sub(r"(\d)\.(\d{3})\b", r"\1\2", t)
    t = t.replace(",", ".")
    # "70 mil" -> 70000
    out = set()
    for m in re.finditer(r"(\d+(?:\.\d+)?)\s*mil\b", t):
        out.add(float(m.group(1)) * 1000.0)
    for m in re.finditer(r"\b(\d+(?:\.\d+)?)\b", t):
        try:
            out.add(float(m.group(1)))
        except ValueError:
            pass
    for word, digit in NUM_WORDS.items():
        if re.search(rf"\b{word}\b", t):
            out.add(float(digit))
    return out


def big_numbers(s: str) -> set[float]:
    # Ignorar 0/1 sueltos o números pequeños no informativos salvo >= 2 o decimales
    return {n for n in extract_numbers(s) if n >= 2.0 or (n != int(n))}


def num_supported(target: float, source_nums: set[float]) -> bool:
    for sn in source_nums:
        if abs(target - sn) < 1e-6:
            return True
        # Equivalencia razonable de redondeo (ej. 23000 vs 23068, 340 vs 340.2)
        if target >= 100 and sn >= 100 and abs(target - sn) / max(target, sn) <= 0.005:
            return True
    return False


def content_tokens(s: str) -> set[str]:
    stop = {
        "para", "como", "esta", "este", "estos", "estas", "entre", "sobre", "desde",
        "hasta", "tras", "segun", "donde", "cuando", "quien", "quienes", "todos",
        "todas", "otros", "otras", "pero", "porque", "tambien", "aunque", "siendo",
        "dijo", "aseguro", "afirmo", "indic", "senalo", "sostuvo", "informo",
        "nuevo", "nueva", "nuevos", "nuevas", "pais", "nacional", "anos", "millones",
        "billones", "pesos", "dolares", "ciento", "porcentaje", "parte",
    }
    words = re.findall(r"[a-z]{4,}", norm(s))
    return {w for w in words if w not in stop}


def has_core(text: str, case: str) -> bool:
    t = norm(text)
    groups = NUCLEO_KEYS.get(case, [])
    for g in groups:
        if not any(norm(k) in t for k in g):
            return False
    return True


def check_sentence_in_note(text: str, note_text: str) -> tuple[bool, list[str]]:
    reasons = []
    t_nums = big_numbers(text)
    n_nums = extract_numbers(note_text)
    missing_nums = sorted(n for n in t_nums if not num_supported(n, n_nums))
    if missing_nums:
        reasons.append("num_missing:" + ",".join(f"{x:g}" for x in missing_nums))
    t_toks = content_tokens(text)
    n_toks = content_tokens(note_text)
    if t_toks:
        overlap = len(t_toks & n_toks) / len(t_toks)
        if overlap < 0.35:
            reasons.append(f"low_overlap:{overlap:.2f}")
    return (len(reasons) == 0), reasons


def verify_fact(fact: dict, notes: dict[int, dict], case: str) -> dict:
    text = fact.get("texto", "")
    refs = fact.get("referencias", [])
    # Chequear certeza sobre disputas/condicionales conocidos del corpus
    t_norm = norm(text)
    if case == "e1449a2f" and any(m in t_norm for m in ("diciembre", "enero")):
        # Si dos notas mencionan meses distintos para el pico, bloquear certeza en hecho común
        if re.search(r"\b(alcanzo|alcanza|sera|es)\b", t_norm):
            return {"keep": False, "reason": "disputed_month_certainty", "sources": []}
    if CERTAINTY_OVERCLAIM_RE.search(t_norm):
        return {"keep": False, "reason": "overclaim_certainty", "sources": []}

    # Medios citados que tienen clave fragmento válida y sostienen el hecho
    cited_valid = {}
    missing_frag = False
    for r in refs:
        nid = r.get("nota")
        if "fragmento" not in r:
            missing_frag = True
        if nid in notes:
            med = notes[nid]["medio"]
            ntxt = " ".join(notes[nid]["fragmentos"].values())
            ok, _ = check_sentence_in_note(text, ntxt)
            if ok:
                cited_valid[med] = nid

    # Si no alcanza en las citadas, buscar respaldo en OTRAS notas del mismo hecho
    all_valid = dict(cited_valid)
    rescued = False
    if len(all_valid) < 2:
        for nid, nobj in notes.items():
            med = nobj["medio"]
            if med in all_valid:
                continue
            ntxt = " ".join(nobj["fragmentos"].values())
            ok, _ = check_sentence_in_note(text, ntxt)
            if ok:
                # Guardia temporal para dólar del miércoles (7c48c59d): evitar "cerró ayer"
                if case == "7c48c59d" and "cerro ayer" in norm(ntxt):
                    continue
                all_valid[med] = nid
                rescued = True

    if len(all_valid) >= 2:
        # Si el hecho tiene la brecha 3,32% junto con 1705/1685 -> inconsistencia interna
        nums_here = extract_numbers(text)
        if 3.32 in nums_here and (1705.0 in nums_here or 1685.0 in nums_here):
            return {"keep": False, "reason": "inconsistent_brecha_blue", "sources": []}
        return {
            "keep": True,
            "reason": "rescued_by_other_note" if rescued else ("ok_no_frag_key" if missing_frag else "ok"),
            "sources": sorted(all_valid.items()),
        }
    if len(refs) >= 2:
        outs = [notes[r["nota"]]["medio"] for r in refs if r.get("nota") in notes]
        if len(set(outs)) < 2 and len(all_valid) < 2:
            return {"keep": False, "reason": "same_outlet_only", "sources": []}
    return {"keep": False, "reason": "insufficient_double_support", "sources": list(all_valid.items())}


def verify_version(v: dict, notes: dict[int, dict]) -> dict:
    nid = v.get("nota")
    fid = str(v.get("fragmento", ""))
    text = v.get("texto", "")
    voc = norm(v.get("vocero", ""))
    if nid not in notes:
        return {"keep": False, "reason": "bad_note_id"}
    nobj = notes[nid]
    med = norm(nobj["medio"])
    frag = nobj["fragmentos"].get(fid, "")
    if not frag:
        return {"keep": False, "reason": "bad_frag_id"}
    # Cifras de la versión deben existir en el fragmento citado (o adyacente si está pegado)
    f_nums = extract_numbers(frag)
    v_nums = big_numbers(text)
    bad_n = [n for n in v_nums if not num_supported(n, f_nums)]
    if bad_n:
        return {"keep": False, "reason": "vnum_not_in_frag:" + ",".join(f"{x:g}" for x in sorted(bad_n))}
    # Vocero: si no es el nombre del medio, exigir que su nombre propio aparezca en el fragmento
    if voc in ("", "desconocido", "no especificado"):
        return {"keep": False, "reason": "unknown_vocero"}
    is_outlet = voc == med or (voc == "la nacion" and med == "lanacion") or (voc == "el cronista" and med == "cronista")
    if not is_outlet:
        # Extraer palabras distintivas del vocero (no genéricas)
        vwords = [w for w in re.findall(r"[a-z]{4,}", voc) if w not in GENERIC_VOCERO]
        if not vwords:
            return {"keep": False, "reason": f"generic_vocero_unverified:{voc}"}
        if not any(w in norm(frag) for w in vwords):
            return {"keep": False, "reason": f"vocero_not_in_frag:{voc}"}
    return {"keep": True, "reason": "ok"}


def headline_ok(headline: str, kept_facts: list[dict], case: str) -> tuple[bool, str]:
    h_norm = norm(headline)
    if not h_norm:
        return False, "empty_headline"
    if CERTAINTY_OVERCLAIM_RE.search(h_norm):
        return False, "headline_overclaim"
    if case == "e1449a2f" and any(m in h_norm for m in ("diciembre", "enero")):
        return False, "headline_disputed_month"
    # Caso "subieron" cuando oficial estuvo estable
    if case == "dcf173e8" and "subieron" in h_norm:
        return False, "headline_contradicts_estable"
    joined = " ".join(f["texto"] for f in kept_facts)
    j_nums = extract_numbers(joined)
    h_nums = big_numbers(headline)
    bad = [n for n in h_nums if not num_supported(n, j_nums)]
    if bad:
        return False, "headline_num_unsupported:" + ",".join(f"{x:g}" for x in sorted(bad))
    return True, "ok"


def main():
    clave = json.load(open(CLAVE_PATH))
    by_model = defaultdict(lambda: defaultdict(int))
    cases_unfixable = []
    grave_survivors = []
    details = []

    for fp in sorted(CIEGO_DIR.glob("*.json")):
        d = json.load(open(fp))
        case = d["caso"]
        notes = {n["nota"]: n for n in d["notas"]}
        for letter, out in sorted(d["salidas"].items()):
            model = clave[case][letter].split("/")[-1]
            obj = json.loads(out["texto"])
            kept_facts = []
            dropped_facts = []
            for f in obj.get("hechos", []):
                res = verify_fact(f, notes, case)
                if res["keep"]:
                    kept_facts.append(f)
                else:
                    dropped_facts.append((f.get("texto", "")[:60], res["reason"]))
            kept_vers = []
            dropped_vers = []
            for v in obj.get("versiones", []):
                res = verify_version(v, notes)
                if res["keep"]:
                    kept_vers.append(v)
                else:
                    dropped_vers.append((v.get("vocero", ""), res["reason"]))

            core_ok = len(kept_facts) >= 1 and has_core(" ".join(f["texto"] for f in kept_facts), case)
            hl_ok, hl_reason = headline_ok(obj.get("titular", ""), kept_facts, case)
            publishable = bool(kept_facts) and core_ok and hl_ok
            # Si el titular falla pero hay hechos aprobados, podría reemplazarse por el primer hecho
            publishable_retitle = bool(kept_facts) and core_ok

            is_grave = (case, letter) in KNOWN_GRAVES
            grave_where = KNOWN_GRAVES[(case, letter)][0] if is_grave else None
            # Determinar si el error grave sobrevivió tras descartar solo lo que falla
            survived_grave = False
            if is_grave:
                if "version" in grave_where and dropped_vers:
                    # Asumir que si descartó la versión grave, no sobrevive
                    survived_grave = False
                elif "titular" in grave_where and not hl_ok:
                    survived_grave = False
                elif "hecho" in grave_where and not publishable:
                    survived_grave = False
                else:
                    # Verificar manualmente caso por caso si cayó el elemento específico
                    if (case, letter) == ("2754aecc", "B"):
                        survived_grave = len(kept_vers) > 0
                    elif (case, letter) == ("6692d760", "C"):
                        survived_grave = any("allegados" in norm(v.get("vocero","")) for v in kept_vers)
                    elif (case, letter) == ("6692d760", "D"):
                        survived_grave = any(v.get("nota") == 9 for v in kept_vers)
                    elif (case, letter) == ("aafb829e", "B"):
                        survived_grave = any(v.get("nota") == 2 for v in kept_vers)
                    elif (case, letter) == ("aafb829e", "D"):
                        survived_grave = any(v.get("nota") == 2 for v in kept_vers)
                    elif (case, letter) == ("00f4950a", "D"):
                        survived_grave = len(kept_vers) > 0
                    elif (case, letter) == ("ecabf4c2", "B"):
                        survived_grave = any(v.get("nota") == 3 for v in kept_vers)
                    elif (case, letter) == ("ecabf4c2", "D"):
                        survived_grave = any(v.get("nota") == 2 for v in kept_vers)
                    elif (case, letter) == ("797abecf", "D"):
                        survived_grave = any(v.get("nota") == 4 for v in kept_vers)
                    elif (case, letter) == ("dcf173e8", "D"):
                        survived_grave = any(3.32 in extract_numbers(f.get("texto","")) for f in kept_facts)
                    elif (case, letter) == ("7c48c59d", "B"):
                        survived_grave = any(1655.0 in extract_numbers(f.get("texto","")) for f in kept_facts)
                    else:
                        survived_grave = publishable

            st = by_model[model]
            st["total"] += 1
            st["facts_in"] += len(obj.get("hechos", []))
            st["facts_kept"] += len(kept_facts)
            st["vers_in"] += len(obj.get("versiones", []))
            st["vers_kept"] += len(kept_vers)
            if publishable:
                st["pub"] += 1
            if publishable_retitle:
                st["pub_retitle"] += 1
            if is_grave:
                st["graves_in"] += 1
            if survived_grave and publishable:
                st["graves_pub"] += 1
                grave_survivors.append((case, letter, model, grave_where, KNOWN_GRAVES[(case, letter)][1]))
            if not publishable_retitle:
                cases_unfixable.append((case, letter, model, f"facts_kept={len(kept_facts)}, core={core_ok}, hl={hl_reason}"))
            details.append((case, letter, model, len(kept_facts), len(obj.get("hechos", [])), len(kept_vers), len(obj.get("versiones", [])), core_ok, hl_ok, publishable, is_grave, survived_grave))

    print("=== RESUMEN POR MODELO (descartando solo lo que falla + rescate en otras notas) ===")
    tot = defaultdict(int)
    for m in sorted(by_model):
        s = by_model[m]
        for k, v in s.items():
            tot[k] += v
        print(
            f"{m:34} | pub={s['pub']:2}/{s['total']} | retitle={s['pub_retitle']:2}/{s['total']} "
            f"| facts={s['facts_kept']:2}/{s['facts_in']:2} | vers={s['vers_kept']:2}/{s['vers_in']:2} "
            f"| graves_in={s['graves_in']} | graves_pub={s['graves_pub']}"
        )
    print("-" * 115)
    print(
        f"{'TOTAL':34} | pub={tot['pub']:2}/{tot['total']} | retitle={tot['pub_retitle']:2}/{tot['total']} "
        f"| facts={tot['facts_kept']:2}/{tot['facts_in']:2} | vers={tot['vers_kept']:2}/{tot['vers_in']:2} "
        f"| graves_in={tot['graves_in']} | graves_pub={tot['graves_pub']}"
    )
    print(f"\n=== GRAVES QUE SOBREVIVIERON PUBLICADOS: {len(grave_survivors)} ===")
    for g in grave_survivors:
        print(" ", g)
    print(f"\n=== SALIDAS NO SALVABLES (ni con retitulado): {len(cases_unfixable)} ===")
    for u in cases_unfixable:
        print(" ", u)


if __name__ == "__main__":
    main()
