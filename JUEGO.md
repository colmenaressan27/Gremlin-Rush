# JUEGO — Gremlin Rush

> Biblia del juego: fuente de verdad de concepto, arte y sensaciones. Resume y concreta `docs/01_GDD.md`, `docs/02_CONTROLES_MANOS.md` y `docs/04_ARTE_Y_RECURSOS.md`. Si el código la contradice, gana la biblia (o se actualiza primero la biblia). Los valores numéricos viven en `src/config/gameConfig.ts`.

## 1. Concepto
- **En una frase:** atrapas gremlins con los dedos y los lanzas contra los demás para defender un núcleo; los enemigos son tu munición.
- **Pilares (3):** manipulación tangible con la mano · caos legible con combos · partidas de 90 segundos que piden revancha.
- **Bucle principal:** elegir presa → pellizcar → cargar/apuntar → soltar con impulso → choque y cadena → siguiente presa.
- **Plataforma y controles:** web móvil (Safari iOS, Chrome Android), móvil en soporte apuntando a la mesa. **Una mano frente a la cámara; ningún control táctil durante la partida.**
- **Escenario:** la arena se pega a la mesa real usando una hoja blanca (carta o A4) como referencia. Sin hoja, el jugador la coloca a mano sobre la mesa (arrastrar, inclinar, «Fijar aquí»).

| Gesto | Acción | Dónde |
|---|---|---|
| Pellizco pulgar–índice sobre un gremlin | Agarrar | Partida |
| Mantener el pellizco | Cargar (máx. ~0,8 s) | Partida |
| Abrir los dedos con la mano en movimiento | Lanzar en esa dirección | Partida |
| Abrir los dedos con la mano quieta | Soltar sin lanzar | Partida |
| Palma abierta mantenida ~1,2 s sobre el núcleo | Empezar / repetir | Solo menús |

## 2. Dirección de arte
- **Estilo:** juguete de mesa caótico; 3D estilizado low-poly con materiales simples, siluetas fuertes y brillos medidos. Humor, sin gore.
- **Acabado:** sombreado de cómic en 3 tonos (`MeshToonMaterial`) y contorno tinta por casco invertido en cuerpos, orejas, tapa del Bomb y pedestal. Sin posprocesado.
- **Estado actual:** todo es geometría generada por código (sin modelos de terceros). Es un acabado digno para la demo; los modelos esculpidos quedan para la siguiente tanda.
- **Resolución y escalado:** canvas WebGL a pantalla completa sobre el vídeo; `devicePixelRatio` limitado a 2 y degradable a 1,5 y 1.
- **Paleta (hex):** noche tinta `#14152B` (arena, paneles) · verde gremlin `#A5F02D` (Runner, borde, acción positiva) · naranja caos `#FF7D31` (portales, Bomb, peligro) · violeta armadura `#8062F2` (Tank) · amarillo score `#FFE15A` (combos, resaltado, carga) · blanco humo `#F5F2ED` (texto) · rojo alerta `#F14F65` (daño, mano perdida).
- **Tipografía:** Fredoka Variable (OFL-1.1), servida en local. Texto de HUD ≥ 16 px sobre panel oscuro.
- **Formas:** redondo = gremlin vivo; anillo en el suelo = interacción (amarillo capturable, blanco→naranja carga); flecha amarilla = «esto será un lanzamiento».
- **Cada enemigo se reconoce por silueta, no solo por color:** Runner ovalado con orejas asimétricas y barriga clara (agita los brazos y abre la boca al ser atrapado); Bomb esférico con tapa, mecha y chispa (parpadea en rojo y abre mucho los ojos con la mecha encendida); Tank ancho y bajo con casco, placa frontal y hombreras que se caen y dejan grietas al recibir golpes.
- **Arena:** suelo con rejilla hexagonal (más translúcido sobre la mesa real), borde en relieve con 12 luces en secuencia, 6 portales en arco que destellan al salir un gremlin, núcleo de cristal sobre pedestal con halo giratorio y 3 arcos de integridad. Al fijarse en la mesa, la arena se materializa con un rebote y una onda.
- **Mano real:** la mano del jugador tapa a los gremlins que quedan detrás (silueta invisible a partir de los 21 puntos detectados). El gremlin sujeto, los anillos y la flecha se dibujan siempre por encima.
- **UI/HUD:** píldoras en los bordes superiores (puntos y corazones, cronómetro, modo de anclaje, estado de mano), combo bajo la puntuación, rótulo de oleada en el tercio superior, tutorial y ayuda abajo; nada sobre el centro de la arena.

