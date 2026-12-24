# Panel de administración para el MVP · pedido de Rodrigo (23/12 14:49 ART)

Rodrigo dijo: "Si para el MVP es mas sencillo que haya un admin de dashboard donde yo decido lo que los modelos no se ponen de acuerdo (si se combinan notas o no por ejemplo), armalo asi. No es sostenible en el tiempo si esto escala pero si simplifica el MVP me parece bien".

Contexto: el diseño acordado (DEBATE-DISENO-ronda5.md, RONDA4-astra.md) ya manda los hechos partidos a confirmación humana. Rodrigo abre la puerta a que un panel de administración sea el lugar donde él decide todos los casos dudosos del MVP, no solo las fusiones.

Evaluá, sin implementar:
1. Qué decisiones del diseño acordado hoy dependen de un modelo o de reglas dudosas y podrían pasar a una cola de revisión de Rodrigo en el MVP (por ejemplo: fusionar o separar hechos, pertenencia dudosa de una nota, síntesis o ficha rechazada tras los reintentos, clasificación dudosa de interés público).
2. Si eso simplifica de verdad el MVP: qué lógica automática se podría sacar o postergar, y qué costo le agrega a Rodrigo en decisiones por día (estimalo con los datos de producción que ya tenemos, sin consultas nuevas a modelos).
3. Diseño mínimo del panel: pantallas, acciones, cómo se protege (Cloudflare Access), y cómo cada decisión queda registrada y es idempotente. Encaje en la arquitectura hexagonal y de colas acordada.
4. Qué pasa mientras una decisión está pendiente (la historia no se publica si es de 3+ medios sin edición completa).
5. Camino para sacarlo o automatizarlo cuando escale.

Escribí ADMIN-MVP-gemini.md en la raíz, en castellano, corto. Solo lectura y diseño: sin código del producto, sin commits, sin llamadas nuevas a modelos, sin producción, preview ni deploys.
