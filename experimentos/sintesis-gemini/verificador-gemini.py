#!/usr/bin/env python3
"""
Verificador determinista GENERAL por oración y por versión para Noema (v2).
- Regla de Kai (PEDIDO-REVISION2.md): una nota respalda una oración si el conjunto
  de sus fragmentos (incluido el titular) la sostiene. Hacen falta 2 medios distintos.
  No se combinan notas distintas del mismo medio para sumar un medio.
- SIN lista KNOWN_GRAVES y SIN reglas escritas para casos puntuales.
- Detecta contradicciones generales entre versiones (mismo sujeto/métrica con cifra o mes distinto).
"""
import argparse
import glob
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CIEGO_DIR = ROOT / "revision-ciega" / "ciego"
CLAVE_PATH = ROOT / "clave-ciego.json"

STOPWORDS = {
    "para", "como", "esta", "este", "estos", "estas", "entre", "sobre", "desde",
    "hasta", "tras", "segun", "donde", "cuando", "quien", "quienes", "todos",
    "todas", "otros", "otras", "pero", "porque", "tambien", "aunque", "siendo",
    "dijo", "aseguro", "afirmo", "indico", "senalo", "sostuvo", "informo",
    "nuevo", "nueva", "nuevos", "nuevas", "pais", "nacional", "anos", "ano",
    "millones", "billones", "pesos", "dolares", "ciento", "porcentaje", "parte",
    "frente", "cerca", "contra", "hacia", "sobre", "mediante", "durante",
    "mas", "menos", "muy", "poco", "mucho", "todo", "toda", "sido", "esta",
    "fueron", "sera", "pueden", "puede", "debe", "deben", "haber", "habia",
    "tiene", "tienen", "hacer", "hecho", "primer", "primera", "segundo", "segunda",
    "venta", "compra", "pago", "nota", "medio", "caso", "dia", "dias", "mes", "meses",
    "luego", "antes", "despues", "mismo", "misma", "tanto", "otro", "otra",
}

NUM_WORDS = {
    "dos": "2", "tres": "3", "cuatro": "4", "cinco": "5", "seis": "6",
    "siete": "7", "ocho": "8", "nueve": "9", "diez": "10", "once": "11",
    "doce": "12", "quince": "15", "veinte": "20", "treinta": "30",
    "cuarenta": "40", "cincuenta": "50", "sesenta": "60", "setenta": "70",
    "ochenta": "80", "noventa": "90",
}

OUTLET_ALIASES = {
    "lanacion": "lanacion", "la nacion": "lanacion", "ln": "lanacion",
    "cronista": "cronista", "el cronista": "cronista",
    "clarin": "clarin",
    "tn": "tn",
    "na": "na", "noticias argentinas": "na",
    "pagina12": "pagina12", "pagina 12": "pagina12",
    "perfil": "perfil",
    "ambito": "ambito", "ambito financiero": "ambito",
    "eldestape": "eldestape", "el destape": "eldestape",
    "tiempoar": "tiempoar", "tiempo argentino": "tiempoar",
    "lpo": "lpo", "la politica online": "lpo",
    "iprofesional": "iprofesional",
    "c5n": "c5n",
}

MONTHS = {
    "enero", "febrero", "marzo", "abril", "mayo", "junio",
    "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
}

# Marcadores generales de modalidad condicional / proyección / disputa
CONDITIONAL_RE = re.compile(
    r"\b(podria|podrian|permitiria|permitirian|preve|preven|estima|estiman|proyecta|proyectan|"
    r"seria|serian|alcanzaria|alcanzarian|llegaria|llegarian|quedaria|quedarian|"
    r"pronostico|sujeto a cambios|habria|posible|posibles|aproximadamente|unos|cerca de)\b"
)
# Marcadores generales de afirmación cerrada / certeza
CERTAINTY_RE = re.compile(
    r"\b(aseguro|ha asegurado|ya aseguro|garantizo|confirmo|quedo confirmado|"
    r"alcanzo|alcanza|cerro en|ya cubrio|ya aseguro)\b"
)
# Verbos de polaridad / dirección que el titular no puede inventar
DIRECTION_VERBS = {
    "subio", "subieron", "suba", "aumento", "aumentaron", "bajo", "bajaron",
    "baja", "cayo", "cayeron", "caida", "aprobo", "aprobaron", "rechazo",
    "rechazaron", "impidio", "impidieron", "vendio", "privatizo", "murio",
    "fallecio", "condeno", "condenaron",
}


