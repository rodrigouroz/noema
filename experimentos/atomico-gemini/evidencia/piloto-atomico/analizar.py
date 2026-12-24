import json
import re
from collections import defaultdict
from pathlib import Path

BASE = Path(__file__).parent
ROOT = BASE.parent.parent
SIMPLE = ROOT / "evidencia" / "piloto-simple"

CANDIDATAS = [2, 5, 11, 14, 18, 21, 27, 30, 34, 40, 43, 47, 50, 56, 59, 63]
EXTRA_ERRORES = [17, 22, 24, 33, 42, 45, 46, 48, 51, 60]
OBJETIVO = CANDIDATAS + EXTRA_ERRORES

SEVERIDAD_TITULAR = {
    "sin_respaldo": 5,
    "pronostico_o_opinion": 4,
    "conflicto": 4,
    "solo_un_medio": 2,
    "parcial": 1,
    "ok": 0,
}

# Palabras verbales comunes / sufijos de verbos conjugados en titulares en español
VERBO_HINTS = {
    "es", "son", "fue", "fueron", "era", "eran", "será", "serán",
    "está", "están", "estaba", "estaban", "estará", "estarán",
    "ha", "han", "había", "hay", "hubo",
    "tiene", "tienen", "tenía", "tuvo", "tendrá",
    "va", "van", "irá", "irán",
    "se", "aproxima", "aproximan", "alcanza", "alcanzará",
    "reúne", "reúnen", "almorzó", "almorzaron", "tocó", "tocaron",
    "falleció", "murió", "murieron", "ganó", "ganaron",
    "aprobó", "aprobaron", "sancionó", "convirtió", "declaró",
    "impidió", "anunció", "confirmó", "vendió", "pasó", "asumió",
    "cotiza", "cotizó", "opera", "operó", "sube", "subió", "baja", "bajó",
    "mantiene", "mantuvo", "ubicó", "ubica", "registra", "registró",
    "condenó", "condenaron", "recibió", "recibieron", "enfrenta", "afronta",
    "busca", "buscan", "recurre", "recurren", "solicita", "solicitaron",
    "pidió", "pidieron", "realiza", "realizan", "viene", "vienen",
    "prevé", "prevén", "espera", "esperan", "prolonga", "prolongará",
    "reaccionó", "rechazan", "rechazó", "cuestionan", "cuestionó",
}


def tiene_verbo_aparente(texto: str) -> bool:
    if not texto or not texto.strip():
        return False
    tokens = re.findall(r"[A-Za-záéíóúÁÉÍÓÚñÑ]+", texto.lower())
    for t in tokens:
        if t in VERBO_HINTS:
            return True
    # Heurística simple de terminaciones verbales en pretérito/presente/futuro
    for t in tokens:
        if len(t) >= 5 and (
            t.endswith(("ó", "aron", "ieron", "ará", "erá", "irá", "aba", "ían", "ían", "izó", "aron"))
        ):
            return True
    return False


def extraer_cifras(texto: str) -> set[str]:
    """Extrae cifras normalizadas (sin separador de miles) para detectar pérdidas o conflictos."""
    if not texto:
        return set()
    raw = re.findall(r"\d+(?:[.,]\d+)*", texto)
    out = set()
    for r in raw:
        # Normalizar 1.705 / 1705 -> 1705; 340,2 -> 340.2
        if re.fullmatch(r"\d{1,3}(?:\.\d{3})+(?:,\d+)?", r):
            norm = r.replace(".", "").replace(",", ".")
        else:
            norm = r.replace(",", ".")
        out.add(norm)
    return out


def extraer_medios_caso(prompt_simple: str) -> list[str]:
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
    raw = json.loads((BASE / f"crudos/{n:02}.txt").read_text())
    return parse_json_loose(raw["result"]["choices"][0]["message"]["content"])


def norm_medios(lista, medios_validos) -> set[str]:
    if not isinstance(lista, list):
        return set()
    valid = {x.lower() for x in medios_validos}
    res = set()
    for x in lista:
        if isinstance(x, str):
            xl = x.strip().lower()
            if xl in valid:
                res.add(xl)
    return res


