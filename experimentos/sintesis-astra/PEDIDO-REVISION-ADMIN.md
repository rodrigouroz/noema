# Revisión cruzada del panel de administración del MVP

Gemini propuso el panel en ADMIN-MVP-gemini.md (en esta carpeta). El pedido original está en ADMIN-MVP.md.

Revisalo con criterio propio, sin darle la razón por defecto:
1. ¿Simplifica de verdad el MVP? ¿Qué lógica automática se saca o se posterga, y qué se agrega?
2. ¿La estimación de 5 a 15 decisiones por día se sostiene con los datos que tenemos? Separá lo medido de lo supuesto.
3. ¿El diseño respeta el acuerdo cerrado (seis colas, D1 como fuente de verdad, un hecho de 3+ medios solo visible con síntesis completa y una ficha válida por nota)?
4. ¿Hay riesgos de idempotencia o concurrencia en la resolución de una revisión? Si corresponde, indicá qué estados y transiciones habría que modelar en TLA+.
5. Qué cambiarías.

Escribí REVISION-ADMIN-astra.md en la raíz, en castellano, corto. Solo lectura y diseño: sin código del producto, sin commits, sin llamadas nuevas a modelos, sin producción, preview ni deploys.