## 3. Game feel
| Parámetro | Valor | Nota |
|---|---|---|
| Seguimiento del gremlin agarrado | amortiguación exponencial k = 30 | sin saltos, independiente del FPS |
| Carga | 0 → 1 en 0,8 s | +30 % de velocidad a carga máxima |
| Umbral de lanzamiento | 1,7 arena/s de mano | por debajo, se suelta sin lanzar |
| Velocidad de lanzamiento | 2,4 – 6,5 arena/s | rebote en borde 0,72 |
| Ayuda de puntería | cono de 13°, fuerza 0,55 | suave, nunca cambia de objetivo evidente |
| Hit stop | 60 ms (90 ms en explosión) | al impactar |
| Combo | ventana de 2,5 s, ×1 → ×5 | «COMBO ×N» grande con barra que se vacía; el GDD proponía ~2 s |
| Explosión del Bomb | radio 0,42 arena, 3 de daño | onda en el suelo que marca el radio real; detona en cadena a otros Bomb (0,16 s) |
| Armadura del Tank | 3 golpes | el proyectil rebota con la mitad de velocidad; «¡CRAC!», chispas y vibración |
| Sacudida | máx. 0,03 unidades de arena | solo la arena virtual; el vídeo real no se mueve |
| Partículas | 96 en pool, 0,3–0,6 s | se reducen con calidad baja y «reducir efectos» |
| Combo sonoro | escala pentatónica ascendente | cada golpe encadenado sube una nota |
| Daño al núcleo | destello rojo, sacudida 0,9, «−1 vida», alarma grave | lo más llamativo de la partida: nunca hay daño invisible |

Todos estos valores son hipótesis iniciales **pendientes de playtest en móvil real**.

## 4. Audio
- **Música:** sintetizada en el navegador con un secuenciador propio (La menor, Am–F–C–G). Capas que se suman con la tensión: menú (acordes y arpegio lento, 96 BPM) → práctica (+ bajo) → oleada 1 (+ bombo y charles, 112) → oleada 2 (+ caja y arpegio rápido, 120) → oleada final (+ melodía, 128) → últimos 10 s (+ nota de tensión, 138). En pausa suena filtrada y más baja; al acabar calla para la fanfarria. Ajuste propio («Música»), independiente de los efectos.
- **Efectos:** sintetizados con Web Audio (sin archivos externos): resaltar, agarrar, pellizco vacío, carga completa, lanzar, mecha, soltar, rebote, golpe (sube de nota con el combo), armadura, rotura de Tank, explosión, «pesa mucho», paso de tutorial, oleada, confirmar, fin, mano perdida. Variación de tono ±5 %. Se activan con el toque inicial de «Activar cámara».

## 5. Accesibilidad del juego
- [x] Reducir efectos (sacudida, partículas, vibración); respeta `prefers-reduced-motion` por defecto
- [x] Sonido activable; todo aviso sonoro tiene señal visual
- [x] Información no solo por color (formas, texto, bordes distintos en el estado de mano)
- [x] Sensibilidad del pellizco ajustable antes de jugar; mano izquierda o derecha
- [x] Pausa automática si se corta la cámara
- [x] Texto grande (+20 % en HUD y menús)
- [x] Modo asistido: enemigos un 28 % más lentos y apariciones un 30 % más espaciadas
- [x] Esquinas de la hoja movibles también con las flechas del teclado
- [ ] Contraste alto específico (siguiente tanda)
- **Excepción deliberada:** no hay control por teclado ni táctil durante la partida; el control gestual es la premisa del juego.

## 6. Rendimiento
- **Meta:** ≥ 30 FPS estables en iPhone 13 Pro Max y Android de gama media, con detección de mano a la cadencia de la cámara (~30 Hz).
- **Presupuestos:** ≤ 9 enemigos simultáneos · 96 partículas · sin sombras dinámicas · geometrías y materiales compartidos · cero asignaciones en el bucle propio.
- **Coste del anclaje:** la hoja se busca ~4 veces por segundo sobre una copia de 320 px, **solo en la preparación**; en partida solo se compara una miniatura de 48 px cada 300 ms para saber si el móvil se movió. La silueta de la mano son ~200 triángulos y una segunda pasada de render muy pequeña.
- **Regla:** si falta rendimiento se degradan los efectos visuales, nunca la detección de la mano.