def cargar_veredictos():
    out = defaultdict(dict)
    gasto = defaultdict(float)
    errores = []
    log = BASE / "llamadas_auditoria.jsonl"
    if not log.exists():
        return out, gasto, errores
    for line in log.read_text().splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        n = r["n"]
        m = r["modelo_corto"]
        gasto[m] += r.get("usd") or 0.0
        if r.get("http") != 200:
            errores.append((n, m, f"HTTP {r.get('http')} {r.get('error')}"))
            continue
        raw = json.loads((ROOT / r["archivo"]).read_text())
        txt = raw["result"]["choices"][0]["message"]["content"]
        try:
            out[n][m] = parse_json_loose(txt)
        except Exception as e:
            errores.append((n, m, f"JSON {e} fin={r.get('fin')}"))
    return out, gasto, errores


def aplicar_regla_v2(sintesis: dict, vg: dict | None, vd: dict | None, medios_validos: list[str]) -> dict:
    """Regla determinista mejorada sobre veredictos de Gemma (vg) y DeepSeek (vd).

    Correcciones generales respecto a piloto-auditoria:
    1. Nunca borra en silencio una oración de `comun`: si tiene unión < 2, la baja
       a `diferencias` atribuida (o usa `bajar_a_diferencia` del auditor).
    2. Si el núcleo tiene >= 2 medios (`medios_nucleo`) pero un complemento es de 1 medio,
       conserva la corrección del núcleo y baja el complemento a `diferencias`.
    3. Rechaza una corrección `parcial` de un solo auditor si borra cifras presentes en
       una oración que ambos auditores respaldan con >= 2 medios (caso AySA 340,2 / 10 millones).
    4. En titulares: prioriza `sin_respaldo` > `pronostico_o_opinion`/`conflicto` > `solo_un_medio` > `parcial`,
       y prefiere una corrección con verbo aparente frente a una sin verbo (caso Senado).
    5. Cruza cifras de `comun` degradadas/conflictivas contra `T`: si `T` repite una cifra
       que fue bajada por `solo_un_medio`/`conflicto`, marca `T` como alerta (caso dólar 22).
    6. En `diferencias`: no acepta un `texto_corregido` de un solo auditor que elimine cifras
       o penas si el otro auditor considera el ítem respaldado sin corrección (caso Forlini).
    """

    def get_c(v, idx):
        if not v:
            return {}
        cid = f"C{idx}"
        for x in v.get("comun") or []:
            if str(x.get("id", "")).upper() == cid:
                return x
        return {}

    def get_d(v, idx):
        if not v:
            return {}
        did = f"D{idx}"
        for x in v.get("diferencias") or []:
            if str(x.get("id", "")).upper() == did:
                return x
        return {}

    comun_final = []
    comun_bajas = []  # (id, oracion, razon, medios, destino_dif)
    comun_flags = []
    difs_extra = []
    cifras_problematicas = set()
    problemas_graves = {"conflicto", "pronostico_o_opinion", "sin_respaldo"}

    for i, oracion in enumerate(sintesis.get("comun") or []):
        cg = get_c(vg, i)
        cd = get_c(vd, i)
        est_g = cg.get("estado", "ok") if vg else "ok"
        est_d = cd.get("estado", "ok") if vd else "ok"
        mg = norm_medios(cg.get("medios"), medios_validos)
        md = norm_medios(cd.get("medios"), medios_validos)
        mng = norm_medios(cg.get("medios_nucleo"), medios_validos)
        mnd = norm_medios(cd.get("medios_nucleo"), medios_validos)
        union_m = mg | md
        union_nucleo = union_m | mng | mnd

        bajar_g = cg.get("bajar_a_diferencia") if isinstance(cg.get("bajar_a_diferencia"), dict) else None
        bajar_d = cd.get("bajar_a_diferencia") if isinstance(cd.get("bajar_a_diferencia"), dict) else None
        corr_g = cg.get("correccion") if isinstance(cg.get("correccion"), str) and cg.get("correccion").strip() else None
        corr_d = cd.get("correccion") if isinstance(cd.get("correccion"), str) and cd.get("correccion").strip() else None

        # Si ambos marcan problema grave -> bajar (no borrar en silencio)
        if vg and vd and est_g in problemas_graves and est_d in problemas_graves:
            cifras_problematicas |= extraer_cifras(oracion)
            quien = sorted(union_m)[0] if union_m else "revision"
            bajar = bajar_d or bajar_g
            dif_obj = {"quien": bajar["quien"], "texto": bajar["texto"]} if (bajar and bajar.get("quien") and bajar.get("texto")) else {"quien": quien, "texto": oracion}
            difs_extra.append(dif_obj)
            comun_bajas.append((f"C{i}", oracion, f"ambos:{est_g}/{est_d}", sorted(union_m), dif_obj))
            continue

        # Si union_m < 2 y alguno marcó problema -> revisar si hay núcleo en >= 2 medios
        if len(union_m) < 2 and (est_g != "ok" or est_d != "ok"):
            if est_g in ("solo_un_medio", "conflicto") or est_d in ("solo_un_medio", "conflicto"):
                cifras_problematicas |= extraer_cifras(oracion)
            corr_nucleo = corr_d if (est_d == "parcial" and corr_d) else (corr_g if (est_g == "parcial" and corr_g) else None)
            if len(union_nucleo) >= 2 and corr_nucleo and tiene_verbo_aparente(corr_nucleo):
                # Conservar núcleo recortado y bajar complemento a diferencias
                comun_final.append(corr_nucleo)
                bajar = bajar_d or bajar_g
                dif_obj = None
                if bajar and bajar.get("quien") and bajar.get("texto"):
                    dif_obj = {"quien": bajar["quien"], "texto": bajar["texto"]}
                    difs_extra.append(dif_obj)
                comun_flags.append((f"C{i}", oracion, f"recorta_nucleo({est_g}/{est_d})", sorted(union_nucleo), corr_nucleo, dif_obj))
            else:
                # Nunca borrar en silencio: bajar atribuida al medio encontrado
                bajar = bajar_d or bajar_g
                if bajar and bajar.get("quien") and bajar.get("texto"):
                    dif_obj = {"quien": bajar["quien"], "texto": bajar["texto"]}
                else:
                    quien = sorted(union_m)[0] if union_m else (sorted(union_nucleo)[0] if union_nucleo else "sin_atribuir")
                    dif_obj = {"quien": quien, "texto": oracion}
                difs_extra.append(dif_obj)
                comun_bajas.append((f"C{i}", oracion, f"baja_atribuida({est_g}/{est_d})", sorted(union_m), dif_obj))
            continue

        # Si union_m >= 2 pero alguno marcó 'parcial'
        if (est_g == "parcial" or est_d == "parcial") and not (est_g == "ok" and len(mg) >= 2 and est_d == "ok" and len(md) >= 2):
            corr = corr_d if est_d == "parcial" and corr_d else (corr_g if est_g == "parcial" and corr_g else None)
            cifras_orig = extraer_cifras(oracion)
            cifras_corr = extraer_cifras(corr) if corr else cifras_orig
            pierde_cifra = bool(cifras_orig - cifras_corr)
            ambos_parcial = (est_g == "parcial" and est_d == "parcial")
            # Proteger cifras si ambos dan >= 2 medios para el ítem o solo 1 auditor pide recortar una cifra
            if corr and pierde_cifra and not ambos_parcial and len(mg) >= 2 and len(md) >= 2:
                comun_final.append(oracion)
                comun_flags.append((f"C{i}", oracion, f"rechaza_recorte_cifra({est_g}/{est_d})", sorted(union_m), None, None))
            elif corr and tiene_verbo_aparente(corr):
                comun_final.append(corr)
                bajar = bajar_d or bajar_g
                dif_obj = None
                if bajar and bajar.get("quien") and bajar.get("texto"):
                    dif_obj = {"quien": bajar["quien"], "texto": bajar["texto"]}
                    difs_extra.append(dif_obj)
                comun_flags.append((f"C{i}", oracion, f"parcial_recorta({est_g}/{est_d})", sorted(union_m), corr, dif_obj))
            else:
                comun_final.append(oracion)
                comun_flags.append((f"C{i}", oracion, f"parcial_flag({est_g}/{est_d})", sorted(union_m), None, None))
            continue

        # Desacuerdo restante con union_m >= 2: conservar y marcar
        if est_g != "ok" or est_d != "ok":
            comun_flags.append((f"C{i}", oracion, f"desacuerdo({est_g}/{est_d})", sorted(union_m), None, None))
        comun_final.append(oracion)

    # Titular: prioridad por severidad + exigir verbo aparente cuando hay opciones
    tg = (vg or {}).get("titular") or {}
    td = (vd or {}).get("titular") or {}
    est_tg = tg.get("estado", "ok") if vg else "ok"
    est_td = td.get("estado", "ok") if vd else "ok"
    titular_orig = sintesis.get("titular", "")
    titular_final = titular_orig
    titular_accion = "ok"

    candidatos_t = []
    if vg and est_tg != "ok":
        cg_t = tg.get("correccion")
        candidatos_t.append((SEVERIDAD_TITULAR.get(est_tg, 1), 1 if (cg_t and tiene_verbo_aparente(cg_t)) else 0, "gemma", est_tg, cg_t))
    if vd and est_td != "ok":
        cd_t = td.get("correccion")
        candidatos_t.append((SEVERIDAD_TITULAR.get(est_td, 1), 1 if (cd_t and tiene_verbo_aparente(cd_t)) else 0, "deepseek", est_td, cd_t))

    if candidatos_t:
        # Ordenar por: (tiene_correccion_con_verbo? si hay, severidad desc)
        con_corr_verbo = [c for c in candidatos_t if c[4] and c[1] == 1]
        if con_corr_verbo:
            con_corr_verbo.sort(key=lambda x: (x[0], 1 if x[2] == "deepseek" else 0), reverse=True)
            best = con_corr_verbo[0]
            titular_final = best[4]
            titular_accion = f"{best[2]}:{best[3]}"
        else:
            candidatos_t.sort(key=lambda x: x[0], reverse=True)
            best = candidatos_t[0]
            if best[4]:
                titular_final = best[4]
                titular_accion = f"{best[2]}:{best[3]}_sin_verbo_flag"
            else:
                titular_accion = f"flag(g={est_tg},d={est_td})"

    # Chequeo cruzado de cifras degradadas en comun vs titular final
    cifras_en_titular = extraer_cifras(titular_final)
    cifras_en_comun_final = set()
    for c in comun_final:
        cifras_en_comun_final |= extraer_cifras(c)
    cifras_alerta_titular = sorted((cifras_en_titular & cifras_problematicas) - cifras_en_comun_final)
    if cifras_alerta_titular:
        titular_accion += f"+alerta_cifra_titular({','.join(cifras_alerta_titular)})"

    # Diferencias: no permitir que un solo auditor borre cifras/penas si el otro aprueba
    difs_final = []
    difs_cambios = []
    for j, d in enumerate(sintesis.get("diferencias") or []):
        dg = get_d(vg, j)
        dd = get_d(vd, j)
        rg = dg.get("respaldado", True) if vg else True
        rd = dd.get("respaldado", True) if vd else True
        q_g = dg.get("quien_corregido") or None
        q_d = dd.get("quien_corregido") or None
        t_g = dg.get("texto_corregido") or None
        t_d = dd.get("texto_corregido") or None

        if rg is False and rd is False and not (q_g or q_d or t_g or t_d):
            difs_cambios.append((f"D{j}", "baja_ambos", d, dg.get("motivo"), dd.get("motivo")))
            continue

        # Si ambos proponen corrección -> aplicar (preferir deepseek si ambos tienen)
        if (q_g or t_g) and (q_d or t_d):
            nd = {"quien": q_d or q_g or d["quien"], "texto": t_d or t_g or d["texto"]}
            difs_cambios.append((f"D{j}", "corrige_ambos", d, nd, dg.get("motivo"), dd.get("motivo")))
            difs_final.append(nd)
            continue

        # Si solo UNO propone corrección
        if q_g or t_g or q_d or t_d:
            quien_prop = q_d or q_g
            texto_prop = t_d or t_g
            if texto_prop:
                cifras_orig = extraer_cifras(d["texto"])
                cifras_prop = extraer_cifras(texto_prop)
                pierde_cifra = bool(cifras_orig - cifras_prop)
                quita_prision = ("prisión" in d["texto"].lower() or "prision" in d["texto"].lower()) and (
                    "prisión" not in texto_prop.lower() and "prision" not in texto_prop.lower()
                )
                otro_ok = (rg is True if (t_d and not t_g) else rd is True)
                if (pierde_cifra or quita_prision) and otro_ok:
                    difs_cambios.append((f"D{j}", "rechaza_borrado_uno", d, texto_prop, dg.get("motivo"), dd.get("motivo")))
                    difs_final.append(d)
                    continue
            nd = {"quien": quien_prop or d["quien"], "texto": texto_prop or d["texto"]}
            difs_cambios.append((f"D{j}", "corrige_uno", d, nd, dg.get("motivo"), dd.get("motivo")))
            difs_final.append(nd)
            continue

        if rg is False or rd is False:
            difs_cambios.append((f"D{j}", "flag_uno", d, dg.get("motivo"), dd.get("motivo")))
        difs_final.append(d)

    # Sumar ítems bajados de `comun` sin duplicar exactamente
    vistos = {(d["quien"].lower(), d["texto"].strip().lower()) for d in difs_final}
    for d in difs_extra:
        clave = (d["quien"].lower(), d["texto"].strip().lower())
        if clave not in vistos:
            difs_final.append(d)
            vistos.add(clave)

    return dict(
        titular_orig=titular_orig,
        titular=titular_final,
        titular_accion=titular_accion,
        titular_g=tg,
        titular_d=td,
        comun=comun_final,
        comun_bajas=comun_bajas,
        comun_flags=comun_flags,
        diferencias=difs_final,
        difs_cambios=difs_cambios,
        cifras_alerta_titular=cifras_alerta_titular,
    )