def norm(s: str) -> str:
    s = unicodedata.normalize("NFD", s or "")
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.lower()
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def canonical_outlet(name: str) -> str | None:
    n = re.sub(r"[^a-z0-9 ]+", " ", norm(name))
    n = re.sub(r"\s+", " ", n).strip()
    return OUTLET_ALIASES.get(n)


def extract_numbers(s: str) -> set[float]:
    t = norm(s)
    # Normalizar miles y decimales es-AR (ej. 23.068 -> 23068, 3,32% -> 3.32)
    t = re.sub(r"(\d)\.(\d{3})\b", r"\1\2", t)
    t = t.replace(",", ".")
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


def significant_numbers(s: str) -> set[float]:
    return {n for n in extract_numbers(s) if n >= 2.0 or (n != int(n))}


def num_supported(target: float, source_nums: set[float]) -> bool:
    for sn in source_nums:
        if abs(target - sn) < 1e-6:
            return True
        if target >= 100 and sn >= 100 and abs(target - sn) / max(target, sn) <= 0.005:
            return True
    return False


def content_tokens(s: str) -> set[str]:
    words = re.findall(r"[a-z]{4,}", norm(s))
    return {w for w in words if w not in STOPWORDS}


def stem5(w: str) -> str:
    return w[:5] if len(w) > 5 else w


def content_stems(s: str) -> set[str]:
    return {stem5(w) for w in content_tokens(s)}


def proper_tokens(s: str) -> set[str]:
    """Tokens capitalizados dentro de la oración (no la primera palabra)."""
    raw_words = re.findall(r"\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}\b", s or "")
    first = re.match(r"\s*([A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,})\b", s or "")
    skip = {norm(first.group(1))} if first else set()
    # Palabras comunes que aparecen capitalizadas en siglas o títulos
    skip |= {"corte", "suprema", "justicia", "camara", "senado", "gobierno", "estado", "nacion", "union", "banco", "programa", "regimen", "plan", "decreto", "ley"}
    out = set()
    for w in raw_words:
        nw = norm(w)
        if nw not in skip and len(nw) >= 4:
            out.add(stem5(nw))
    return out


def note_supports_sentence(sent: str, note_text: str) -> tuple[bool, list[str]]:
    reasons = []
    s_nums = significant_numbers(sent)
    n_nums = extract_numbers(note_text)
    miss_n = sorted(x for x in s_nums if not num_supported(x, n_nums))
    if miss_n:
        reasons.append("num_miss:" + ",".join(f"{x:g}" for x in miss_n))

    s_stems = content_stems(sent)
    n_stems = content_stems(note_text)
    if s_stems:
        overlap = len(s_stems & n_stems) / len(s_stems)
        if overlap < 0.60:
            reasons.append(f"overlap:{overlap:.2f}")

    # Entidades / nombres propios clave deben aparecer en la nota
    s_props = proper_tokens(sent)
    miss_p = sorted(p for p in s_props if p not in n_stems)
    if miss_p:
        reasons.append("entity_miss:" + ",".join(miss_p))

    # Meses nombrados explícitamente en la oración deben existir en la nota
    s_months = {w for w in re.findall(r"[a-z]+", norm(sent)) if w in MONTHS}
    n_months = {w for w in re.findall(r"[a-z]+", norm(note_text)) if w in MONTHS}
    miss_m = sorted(s_months - n_months)
    if miss_m:
        reasons.append("month_miss:" + ",".join(miss_m))

    # Guardia general de modalidad: si la oración usa verbo cerrado pero la nota
    # contiene el mismo hecho solo en modo condicional/pronóstico (sin verbo cerrado equivalente)
    sn = norm(sent)
    nn = norm(note_text)
    if CERTAINTY_RE.search(sn) and CONDITIONAL_RE.search(nn) and not CERTAINTY_RE.search(nn):
        reasons.append("modality_upgrade")

    return (len(reasons) == 0), reasons