## 7. Contenido y estado
- **Preparación:** la cámara busca una hoja blanca sobre la mesa y fija la arena encima (o el jugador marca sus 4 esquinas con el dedo, o elige «Jugar sin hoja»). Palma abierta sobre el núcleo para empezar.
- **Partida (versión 1.0):**
  1. *Tutorial* — solo la primera vez, sin reloj ni peligro, con tarjeta de 3 pasos: atrapa (🤏) → lanza contra otro (💥) → «¡Defiende el núcleo!» (🛡️, 2,6 s de respiro). Si el jugador suelta sin impulso, la tarjeta le explica cómo lanzar.
  2. *Combate de 90 s en 3 oleadas* (fracciones de la duración, para que una partida acortada en pruebas conserve la estructura):

     | Oleada | Tiempo | Enemigos | Aparición | Velocidad | Máx. atacantes |
     |---|---|---|---|---|---|
     | 1 «Llegan los Runners» | 0–25 s | Runner | 3 → 2,4 s | 0,14 → 0,16 | 4 |
     | 2 «¡Cuidado: Bombs y Tanks!» | 25–55 s | el 1.º es un Bomb; primer Tank a los 40 s | 2,7 → 2,1 s | 0,15 → 0,18 | 6 |
     | Final «¡Aguanta!» | 55–90 s | mezcla de los tres | 1,9 → 1,3 s | 0,17 → 0,21 | 8 |

     Rótulo grande y 2,4 s sin apariciones en cada cambio de oleada. Topes: 9 enemigos vivos, 3 Bombs, 2 Tanks. Nunca aparecen en un portal pegado a la mano.
  3. *Final* — derrota si el núcleo llega a 0; victoria si aguanta, con +500 por vida. Resultado: puntuación, récord local, combo máximo, derrotados (total y por tipo), vidas o porcentaje aguantado.
- **Enemigos:**

  | Enemigo | Comportamiento | Uso táctico | Puntos |
  |---|---|---|---|
  | Runner | Rápido (×1), ruta que serpentea | Munición básica | 100 |
  | Bomb | Velocidad media (×0,8). Lanzado, explota al chocar o a los 0,9 s; golpeado, explota donde está | Área: derriba a todos en 0,42 y detona otros Bomb | 150 |
  | Tank | Lento (×0,5). **No se puede levantar** («¡Pesa mucho!»). Aguanta 3 golpes; una explosión lo destruye | Bloquea trayectorias; pide un Bomb o 3 golpes | 250 |
- **Munición:** un gremlin lanzado que golpea a alguien se «gasta» al detenerse (puntúa su tipo, sin multiplicador). Si falla, sobrevive y vuelve a atacar.
- **Combo:** cada impacto (golpe, golpe a armadura o víctima de explosión) dentro de 2,5 s del anterior sube el combo; el multiplicador es el número de impactos, de ×1 a ×5. Solo los derribos dan puntos. Sujetar no da puntos.
- **Pausa:** automática si la mano falta más de 3,5 s en combate, si se cambia de pestaña o si el móvil se mueve (la arena se recoloca sola al reencontrar la hoja; si no aparece en 8 s, la partida sigue con la arena superpuesta).
- **Anclaje:** pegado a la mesa con hoja — implementado · sin hoja, colocado a mano sobre la mesa — implementado · superpuesto — solo en simulación y pruebas.

