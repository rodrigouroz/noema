Requerimiento nuevo de Rodrigo (11:27 ART): le gustan las arquitecturas hexagonales y desacopladas. El diseño no tiene que ser un pipeline secuencial. Quiere que evalúen un diseño event driven, o con una cola por proceso y por etapa (ingesta, clasificación, agrupado, síntesis, fichas por nota, publicación).

Sumalo a tu DEBATE-DISENO-ronda1.md en una sección aparte, "Arquitectura desacoplada":
- Compará tres opciones: el pipeline secuencial actual, dos procesos separados, y un diseño event driven o con colas por etapa con puertos y adaptadores (hexagonal).
- Para cada una: robustez ante fallas de una etapa, aislamiento, reintentos, costo, complejidad y qué ofrece Cloudflare para eso (Queues, cron, Durable Objects), con límites del plan.
- Decí cuál recomendás y por qué, con evidencia. Si una opción agrega piezas sin ganar robustez, decilo.
Siguen las mismas restricciones: solo lectura y debate, sin código, sin commits, sin llamadas nuevas a modelos, sin producción, preview ni deploys.