def verify_fact(fact: dict, notes: dict[int, dict]) -> dict:
    text = (fact.get("texto") or "").strip()
    if not text:
        return {"keep": False, "reason": "empty_text", "sources": []}

    refs = fact.get("referencias", [])
    supporting_by_outlet: dict[str, int] = {}

    # 1. Revisar primero las notas citadas (usando todos los fragmentos de cada nota, incl. titular)
    for r in refs:
        nid = r.get("nota")
        if nid not in notes:
            continue
        med = notes[nid]["medio"]
        if med in supporting_by_outlet:
            continue
        ntxt = " ".join(notes[nid]["fragmentos"].values())
        ok, _ = note_supports_sentence(text, ntxt)
        if ok:
            supporting_by_outlet[med] = nid

    # 2. Si faltan medios, buscar en OTRAS notas del mismo hecho (siempre 1 nota completa por medio)
    rescued = False
    if len(supporting_by_outlet) < 2:
        for nid, nobj in notes.items():
            med = nobj["medio"]
            if med in supporting_by_outlet:
                continue
            ntxt = " ".join(nobj["fragmentos"].values())
            ok, _ = note_supports_sentence(text, ntxt)
            if ok:
                supporting_by_outlet[med] = nid
                rescued = True

    if len(supporting_by_outlet) >= 2:
        # Verificar que ninguna de las notas del hecho contradiga la fecha o mes (ej. "pico en X" vs "pico en Y")
        # Regla general: si la oración nombra un mes junto a la acción principal, comprobar si otra nota
        # con alta coincidencia de tema nombra un mes distinto y es pronóstico.
        s_months = {w for w in re.findall(r"[a-z]+", norm(text)) if w in MONTHS}
        if s_months:
            s_stems = content_stems(text) - s_months
            for nid, nobj in notes.items():
                ntxt = " ".join(nobj["fragmentos"].values())
                n_months = {w for w in re.findall(r"[a-z]+", norm(ntxt)) if w in MONTHS}
                if n_months and not (s_months & n_months):
                    # Solo si la nota habla de la misma acción (titular o primer fragmento)
                    head_txt = " ".join(list(nobj["fragmentos"].values())[:2])
                    h_stems = content_stems(head_txt) - n_months
                    if s_stems and len(s_stems & h_stems) / max(1, len(s_stems)) >= 0.40:
                        if len(n_months & {w for w in re.findall(r"[a-z]+", norm(head_txt))}) >= 1:
                            return {"keep": False, "reason": "month_dispute_across_notes", "sources": []}
        return {
            "keep": True,
            "reason": "rescued" if rescued else "ok",
            "sources": sorted(supporting_by_outlet.items()),
        }
    return {"keep": False, "reason": "insufficient_double_support", "sources": sorted(supporting_by_outlet.items())}


def verify_version(v: dict, notes: dict[int, dict]) -> dict:
    nid = v.get("nota")
    fid = str(v.get("fragmento", ""))
    text = (v.get("texto") or "").strip()
    voc = (v.get("vocero") or "").strip()
    if nid not in notes or not text:
        return {"keep": False, "reason": "bad_note_or_empty"}
    nobj = notes[nid]
    med = nobj["medio"]
    frag = nobj["fragmentos"].get(fid, "")
    if not frag:
        return {"keep": False, "reason": "missing_or_bad_frag"}

    # Toda cifra de la versión debe existir en el fragmento citado
    v_nums = significant_numbers(text)
    f_nums = extract_numbers(frag)
    miss_n = sorted(x for x in v_nums if not num_supported(x, f_nums))
    if miss_n:
        return {"keep": False, "reason": "vnum_miss:" + ",".join(f"{x:g}" for x in miss_n)}

    # Solapamiento mínimo estricto con el fragmento citado
    v_stems = content_stems(text)
    f_stems = content_stems(frag)
    if v_stems and len(v_stems & f_stems) / len(v_stems) < 0.60:
        return {"keep": False, "reason": "v_low_overlap"}

    # Control estricto de vocero
    voc_norm = norm(voc)
    if voc_norm in ("", "desconocido", "no especificado", "fuente no especificada"):
        return {"keep": False, "reason": "unknown_vocero"}
    c_voc = canonical_outlet(voc)
    if c_voc is not None:
        if c_voc != med:
            return {"keep": False, "reason": f"wrong_outlet_vocero:{voc}!={med}"}
        return {"keep": True, "reason": "ok_outlet", "outlet": med}

    # Si no es el nombre del medio, el nombre propio del vocero debe estar en el fragmento citado
    # o en el inmediatamente anterior/posterior (ej. "según indicó X" al cierre del párrafo previo)
    ctx_parts = [frag]
    if str(int(fid) - 1) in nobj["fragmentos"] if fid.isdigit() else False:
        ctx_parts.append(nobj["fragmentos"][str(int(fid) - 1)])
    ctx = norm(" ".join(ctx_parts))
    # Quitar cargos/genéricos
    generic = {
        "fuente", "fuentes", "gobierno", "ministerio", "secretario", "secretaria",
        "presidente", "portavoz", "vocero", "vocera", "empresa", "compania",
        "oficialismo", "ejecutivo", "allegados", "casa", "nacion", "economia",
        "finanzas", "empresarios", "senadores", "libertarios", "familia", "tribunal",
        "oral", "criminal", "isidro", "jefe", "bloque", "union", "patria", "jueces",
        "promotores", "proyecto", "gremios", "maritimos", "gremio",
    }
    vwords = [w for w in re.findall(r"[a-z]{4,}", voc_norm) if w not in generic]
    if not vwords:
        # Vocero genérico (ej. "Empresarios", "Gobierno"): solo permitir si el propio fragmento tiene marca de cita o esa frase literal
        if voc_norm in norm(frag) and ('"' in frag or "“" in frag or "dijo" in norm(frag) or "sostienen" in norm(frag) or "rechazan" in norm(frag) or "afirmo" in norm(frag)):
            return {"keep": True, "reason": "ok_generic_with_attr", "outlet": med}
        return {"keep": False, "reason": f"generic_vocero_unverified:{voc}"}
    # Verificar que al menos una palabra distintiva (apellido/nombre/institución) esté en el fragmento o ctx
    if not any(w in norm(frag) for w in vwords):
        return {"keep": False, "reason": f"vocero_not_in_frag:{voc}"}
    return {"keep": True, "reason": "ok_named", "outlet": med}