def main():
    plan = {p["n"]: p for p in json.loads((SIMPLE / "plan.json").read_text())}
    entradas = json.loads((SIMPLE / "entradas.json").read_text())
    veredictos, gasto_aud, errs = cargar_veredictos()
    gasto_gen = sum(
        json.loads(l).get("usd") or 0.0
        for l in (BASE / "llamadas_generacion.jsonl").read_text().splitlines()
        if l.strip()
    )
    print(f"=== GASTO GEN: {gasto_gen:.6f} | AUD: {dict(gasto_aud)} (tot aud={sum(gasto_aud.values()):.6f}) | TOTAL: {gasto_gen + sum(gasto_aud.values()):.6f} ===")
    print(f"=== ERRORES AUDITORIA: {len(errs)} ===", errs[:10])

    # Exportar resultados auditados de los pares donde tenemos ambos o al menos gemma
    resultados = {}
    for n in sorted(veredictos.keys()):
        if not veredictos[n]:
            continue
        s = extraer_sintesis(n)
        medios_v = extraer_medios_caso(entradas[plan[n]["caso"]]["prompt"])
        res = aplicar_regla_v2(s, veredictos[n].get("gemma"), veredictos[n].get("deepseek"), medios_v)
        resultados[str(n)] = dict(
            n=n,
            caso=plan[n]["caso"],
            modelo=plan[n]["modelo"],
            auditores=sorted(veredictos[n].keys()),
            **res,
        )
    (BASE / "resultados_auditados.json").write_text(
        json.dumps(resultados, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Guardados {len(resultados)} resultados en resultados_auditados.json")


if __name__ == "__main__":
    main()
