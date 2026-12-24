# Arbitraje de Kai · Fase 1 (23/12/2026)

Criterio fijado, a partir de la rúbrica previa:
1. La identidad de la nota (su titular) puede decir de quién o de qué se habla. No puede aportar un hecho que la oración afirma, como la muerte, si ese hecho está en otro fragmento.
2. Cada fragmento citado tiene que sostener la acción afirmada, no solo un dato relacionado.
3. El vocero de una versión tiene que figurar en el fragmento citado. Si es narración del medio, se atribuye al medio.
4. Presentar como seguro algo condicional, proyectado o disputado es error grave.
5. Completa: todas las oraciones S, titular respaldado, versiones fieles y sin error grave.

## Las cuatro síntesis en discusión
| Intento | Hecho | Modelo | Astra | Gemini | Arbitraje |
|---|---|---|---|---|---|
| 5 | AySA 2754aecc A | Gemma | completa | no (fragmentos no nombran AySA) | Completa. Los titulares de Clarín y Ámbito nombran AySA, y eso es identidad de la nota. |
| 29 | Cabotaje 27817b2c B | Llama | completa | no (1:3 no dice competir ni marítimo y fluvial) | No completa. 1:3 dice "apertura del cabotaje", equivalente en sentido, pero no sostiene "competir con la flota nacional" de forma explícita. Queda como parcial, no grave. Caso límite. |
| 55 | Bocacci f12db42d C | Llama | no (los fragmentos solo dicen la edad) | completa | No completa. 1:2 y 5:2 dicen "Tenía 81 años"; la muerte está en los titulares, que son otros fragmentos. |
| 61 | Eastwood 14c31d5b B | Llama | no (versiones) | completa | No completa. 10:4 no nombra a Susie Arons como autora de "causas naturales". |

Resultado: 1 síntesis completa de 64 (Gemma, AySA).

## Errores graves marcados solo por Astra
| Intento | Hecho | Modelo | Arbitraje |
|---|---|---|---|
| 38 | Presupuesto fd9c5ee4 A | Mistral | No grave. TN 4:3 dice "un aumento que alcanza los 9,3 billones". |
| 39 | Presupuesto fd9c5ee4 C | Llama | No grave, mismo motivo. |
| 45 | El Niño e1449a2f B | Llama | Grave. Titular y h1 dan el pico como actual, y Perfil lo proyecta para enero. |
| 50 | Deuda ecabf4c2 D | Gemma | Grave. Atribuye a TN un rango de 4400 a 4500; TN 2:5 dice 4400. |
| 51 | Deuda ecabf4c2 A | Mistral | Grave. "Ha asegurado fondos" cuando TN dice "permitirían cubrir". |
| 52 | Deuda ecabf4c2 B | Llama | Grave. Atribuye a Furiase la narración de 3:7. |

Graves finales por modelo: DeepSeek 1, Gemma 2, Llama 5, Mistral 7.
