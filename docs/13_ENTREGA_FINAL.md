# 13 — Entrega de la versión 1.0 (P2 MVP + P3 robustez + P4 entrega)

**Fecha:** 28 de noviembre de 2026 · **Estado:** completa y verificada en PC · **Pendiente:** validación en teléfono real (sección 5).

## 1. Qué incluye

Una partida completa, de principio a fin y sin tocar la pantalla mientras se juega:

| Parte | Comportamiento |
|---|---|
| Entrada | Bienvenida con nota de privacidad, «Activar cámara» y ajustes (único momento en que se toca la pantalla, junto con colocar la arena) |
| **Arena pegada a la mesa** | El juego busca una hoja blanca (carta o A4) en la imagen, dibuja su contorno y fija la arena encima con la perspectiva real (se calcula dónde está la cámara respecto a la mesa). Alternativas: marcar las 4 esquinas con el dedo o «Jugar sin hoja» (arena superpuesta, anunciada como «no anclada») |
| Tutorial | Solo la primera vez, sin reloj: tarjeta de 3 pasos con pictograma (atrapa → lanza contra otro → defiende el núcleo). Si sueltas sin impulso, explica cómo lanzar |
| Combate | 90 s en 3 oleadas con rótulo: solo Runners (0–25 s), llegan Bomb y Tank (25–55 s), oleada final (55–90 s). Máximo 9 enemigos |
| Enemigos | **Runner** (rápido, munición básica), **Bomb** (explota al chocar y derriba en área, detona otros Bomb), **Tank** (lento, no se levanta, aguanta 3 golpes perdiendo la armadura por partes; una explosión lo destruye) |
| Combo | Cada impacto a menos de 2,5 s del anterior sube el combo; multiplicador ×1–×5 con «COMBO ×N» grande y barra que se vacía |
| Núcleo | 3 vidas; cada contacto quita una sola vez, con destello rojo, sacudida, «−1 vida» y alarma |
| Final | Victoria a los 90 s (+500 por vida) o derrota con el núcleo a 0. Resultado: puntuación, récord local, combo máximo, derrotados por tipo, vidas o tiempo aguantado |
| Reinicio | Palma abierta sobre el núcleo; la revancha entra directa al combate |
| Pausas | Mano ausente > 3,5 s, cambio de pestaña o **móvil movido**. En pausa nada avanza. Si el móvil se mueve, la arena se recoloca sola al ver la hoja; si no la ve en 8 s, sigue en superpuesta |
| Realismo | La mano real tapa a los gremlins que quedan detrás; el gremlin sujeto, los anillos y la flecha siempre se ven |
| Aspecto | Estilo cómic (3 tonos + contorno), arena con rejilla, luces en el borde, portales en arco que destellan, núcleo sobre pedestal con halo, animación de aparición |
| Sonido | Música sintetizada por capas que sube con cada oleada (se filtra en pausa) y ~20 efectos sintetizados |
| Accesibilidad | Reducir efectos, texto grande, modo asistido, sensibilidad del pellizco, espejo, efectos y música por separado, esquinas movibles con teclado |
| Calidad automática | Si el FPS se mantiene bajo, baja la resolución y las partículas; nunca la detección de mano |
| Publicación | Flujo de GitHub Pages gratuito con HTTPS (manual) y comprobación automática en cada `git push` |

## 2. Evidencia (todo en el PC del propietario, Windows 11, Chrome 158)

| Comprobación | Resultado |
|---|---|
| `npm run typecheck` | Sin errores |
| `npm test` | **95/95** pruebas unitarias |
| `npm run build` | Correcta |
| `npm run smoke` | **51/51** comprobaciones (sección 2.1) |

Las pruebas unitarias nuevas cubren:

- **Física:** explosión en área, cadena de Bombs, Tank que aguanta, rebota el proyectil y cae al tercer golpe o con una explosión, Tank que no se puede agarrar.
- **Reglas:** combo y su caducidad, puntos por tipo, oleadas que presentan los enemigos de uno en uno, topes de enemigos, modo asistido y marca de objetivo al apuntar.
- **Mesa:** recuperación de la pose de la cámara con una geometría conocida (focal con error < 2 %, núcleo a < 1 px del centro de la hoja, distancias en metros con error < 3 mm), detector de la hoja con precisión de esquinas < 0,6 px, y que no confunde círculos, lámparas ni hojas cortadas.
- **Vigilancia de movimiento:** no salta con ruido, exposición ni mano; sí con un desplazamiento.

