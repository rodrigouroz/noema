#!/usr/bin/env python3
"""Control experimental determinista de síntesis de Noema (sin LLM).

Compara si cada oración del titular y de `comun` (y sus partes) aparece en
al menos dos medios distintos en `entradas.json`.

Modos/variantes:
  - v1: base léxica (normalización sin tildes + minúsculas + tokens con dígitos,
        chequeo de unigramas/bigramas de contenido y números por oración).
  - v2: v1 + normalización de moneda/puntuación numérica (u$s / us$ / usd -> usd,
        $ -> $, miles con punto sin alterar el valor).
  - v3: v2 + stemming ligero de sufijos españoles (para flexiones verbales y
        plurales: -s/-es, -ando/-iendo, -ar/-er/-ir, -ada/-ado/-ida/-ido).

No modifica código del producto ni llama a ningún modelo.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import unicodedata
from dataclasses import dataclass, asdict
from typing import Dict, List, Set, Tuple

AUDITADOS_PATH = "/home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/resultados_auditados.json"
CRUDOS_DIR = "/home/box/orca/workspaces/noema/atomico-gemini/evidencia/piloto-atomico/crudos"
ENTRADAS_PATH = "/workspace/Projects/noema/piloto-simple/entradas.json"

CANDIDATAS_FIJAS = [2, 5, 11, 14, 18, 21, 27, 30, 34, 40, 43, 47, 50, 56, 59, 63]
CANDIDATAS_EXTRA = [17]
TODAS_CANDIDATAS = sorted(set(CANDIDATAS_FIJAS + CANDIDATAS_EXTRA))

# Stopwords españolas vacías. Se conserva "no" porque la negación cambia el sentido.
STOPWORDS: Set[str] = {
    "a", "al", "algo", "ante", "aqui", "asi", "aun", "aunque", "bajo", "bien",
    "cada", "casi", "como", "con", "contra", "cual", "cuales", "cuando", "de",
    "del", "desde", "donde", "durante", "e", "el", "ella", "ellas", "ello",
    "ellos", "en", "entre", "era", "eran", "es", "esa", "esas", "ese", "esos",
    "esta", "estaba", "estaban", "estado", "estamos", "estan", "estar", "estara",
    "estaran", "este", "esto", "estos", "fue", "fueron", "ha", "habia", "habian",
    "han", "has", "hasta", "hay", "la", "las", "le", "les", "lo", "los", "mas",
    "me", "mediante", "mi", "mis", "mismo", "muy", "ni", "nos", "o", "otra",
    "otras", "otro", "otros", "para", "pero", "por", "porque", "que", "quien",
    "quienes", "se", "segun", "ser", "sera", "seran", "si", "sido", "sin",
    "sobre", "su", "sus", "tal", "tambien", "te", "ti", "toda", "todas", "todo",
    "todos", "tras", "tu", "tus", "u", "un", "una", "unas", "uno", "unos", "y",
    "ya",
}


def strip_accents(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def normalize_text(text: str, variant: str = "v1") -> str:
    t = strip_accents(text).lower()
    if variant in ("v2", "v3"):
        # Normaliza símbolos de moneda comunes en prensa argentina sin inventar equivalencias.
        t = re.sub(r"\b(?:u\$s|us\$|usd|u\$d)\s*", "usd ", t)
        t = re.sub(r"\$\s*", "pesos_sym ", t)
    return t


def stem_es(token: str) -> str:
    """Stemming ligero determinista para flexiones regulares en español."""
    if len(token) <= 4 or any(ch.isdigit() for ch in token):
        return token
    for suf in ("aciones", "iciones", "amiento", "imiento", "acion", "icion"):
        if token.endswith(suf) and len(token) - len(suf) >= 4:
            return token[: -len(suf)]
    for suf in ("ando", "iendo", "aron", "ieron", "adas", "ados", "idas", "idos", "ada", "ado", "ida", "ido"):
        if token.endswith(suf) and len(token) - len(suf) >= 4:
            return token[: -len(suf)]
    for suf in ("es", "s"):
        if token.endswith(suf) and len(token) - len(suf) >= 4:
            return token[: -len(suf)]
    return token


def tokenize(text: str, variant: str = "v1") -> List[str]:
    t = normalize_text(text, variant=variant)
    # Conserva números con separadores de miles/decimales como un solo token.
    raw = re.findall(r"\d+(?:[.,]\d+)*|[a-z0-9_]+", t)
    if variant == "v3":
        raw = [stem_es(tok) for tok in raw]
    return raw


def content_tokens(text: str, variant: str = "v1") -> List[str]:
    toks = tokenize(text, variant=variant)
    out = []
    for tok in toks:
        if tok in STOPWORDS or tok == "pesos_sym" or tok == "usd":
            continue
        if len(tok) == 1 and not tok.isdigit():
            continue
        out.append(tok)
    return out


def extract_numbers(text: str, variant: str = "v1") -> List[str]:
    t = normalize_text(text, variant=variant)
    nums = re.findall(r"\d+(?:[.,]\d+)*", t)
    # Deduplicar preservando orden
    seen = set()
    out = []
    for n in nums:
        if n not in seen:
            seen.add(n)
            out.append(n)
    return out


def extract_content_bigrams(text: str, variant: str = "v1") -> List[Tuple[str, str]]:
    """Bigramas consecutivos sobre la secuencia de tokens de contenido."""
    ct = content_tokens(text, variant=variant)
    out = []
    seen = set()
    for i in range(len(ct) - 1):
        bg = (ct[i], ct[i + 1])
        if bg not in seen:
            seen.add(bg)
            out.append(bg)
    return out


def parse_notas(prompt: str) -> List[Tuple[str, str]]:
    """Divide el prompt de entradas.json en pares (medio, texto_nota)."""
    parts = re.split(r"\n---\s*\n\s*Medio:\s*", prompt)
    notas: List[Tuple[str, str]] = []
    if "Medio:" in parts[0]:
        sub = re.split(r"\nMedio:\s*", parts[0], maxsplit=1)
        m, _, txt = sub[1].partition("\n")
        notas.append((m.strip(), txt.strip()))
    for p in parts[1:]:
        m, _, txt = p.partition("\n")
        notas.append((m.strip(), txt.strip()))
    return notas


def load_crudo(n: int) -> dict:
    path = os.path.join(CRUDOS_DIR, f"{n:02d}.txt")
    txt = open(path, encoding="utf-8").read()
    env = json.loads(txt)
    res = env["result"]
    if isinstance(res, dict) and "choices" in res:
        inner = res["choices"][0]["message"]["content"]
    elif isinstance(res, dict) and "response" in res:
        inner = res["response"]
    else:
        inner = str(res)
    if isinstance(inner, dict):
        return inner
    m = re.search(r"\{.*\}", inner, re.S)
    if not m:
        raise ValueError(f"No se encontró JSON en crudos/{n:02d}.txt")
    return json.loads(m.group(0))


def build_article_index(notas: List[Tuple[str, str]], variant: str) -> Tuple[Dict[str, Set[str]], Dict[Tuple[str, str], Set[str]], Dict[str, Set[str]]]:
    """Construye índices invertidos token -> medios, bigrama_contenido -> medios, numero -> medios."""
    tok_medios: Dict[str, Set[str]] = {}
    bg_medios: Dict[Tuple[str, str], Set[str]] = {}
    num_medios: Dict[str, Set[str]] = {}

    for medio, txt in notas:
        toks = set(content_tokens(txt, variant=variant))
        for tok in toks:
            tok_medios.setdefault(tok, set()).add(medio)

        # Bigramas sobre tokens de contenido de cada nota (misma definición que en la oración)
        for bg in extract_content_bigrams(txt, variant=variant):
            bg_medios.setdefault(bg, set()).add(medio)

        for num in extract_numbers(txt, variant=variant):
            num_medios.setdefault(num, set()).add(medio)

    return tok_medios, bg_medios, num_medios


def check_sentence(sentence: str, tok_medios, bg_medios, num_medios, variant: str) -> dict:
    nums = extract_numbers(sentence, variant=variant)
    toks = []
    seen = set()
    for t in content_tokens(sentence, variant=variant):
        if t not in seen:
            seen.add(t)
            toks.append(t)
    bgs = extract_content_bigrams(sentence, variant=variant)

    num_fallas = []
    for n in nums:
        ms = sorted(num_medios.get(n, set()))
        if len(ms) < 2:
            num_fallas.append({"parte": n, "medios": ms})

    tok_fallas = []
    for t in toks:
        ms = sorted(tok_medios.get(t, set()))
        if len(ms) < 2:
            tok_fallas.append({"parte": t, "medios": ms})

    bg_fallas = []
    for bg in bgs:
        ms = sorted(bg_medios.get(bg, set()))
        if len(ms) < 2:
            bg_fallas.append({"parte": " ".join(bg), "medios": ms})

    # Clasificación por tipo de fallo
    flag_tok_o_num = bool(num_fallas or tok_fallas)
    flag_bg = bool(bg_fallas)

    # Distingue si algún fallo tiene exactamente 1 medio (riesgo de dato exclusivo)
    # vs 0 medios (posible paráfrasis/sinónimo/error).
    un_medio_tok = [f for f in tok_fallas if len(f["medios"]) == 1]
    cero_medios_tok = [f for f in tok_fallas if len(f["medios"]) == 0]
    un_medio_num = [f for f in num_fallas if len(f["medios"]) == 1]
    cero_medios_num = [f for f in num_fallas if len(f["medios"]) == 0]
    un_medio_bg = [f for f in bg_fallas if len(f["medios"]) == 1]

    return {
        "texto": sentence,
        "flag_tok_o_num": flag_tok_o_num,
        "flag_bg": flag_bg,
        "flag_cualquiera": flag_tok_o_num or flag_bg,
        "num_fallas": num_fallas,
        "tok_fallas": tok_fallas,
        "bg_fallas": bg_fallas,
        "un_medio_num": un_medio_num,
        "cero_medios_num": cero_medios_num,
        "un_medio_tok": un_medio_tok,
        "cero_medios_tok": cero_medios_tok,
        "un_medio_bg": un_medio_bg,
    }


def run_control(variant: str = "v1", source: str = "ambos", only: List[int] | None = None, show_all: bool = False) -> dict:
    auditados = json.load(open(AUDITADOS_PATH, encoding="utf-8"))
    entradas = json.load(open(ENTRADAS_PATH, encoding="utf-8"))
    candidatas = only if only else TODAS_CANDIDATAS

    results = {"variant": variant, "source": source, "candidatas": {}}

    for n in candidatas:
        caso = auditados[str(n)]["caso"]
        notas = parse_notas(entradas[caso]["prompt"])
        tok_medios, bg_medios, num_medios = build_article_index(notas, variant=variant)
        n_medios_unicos = len({m for m, _ in notas})

        entry = {"n": n, "caso": caso, "n_medios": n_medios_unicos, "fuentes": {}}

        if source in ("auditados", "ambos"):
            ra = auditados[str(n)]
            sents = [("TITULAR", ra["titular"])] + [(f"C{i}", c) for i, c in enumerate(ra["comun"])]
            entry["fuentes"]["auditados"] = [
                {"slot": slot, **check_sentence(txt, tok_medios, bg_medios, num_medios, variant)}
                for slot, txt in sents
            ]

        if source in ("crudos", "ambos"):
            cr = load_crudo(n)
            sents = [("TITULAR", cr["titular"])] + [(f"C{i}", c) for i, c in enumerate(cr["comun"])]
            entry["fuentes"]["crudos"] = [
                {"slot": slot, **check_sentence(txt, tok_medios, bg_medios, num_medios, variant)}
                for slot, txt in sents
            ]

        results["candidatas"][str(n)] = entry

    return results


def print_summary(res: dict, only_flags: bool = True) -> None:
    variant = res["variant"]
    print(f"=== CONTROL DETERMINISTA ({variant}) ===")
    for fuente in ("auditados", "crudos"):
        total_s = 0
        flagged_tok_num = 0
        flagged_bg_only = 0
        flagged_any = 0
        flagged_1m_tok_num = 0
        for n_str, entry in res["candidatas"].items():
            if fuente not in entry["fuentes"]:
                continue
            for s in entry["fuentes"][fuente]:
                total_s += 1
                if s["flag_tok_o_num"]:
                    flagged_tok_num += 1
                elif s["flag_bg"]:
                    flagged_bg_only += 1
                if s["flag_cualquiera"]:
                    flagged_any += 1
                if s["un_medio_tok"] or s["un_medio_num"]:
                    flagged_1m_tok_num += 1
        if total_s:
            print(
                f"  [{fuente}] oraciones={total_s} | flag_tok_o_num={flagged_tok_num} "
                f"(con_1m={flagged_1m_tok_num}) | solo_bg={flagged_bg_only} | total_flag={flagged_any}"
            )

    print()
    for n_str, entry in res["candidatas"].items():
        for fuente in ("auditados", "crudos"):
            if fuente not in entry["fuentes"]:
                continue
            items = entry["fuentes"][fuente]
            to_show = [s for s in items if s["flag_tok_o_num"] or s["un_medio_bg"]] if only_flags else items
            if not to_show:
                continue
            print(f"--- n={n_str} ({entry['caso']}, {entry['n_medios']} medios) [{fuente}] ---")
            for s in to_show:
                parts = []
                if s["num_fallas"]:
                    parts.append("NUM=" + ", ".join(f"{f['parte']}({','.join(f['medios']) or '0'})" for f in s["num_fallas"]))
                if s["tok_fallas"]:
                    parts.append("TOK=" + ", ".join(f"{f['parte']}({','.join(f['medios']) or '0'})" for f in s["tok_fallas"]))
                if s["un_medio_bg"]:
                    parts.append("BG_1M=" + ", ".join(f"'{f['parte']}'({','.join(f['medios'])})" for f in s["un_medio_bg"][:6]))
                print(f"  {s['slot']}: {s['texto']}")
                print(f"      -> {' | '.join(parts)}")


def main() -> None:
    ap = argparse.ArgumentParser(description="Control determinista de síntesis Noema (sin LLM)")
    ap.add_argument("--variant", choices=["v1", "v2", "v3"], default="v1")
    ap.add_argument("--source", choices=["auditados", "crudos", "ambos"], default="ambos")
    ap.add_argument("--only", type=int, nargs="*", help="Filtrar a números de candidata específicos")
    ap.add_argument("--json-out", type=str, help="Guardar salida detallada en JSON")
    ap.add_argument("--all", action="store_true", help="Mostrar todas las oraciones, no solo las marcadas")
    ap.add_argument("--compare", action="store_true", help="Comparar v1 vs v2 vs v3 sobre el mismo conjunto")
    args = ap.parse_args()

    if args.compare:
        runs = {v: run_control(variant=v, source=args.source, only=args.only) for v in ("v1", "v2", "v3")}
        for v in ("v1", "v2", "v3"):
            print(f"\n### Resumen {v}")
            for fuente in ("auditados", "crudos"):
                tot = sum(len(e["fuentes"].get(fuente, [])) for e in runs[v]["candidatas"].values())
                tn = sum(1 for e in runs[v]["candidatas"].values() for s in e["fuentes"].get(fuente, []) if s["flag_tok_o_num"])
                bg1 = sum(1 for e in runs[v]["candidatas"].values() for s in e["fuentes"].get(fuente, []) if s["un_medio_bg"])
                anyf = sum(1 for e in runs[v]["candidatas"].values() for s in e["fuentes"].get(fuente, []) if s["flag_tok_o_num"] or s["un_medio_bg"])
                if tot:
                    print(f"  [{fuente}] total={tot} tok_o_num={tn} bg_1m={bg1} unión(tok_o_num|bg_1m)={anyf}")
        print("\n### Cambios v1 -> v2 (oraciones donde cambia flag_tok_o_num o un_medio_bg)")
        for fuente in ("auditados", "crudos"):
            for n_str in runs["v1"]["candidatas"]:
                if fuente not in runs["v1"]["candidatas"][n_str]["fuentes"]:
                    continue
                s1 = runs["v1"]["candidatas"][n_str]["fuentes"][fuente]
                s2 = runs["v2"]["candidatas"][n_str]["fuentes"][fuente]
                for a, b in zip(s1, s2):
                    fa = (a["flag_tok_o_num"], bool(a["un_medio_bg"]))
                    fb = (b["flag_tok_o_num"], bool(b["un_medio_bg"]))
                    if fa != fb or a["num_fallas"] != b["num_fallas"] or a["tok_fallas"] != b["tok_fallas"] or a["un_medio_bg"] != b["un_medio_bg"]:
                        print(f"  [{fuente}] n={n_str} {a['slot']}: {fa}->{fb} | v1_tok={[f['parte'] for f in a['tok_fallas']]} v2_tok={[f['parte'] for f in b['tok_fallas']]} | v1_bg={[f['parte'] for f in a['un_medio_bg']]} v2_bg={[f['parte'] for f in b['un_medio_bg']]}")
        print("\n### Cambios v2 -> v3 (oraciones donde cambia flag_tok_o_num o bg_1m)")
        for fuente in ("auditados", "crudos"):
            for n_str in runs["v2"]["candidatas"]:
                if fuente not in runs["v2"]["candidatas"][n_str]["fuentes"]:
                    continue
                s2 = runs["v2"]["candidatas"][n_str]["fuentes"][fuente]
                s3 = runs["v3"]["candidatas"][n_str]["fuentes"][fuente]
                for a, b in zip(s2, s3):
                    fa = (a["flag_tok_o_num"], bool(a["un_medio_bg"]))
                    fb = (b["flag_tok_o_num"], bool(b["un_medio_bg"]))
                    if fa != fb:
                        print(f"  [{fuente}] n={n_str} {a['slot']}: {fa}->{fb} | {a['texto']}")
                        print(f"      v2_tok={[f['parte']+'('+','.join(f['medios'])+')' for f in a['tok_fallas']]} | v3_tok={[f['parte']+'('+','.join(f['medios'])+')' for f in b['tok_fallas']]}")
                        print(f"      v2_bg1={[f['parte']+'('+','.join(f['medios'])+')' for f in a['un_medio_bg']]} | v3_bg1={[f['parte']+'('+','.join(f['medios'])+')' for f in b['un_medio_bg']]}")
        return

    res = run_control(variant=args.variant, source=args.source, only=args.only)
    print_summary(res, only_flags=not args.all)
    if args.json_out:
        with open(args.json_out, "w", encoding="utf-8") as fh:
            json.dump(res, fh, ensure_ascii=False, indent=2)
        print(f"\nGuardado en {args.json_out}")


if __name__ == "__main__":
    main()