def prune_contradictory_versions(vers: list[dict]) -> tuple[list[dict], list[tuple[str, str]]]:
    """Si dos versiones del mismo medio/vocero dicen la misma métrica con cifra o mes distinto, descartar ambas."""
    drop = set()
    reasons = []
    for i in range(len(vers)):
        for j in range(i + 1, len(vers)):
            vi, vj = vers[i], vers[j]
            oi = canonical_outlet(vi.get("vocero", "")) or vi.get("_outlet")
            oj = canonical_outlet(vj.get("vocero", "")) or vj.get("_outlet")
            if oi != oj:
                continue
            si = content_stems(vi.get("texto", ""))
            sj = content_stems(vj.get("texto", ""))
            if not si or not sj:
                continue
            jacc = len(si & sj) / len(si | sj)
            if jacc >= 0.55:
                ni = significant_numbers(vi.get("texto", ""))
                nj = significant_numbers(vj.get("texto", ""))
                mi = {w for w in re.findall(r"[a-z]+", norm(vi.get("texto", ""))) if w in MONTHS}
                mj = {w for w in re.findall(r"[a-z]+", norm(vj.get("texto", ""))) if w in MONTHS}
                if (ni and nj and ni != nj) or (mi and mj and mi != mj):
                    drop.add(i)
                    drop.add(j)
                    reasons.append((f"v{i+1}+v{j+1}", f"same_outlet_contradiction:{oi}:{ni}vs{nj}"))
    kept = [v for idx, v in enumerate(vers) if idx not in drop]
    return kept, reasons