### 2.1 Prueba de humo

Con el ratón haciendo de mano y cámaras falsas de Chrome recorre:

- **A, cámara falsa:** la cámara y MediaPipe arrancan y no sale ninguna petición a servidores externos (F18).
- **A2, permiso denegado:** mensaje útil y botón de reintento.
- **B, derrota:** partida completa con práctica, pausa y reinicio por gesto.
- **C, victoria:** gana, suma el bonus y guarda el récord.
- **D, mesa:** con un **vídeo sintético de una mesa con una hoja carta**, la hoja se detecta sola y el núcleo cae en su centro real (0,0 px de desvío, con imagen en espejo; error de pose 0,11 px). La altura del móvil estimada es 45,8 cm, frente a los 46 cm del vídeo generado. También prueba las esquinas a mano, que no haya falsas alarmas con el móvil quieto, la recolocación tras perder el anclaje y el paso a superpuesta.
- **E, oleada 2 (modo asistido):** se anuncia la oleada, aparecen Bomb y Tank y un Bomb lanzado explota.

Última ejecución: 28 nov 2026 (versión 1.2), **51/51**: incluye el modo sin hoja (la arena sigue al dedo con 0,0 px de desvío, se fija, y en partida pausa y sigue sola al volver el móvil a su sitio) y que reactivar la cámara no cambia el tamaño de la imagen ni el sitio de la arena. Capturas en `qa-artifacts/`.

**Lo que esto no demuestra:** que se juegue bien con una mano real, que la hoja se detecte con la luz y la mesa del jugador, ni el rendimiento en un teléfono. Todo eso es la sección 5.

## 3. Matriz de criterios (docs/06)

| ID | Caso | PC (automático) | Teléfono real |
|---|---|---|---|
| F01 | Primera apertura | PASA | NO PROBADO |
| F02 | Cámara denegada | PASA (denegación simulada) | NO PROBADO |
| F03 | Una mano, izquierda o derecha | NO PROBADO (no hay mano real en el PC) | NO PROBADO |
| F04 | Adquisición: resalta y captura una vez | PASA (simulada) | NO PROBADO |
| F05 | Sostener sin saltos | PASA (unitaria) | NO PROBADO |
| F06 | Soltar en reposo no lanza | PASA (simulada) | NO PROBADO |
| F07 | Lanzar rápido sigue la dirección | PASA (simulada) | NO PROBADO |
| F08 | Colisiones: daño, empuje, rebote, explosión | PASA (unitaria y simulada) | NO PROBADO |
| F09 | Runner, Bomb y Tank distinguibles | PASA (comportamiento y silueta distintos) | NO PROBADO |
| F10 | Núcleo pierde una vida por contacto | PASA | NO PROBADO |
| F11 | Combos en ventana estable | PASA (unitaria) | NO PROBADO |
| F12 | Termina a los 90 s o con el núcleo a 0 | PASA | NO PROBADO |
| F13 | Resultado con puntuación y victoria/derrota | PASA | NO PROBADO |
| F14 | Reinicio por gesto | PASA (simulada) | NO PROBADO |
| F15 | Pérdida de mano sin acciones fantasma | PASA (unitaria) | NO PROBADO |
| F16 | Pérdida de anclaje | PASA (simulada: aviso, pausa, recolocación; superpuesta si no hay hoja) | NO PROBADO |
| F17 | Permiso revocado / cámara cortada | PARCIAL: reintento automático y pantalla de error; sin prueba automática del corte | NO PROBADO |
| F18 | Privacidad | PASA: ninguna petición externa; vídeo solo en el dispositivo | NO PROBADO |

## 4. Riesgos abiertos

| Riesgo | Si se confirma |
|---|---|
| Ninguna cifra de teléfono real todavía | Los umbrales del pellizco, el lanzamiento y el equilibrio siguen siendo hipótesis. Si falla más del 30 % de los agarres, se arregla el control antes que nada |
| Detección de la hoja con mesas blancas, mucha luz o reflejos | Marcar esquinas a mano; si es frecuente, se ajustan los umbrales del detector con fotos reales |
| La vigilancia de movimiento puede dar falsas alarmas con cambios bruscos de luz o mesas que vibran | Pausa breve y recolocación sola; el umbral (0,55) se ajusta con la cifra «quieto» del diagnóstico |
| La silueta de la mano va ~1 detección por detrás | En movimientos muy rápidos se ve un borde; se puede desactivar en Ajustes |
| Rendimiento en iPhone con dos pasadas de render y estilo cómic | La calidad automática baja resolución y partículas; si no basta, se quitan contornos |
| Certificado local en iPhone | Usar GitHub Pages (sin certificados) |