## 8. Decisiones
| Fecha | Decisión | Por qué |
|---|---|---|
| 2026-11-10 | Vite + TypeScript + Three.js + MediaPipe Hand Landmarker, todo servido en local | Pila sugerida por el kit; mantenida y con licencias MIT/Apache-2.0 |
| 2026-11-10 | Anclaje por defecto: arena superpuesta calibrable, etiquetada «no anclada» | Con el móvil en soporte fijo equivale a un anclaje y no compite por GPU con la detección de mano; MindAR no publica versiones desde enero de 2024 |
| 2026-11-10 | Física 2.5D propia (círculos en un plano), sin Rapier | Menos de una docena de cuerpos; más ligera y más fácil de ajustar |
| 2026-11-10 | La velocidad de lanzamiento se mide con el nudillo del índice, no con las puntas | Las puntas se mueven al abrir los dedos y provocarían lanzamientos falsos |
| 2026-11-10 | Inicio/reinicio con palma abierta mantenida sobre el núcleo | Gesto muy distinto del pellizco; con bloqueo inicial para no confundirlo con «soltar» |
| 2026-11-10 | Ayuda contextual abajo, no arriba | Arriba tapa el fondo de la arena, por donde entran los gremlins |
| 2026-11-11 | El proyectil que acierta se gasta; el que falla sobrevive | Refuerza «enemigos como munición», permite cadenas en un mismo lanzamiento y evita que un Runner solitario sea imposible de eliminar para siempre |
| 2026-11-11 | La práctica termina con el primer golpe y sus gremlins quedan como munición inofensiva | El reloj no corre hasta que el jugador demuestra que sabe atrapar y lanzar; convertirlos en atacantes los dejaba a un paso del núcleo |
| 2026-11-11 | Los enemigos no aparecen en portales a menos de 0,55 de la mano | El GDD pide no hacer aparecer enemigos bajo la mano |
| 2026-11-11 | Pausa solo tras 3,5 s sin mano, nunca por gesto | No se puede pausar a voluntad con ausencias breves; en pausa no avanza nada, así que no se gana ventaja |
| 2026-11-14 | Bomb explota al chocar (o a los 0,9 s de vuelo); Tank no se levanta y cae con 3 golpes o una explosión | Cada enemigo plantea una decisión distinta (GDD): munición de área frente a obstáculo |
| 2026-11-14 | Combo por ventana de 2,5 s en lugar de ~2 s | Con mano real, entre lanzamiento y lanzamiento pasan más de 2 s; valor pendiente de playtest |
| 2026-11-28 | La arena se pega a la mesa con una **hoja de papel** (carta o A4) detectada en la imagen, sin librerías nuevas | Funciona igual en iPhone y Android (WebXR no existe en Safari iOS y choca con el acceso a la cámara que necesita la detección de mano); con el móvil en soporte basta calcular la pose una vez; una hoja la tiene cualquiera, no hace falta imprimir un marcador |
| 2026-11-28 | Pose a partir de la hoja: homografía + focal estimada + refinamiento Levenberg–Marquardt | La arena queda exactamente sobre la hoja (error < 0,1 px en la prueba sintética) y con la altura real de la cámara |
| 2026-11-28 | Vigilancia de movimiento por correlación de una miniatura de 48 px, excluyendo la mano | F16: sin sensores ni permisos extra (iOS pide permiso para el acelerómetro); insensible a cambios de exposición |
| 2026-11-28 | La mano real tapa lo virtual con una silueta de profundidad, no con segmentación | Coste casi nulo; la segmentación de personas competiría con la detección de mano por la GPU |
| 2026-11-28 | Música sintetizada por capas según la oleada | Sin archivos ni licencias; la intensidad acompaña a la partida |
| 2026-11-28 | **Sin hoja**: la arena se coloca a mano (arrastrar, inclinación, tamaño, «Fijar aquí») con perspectiva real según dónde se ponga; sustituye a la arena superpuesta | Con el móvil en soporte, una arena fijada en la imagen *es* una arena fijada en la mesa; la rejilla ayuda a igualar la inclinación; la vigilancia de movimiento avisa si el móvil se mueve |
| 2026-11-28 | Si el móvil se mueve en partida se conserva la colocación y la partida sigue sola cuando vuelve a su sitio (correlación ≥ 0,8 tres veces) | No hace falta tocar la pantalla para recuperarse; un golpe al soporte no arruina la partida |
| 2026-11-28 | Seguimiento de dedos más robusto: umbrales de MediaPipe 0,4/0,35/0,35, mediana de 3 lecturas en el pellizco, umbrales adaptados a la apertura de mano del jugador (como mucho −25 %), tolerancia a pérdidas 450/900 ms | El detector insiste más antes de perder la mano y un fallo de un solo fotograma ya no suelta ni agarra; nunca puede ser "100 %": por eso, además, se ven los dedos detectados y se avisa de poca luz o mano pequeña |
| 2026-11-28 | Misma cámara física al reactivar; en iPhone se prefiere la lente principal; el encuadre se recalcula si el vídeo cambia de tamaño | Al reactivar la cámara la imagen podía cambiar de lente o resolución y la arena "encogerse" |
