# Requerimientos de Noema confirmados por Rodrigo (23/12/2026, 10:56 ART)

1. La síntesis es lo principal de Noema. Es un prompt que le pide al modelo armar la síntesis de manera objetiva, siguiendo normas de periodismo, basándose en todas las noticias linkeadas del hecho. No se pausa ni se reemplaza por una lista de links.
2. Página de cada hecho: arriba, el hecho contado de manera objetiva (la síntesis). Debajo, una sección con cada nota linkeada y su medio.
3. De cada nota linkeada se muestra: cómo está escrita (tono), qué enfoque le da al hecho (encuadre) y qué subjetividades tiene. No se puntúa ni se clasifica al medio (nada de orientación política del medio).
4. Un hecho con 3 o más medios aparece en el sitio solo cuando su síntesis está lista. Mientras la síntesis está pendiente, no se muestra.
5. Eso tiene que funcionar. Si lleva tiempo, se suben los límites de tiempo.
6. Base robusta: pocas funcionalidades pero sólidas.
7. Rediseñar el pipeline desde la base, porque la actual es frágil.
8. Si el modelo falla, proponer alternativas: mejores, más rápidas u otro proveedor. Revisar si los controles (por ejemplo, el rechazo por 12 palabras seguidas) rechazan síntesis que eran objetivas. Repetir palabras puede seguir siendo objetivo.
9. Costo bajo: el mejor equilibrio entre calidad, velocidad y costo.
10. Astra y Gemini diseñan e implementan; Kai coordina y verifica. Decisiones con evidencia, probando cada idea.
11. Nada se publica en producción sin el OK de Rodrigo. La implementación va en rama y se prueba en preview.