## 5. Hoja de prueba en el teléfono (≈15 minutos)

**Preparación:** publica en GitHub Pages (guía, sección 3) o usa `iniciar.cmd`. Móvil en soporte, en horizontal, mirando a la mesa. Una hoja blanca delante. Ajustes → «Mostrar diagnóstico» → «Activar cámara».

1. **Mesa:** ¿la hoja se detecta sola? ¿Cuánto tarda? ¿La arena queda encima de la hoja? Anota la línea «Cámara» del diagnóstico (r, alt, f, err, quieto).
2. **Tutorial:** ¿entendiste los 3 pasos sin leer esta guía? ¿Cuánto tardaste en el primer golpe?
3. **Tres partidas seguidas**, reiniciando con la palma.
4. **Mueve un poco el soporte** a mitad de una partida: ¿se pausó y volvió sola la arena?

| Pregunta | Respuesta |
|---|---|
| Teléfono y navegador | |
| ¿Detección automática de la hoja? (sí / a mano / no) | |
| FPS medio y mínimo (panel de resultado) | |
| «Visión» (ms y Hz) y «Latencia» | |
| Agarres X/Y de una partida | |
| ¿Lanzamientos involuntarios? ¿Cuántos? | |
| ¿La mano tapando a los gremlins se ve bien o molesta? | |
| ¿Distinguiste Runner, Bomb y Tank? ¿Usaste algún Bomb a propósito? | |
| ¿Combo máximo conseguido? | |
| ¿Ganaste o perdiste? ¿Entendiste por qué? | |
| ¿Velocidad de los enemigos: rápida, lenta o bien? | |
| ¿Hubo pausas «El móvil se movió» sin tocarlo? | |
| ¿La música y los efectos acompañan o cansan? | |
| ¿Quisiste jugar otra? | |

## 6. Versión 1.2 (28 nov 2026): cambios tras la primera prueba del propietario

El propietario informó de tres problemas (sin cifras): el seguimiento de los dedos fallaba, al volver a activar la cámara la imagen se achicaba, y pedía un modo sin hoja.

| Problema | Cambio |
|---|---|
| Dedos que fallan | Umbrales de MediaPipe más permisivos (0,4 / 0,35 / 0,35) para no perder la mano en posturas difíciles · mediana de 3 lecturas en el pellizco (un fallo de un fotograma ya no suelta ni agarra) · umbrales que se adaptan a quien abre poco la mano (como mucho −25 %) · tolerancia a pérdidas breves 450 ms (900 ms sujetando) · **puntos en las puntas de pulgar e índice** (amarillo = pellizco) · avisos de «Falta luz» y «Acerca la mano» |
| La imagen se achica al reactivar la cámara | Se reutiliza la misma cámara física; en iPhone se cambia a la lente principal si el sistema eligió una doble/triple (cambian de zoom solas) · el encuadre se recalcula si el vídeo cambia de tamaño · se mide el escenario real, no la ventana (inmune al zoom del navegador) |
| Modo sin hoja | Arrastrar la arena con el dedo, inclinación y tamaño con rejilla de ayuda, «Fijar aquí»; perspectiva real según el sitio; recuerda la colocación; vigila si el móvil se mueve y la partida sigue sola cuando vuelve a su sitio |

**Lo que no se puede prometer:** ningún detector ve los dedos el 100 % de las veces (luz, desenfoque por movimiento, dedos tapados). Con estos cambios falla menos y, cuando falla, el jugador lo ve (los puntos) y sabe por qué (los avisos). La cifra real de agarres sale de la hoja de prueba de la sección 5.

## 7. Siguiente tanda (acordada con el propietario)

- **Fuera de alcance de esta versión, para plantear:** multijugador, clasificación en línea, cuentas, dos manos, más enemigos y jefes. Los tres primeros chocan con condiciones del kit (sin backend, sin pagos, sin login): habría que decidir cómo hacerlos sin romperlas (por ejemplo, multijugador local por turnos en el mismo móvil y clasificación solo local).
- **Modelos 3D esculpidos** en lugar de geometría generada (con licencia verificable) y **más música** (temas por oleada).
- Calibración con las cifras de la sección 5.
