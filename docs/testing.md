# Pruebas en Noema

La calidad de Noema se verifica en dos niveles complementarios: pruebas unitarias/de integración con Vitest y pruebas end-to-end (E2E) con Playwright.

> **Regla:** todo PR que agregue o modifique comportamiento visible para el usuario debe sumar o actualizar las pruebas E2E correspondientes.

## Pruebas unitarias y de integración (`npm test`)

Ejecutan Vitest sobre D1 efímera, feeds de prueba y respuestas simuladas de IA. Cubren lógica de negocio, extracción, filtrado, deduplicación, API y componentes.

```sh
npm test
npm run typecheck
```

## Pruebas E2E (`npm run test:e2e`)

Ejecutan Playwright (solo Chromium) contra el Worker local (`wrangler dev --local -c wrangler.phase1.toml --port 8799 --persist-to .wrangler/e2e-state`). Nunca apuntan a producción ni a staging.

Antes de levantar el Worker, [`e2e/start-worker.mjs`](../e2e/start-worker.mjs):

1. Compila el cliente (`npm run build`).
2. Borra `.wrangler/e2e-state` para arrancar siempre desde cero.
3. Aplica las migraciones de D1 en ese estado local.
4. Carga los datos determinísticos de [`e2e/seed.sql`](../e2e/seed.sql) (28 notas visibles en 4 días, múltiples categorías y medios con tildes, y 2 notas `evergreen` que nunca deben mostrarse).

```sh
# Primera vez en una máquina nueva
npx playwright install chromium

# Correr la suite completa
npm run test:e2e
```

### Principios de la suite E2E

- **Solo comportamiento visible para el usuario:** las pruebas verifican roles ARIA, etiquetas accesibles, texto visible, `<mark>`, parámetros de URL, atributos `href`/`target`/`rel`, `aria-live`, foco, scroll y desbordamiento horizontal.
- **Sin detalles de implementación:** no dependen de estado interno de React ni de nombres de clases CSS, para sobrevivir sin cambios a la migración hacia Worker SSR.
- **Aislamiento de API:** las pruebas de contrato de API (`e2e/api.spec.ts`) corren en su propio proyecto dependiente después de las pruebas de interfaz y limpian los registros temporales que insertan (por ejemplo, la categoría aislada `PruebaEstabilidad`).

### Qué cubren

- Carga inicial de 12 notas, encabezado, barra de herramientas y selector de categorías.
- Scroll infinito completo (12 → 22 → 28) sin duplicados y mensaje de cierre con «Volver arriba».
- Error al cargar más páginas con preservación de notas previas y «Reintentar» sobre el mismo cursor fallido.
- Botón flotante «Volver arriba» (visibilidad tras scrollear, scroll al inicio y foco en el bloque de herramientas, no en el input).
- Buscador insensible a mayúsculas y tildes, búsqueda multipalabra (AND), resaltado `<mark>` solo en el cuerpo/titular (no en la insignia de categoría), conteo de resultados, botón ×, tecla Escape y debounce.
- Filtro de categoría solo y combinado con búsqueda.
- Sincronización y restauración de `?q=` y `?categoria=` en la URL (incluyendo categorías sin tilde como `?categoria=economia`).
- Estados vacíos globales y por categoría («Buscar en todas las categorías» y «Ver todas las noticias»).
- Enlaces a medios originales (`href` y apertura segura en pestaña nueva).
- Exclusión de notas `evergreen` del feed y del buscador.
- Diseño responsivo en 320 px, 390 px y 1280 px sin desbordamiento horizontal.
- Accesibilidad básica (`aria-live="polite"`, etiquetas y roles).
- API: encabezados `X-Next-Cursor`, `X-Total-Count` y `X-Categories` (con tildes), errores `400` para `limit` o `cursor` inválidos, y estabilidad de paginación por cursor ante inserciones entre páginas.

## Integración continua

El workflow [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) ejecuta en cada `pull_request` y en cada `push` a `main`:

1. `npm run typecheck`
2. `npm test`
3. `npx playwright install --with-deps chromium`
4. `npm run test:e2e`

Si alguna prueba E2E falla, sube `playwright-report/` como artifact para inspección.