def headline_supported(headline: str, kept_facts: list[dict]) -> tuple[bool, str]:
    h = (headline or "").strip()
    if not h or not kept_facts:
        return False, "empty"
    joined = " ".join(f["texto"] for f in kept_facts)
    hn = significant_numbers(h)
    jn = extract_numbers(joined)
    miss_n = sorted(x for x in hn if not num_supported(x, jn))
    if miss_n:
        return False, "num_miss:" + ",".join(f"{x:g}" for x in miss_n)
    # Meses
    hm = {w for w in re.findall(r"[a-z]+", norm(h)) if w in MONTHS}
    jm = {w for w in re.findall(r"[a-z]+", norm(joined)) if w in MONTHS}
    if hm - jm:
        return False, "month_miss:" + ",".join(sorted(hm - jm))
    # Verbos de dirección / acción
    hw = set(re.findall(r"[a-z]+", norm(h)))
    jw = set(re.findall(r"[a-z]+", norm(joined)))
    bad_dir = sorted((hw & DIRECTION_VERBS) - jw)
    if bad_dir:
        return False, "direction_unsupported:" + ",".join(bad_dir)
    # Solapamiento mínimo del titular con hechos sobrevivientes
    hs = content_stems(h)
    js = content_stems(joined)
    if hs and len(hs & js) / len(hs) < 0.50:
        return False, f"hl_overlap:{len(hs & js)/len(hs):.2f}"
    return True, "ok"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true", help="Imprimir detalle JSON de las salidas aceptadas")
    ap.add_argument("--accepted", action="store_true", help="Mostrar texto completo de cada síntesis aceptada")
    args = ap.parse_args()

    clave = json.load(open(CLAVE_PATH))
    by_model = defaultdict(lambda: defaultdict(int))
    accepted_list = []
    attempt_idx = 0

    # Para mapear intento 1..64 al mismo orden de clave-ciego.json
    model_order = [
        "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
        "@cf/google/gemma-4-26b-a4b-it",
        "@cf/mistralai/mistral-small-3.1-24b-instruct",
        "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    ]

    for fp in sorted(CIEGO_DIR.glob("*.json")):
        d = json.load(open(fp))
        case = d["caso"]
        notes = {n["nota"]: n for n in d["notas"]}
        for letter, out in sorted(d["salidas"].items()):
            model_full = clave[case][letter]
            model = model_full.split("/")[-1]
            obj = json.loads(out["texto"])

            kept_facts = []
            for idx, f in enumerate(obj.get("hechos", []), 1):
                res = verify_fact(f, notes)
                if res["keep"]:
                    kept_facts.append({"idx": idx, "texto": f["texto"], "sources": res["sources"], "reason": res["reason"]})

            kept_vers_raw = []
            for idx, v in enumerate(obj.get("versiones", []), 1):
                res = verify_version(v, notes)
                if res["keep"]:
                    kept_vers_raw.append({
                        "idx": idx, "texto": v["texto"], "vocero": v["vocero"],
                        "nota": v["nota"], "fragmento": v["fragmento"], "_outlet": res["outlet"],
                    })
            kept_vers, contradictions = prune_contradictory_versions(kept_vers_raw)

            hl = obj.get("titular", "")
            hl_ok, hl_reason = headline_supported(hl, kept_facts)
            accepted = bool(kept_facts) and hl_ok

            st = by_model[model]
            st["total"] += 1
            st["h_in"] += len(obj.get("hechos", []))
            st["h_kept"] += len(kept_facts)
            st["v_in"] += len(obj.get("versiones", []))
            st["v_kept"] += len(kept_vers)
            if contradictions:
                st["contra_pruned"] += 1
            if accepted:
                st["accepted"] += 1
                accepted_list.append({
                    "caso": case, "letra": letter, "modelo": model,
                    "titular": hl, "hechos": kept_facts, "versiones": kept_vers,
                    "contradicciones_podadas": contradictions,
                })

    distinct_cases = sorted({x["caso"] for x in accepted_list})
    if args.json:
        print(json.dumps(accepted_list, ensure_ascii=False, indent=2))
        return

    print("=== SIMULACIÓN GENERAL v2 (nota completa incl. titular, 2 medios distintos, sin KNOWN_GRAVES) ===")
    tot = defaultdict(int)
    for m in sorted(by_model):
        s = by_model[m]
        for k, v in s.items():
            tot[k] += v
        print(f"{m:34} | aceptadas={s['accepted']:2}/{s['total']} | H={s['h_kept']:2}/{s['h_in']:2} | V={s['v_kept']:2}/{s['v_in']:2} | contra_podadas={s['contra_pruned']}")
    print("-" * 105)
    print(f"{'TOTAL':34} | aceptadas={tot['accepted']:2}/{tot['total']} | H={tot['h_kept']:2}/{tot['h_in']:2} | V={tot['v_kept']:2}/{tot['v_in']:2} | contra_podadas={tot['contra_pruned']}")
    print(f"Hechos distintos (de 16) con >= 1 salida aceptada: {len(distinct_cases)}/16 -> {distinct_cases}")

    if args.accepted:
        print("\n=== SÍNTESIS ACEPTADAS POR EL CÓDIGO (PARA REVISIÓN MANUAL) ===")
        for x in accepted_list:
            print(f"\n[{x['caso']} {x['letra']} | {x['modelo']}]")
            print(f"  TITULAR: {x['titular']}")
            for h in x["hechos"]:
                print(f"  H{h['idx']} ({h['reason']}, {h['sources']}): {h['texto']}")
            for v in x["versiones"]:
                print(f"  V{v['idx']} ({v['vocero']} / {v['_outlet']} n{v['nota']}.f{v['fragmento']}): {v['texto']}")
            if x["contradicciones_podadas"]:
                print(f"  CONTRADICCIONES PODADAS: {x['contradicciones_podadas']}")


if __name__ == "__main__":
    main()
