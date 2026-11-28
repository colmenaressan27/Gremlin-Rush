# 11 — Guía de instalación y uso (Windows 11 + móvil)

No hace falta programar ni tener un Mac. Todo lo que se instala es gratuito.

## 1. Instalar en Windows 11 (una sola vez)

1. Abre la carpeta del proyecto en el Explorador de archivos.
2. Doble clic en **`setup.cmd`**.
   - Si no tienes Node.js, lo instala con `winget` y te pide cerrar la ventana y volver a ejecutar `setup.cmd`.
   - Después instala las dependencias y descarga el modelo de detección de manos (unos 8 MB). Necesita Internet solo esta vez.
3. Cuando diga «Instalación completa», ya está.

Requisito: Node.js 22 o superior (el script lo comprueba).

## 2. Arrancar el juego

Doble clic en **`iniciar.cmd`**. Se abre una ventana con dos direcciones:

- **Local** (`https://localhost:8443/`): para abrir el juego en este PC.
- **Network** (`https://192.168.x.x:8443/`): para abrirlo en el móvil.

Deja esa ventana abierta mientras juegas. Para parar: `Ctrl + C` o cierra la ventana.

La primera vez, Windows puede preguntar por el Firewall: permite **Node.js** en **redes privadas**. Sin eso el móvil no puede conectarse.

## 3. Abrirlo en el móvil

1. PC y móvil en la **misma Wi-Fi**.
2. Escribe en el navegador del móvil la dirección **Network** completa, empezando por `https://`.
3. Aparece un aviso de certificado. Es normal: el certificado lo genera tu propio PC y ninguna autoridad lo conoce.
   - **iPhone (Safari):** «Mostrar detalles» → «visitar este sitio web» → confirmar.
   - **Android (Chrome):** «Configuración avanzada» → «Acceder a … (no seguro)».
4. Pulsa **Activar cámara** y acepta el permiso.

> Pendiente de validación manual: este acceso por certificado local está comprobado con Chrome de escritorio, no todavía con un iPhone ni un Android reales.

### Opción recomendada para jugar sin el PC: publicarlo gratis en GitHub Pages (HTTPS)

El repositorio ya incluye el flujo de publicación (`.github/workflows/pages.yml`). **Solo se ejecuta cuando tú lo pides.** Resultado: una dirección `https://<tu-usuario>.github.io/Gremlin-Rush/` que abre en cualquier móvil sin avisos de certificado y sin tener el PC encendido.

1. Sube los cambios a GitHub (`git push`).
2. En GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions** (una sola vez).
3. Pestaña **Actions → «Publicar en GitHub Pages» → Run workflow**. Tarda unos 2 minutos.
4. La dirección aparece en el resumen de la ejecución y en Settings → Pages.

La página es pública (cualquiera con el enlace puede abrirla). La cámara se sigue procesando solo en el móvil de cada jugador: no hay servidor que reciba vídeo. Para retirarla: Settings → Pages → Unpublish site.

Cada vez que haya cambios, se repite el paso 3. La comprobación automática (`.github/workflows/ci.yml`: tipos, pruebas y compilación) se ejecuta sola en cada `git push` y no publica nada.

### Plan B si el certificado local da problemas: túnel HTTPS gratuito

Esto hace que la **página** del juego sea accesible desde Internet mientras el túnel esté abierto (el vídeo de la cámara sigue sin salir del móvil). Úsalo solo si estás de acuerdo con eso.

1. Instala la herramienta una vez, en una terminal: `winget install -e --id Cloudflare.cloudflared`
2. En una terminal dentro de la carpeta del proyecto: `npm run dev:tunel`
3. En otra terminal: `cloudflared tunnel --url http://localhost:5190`
4. Abre en el móvil la dirección `https://….trycloudflare.com` que muestra la segunda terminal. No hay aviso de certificado ni hace falta cuenta.

## 4. Montaje físico y la hoja sobre la mesa

- Móvil en un **soporte estable**, en **horizontal**, cámara trasera mirando a la mesa en diagonal (unos 45°), a 30–40 cm de la superficie.
- Pon una **hoja blanca** (carta o A4, la que elijas en Ajustes) sobre la mesa, delante del móvil. Que se vea **entera** en la imagen y que la mesa sea más oscura que la hoja (madera, tela o cualquier color que no sea blanco).
- Al pulsar «Activar cámara», el juego busca la hoja: dibuja su contorno en amarillo, se pone verde cuando la ve estable y **la arena se pega encima** sola (en 1–2 segundos). El chip de arriba dice «Arena pegada a la mesa · no muevas el móvil».
- **Deja la hoja y el móvil quietos** durante la partida. Si el móvil se mueve, el juego lo nota y pausa: sigue solo si el móvil vuelve a su sitio o si vuelve a ver la hoja; si en 8 segundos no pasa ninguna de las dos cosas, sigue con la arena donde estaba en la pantalla.
- Si no la encuentra: «Marcar esquinas a mano» y arrastra los 4 puntos a las esquinas de la hoja → «Fijar arena aquí».

### Sin hoja

«Jugar sin hoja» coloca la arena a mano sobre cualquier superficie:

1. Aparece la arena con una **rejilla amarilla** que se extiende por la mesa.
2. **Arrástrala con el dedo** hasta donde la quieras (también con las flechas del teclado).
3. Mueve **Inclinación** hasta que la rejilla parezca tumbada sobre la mesa (sus líneas deben ir en la misma dirección que los bordes o las vetas de la mesa). **Tamaño** cambia lo grande que se ve.
4. Pulsa **«Fijar aquí»**. La arena se queda en ese sitio de la mesa y el chip dice «Arena fijada a la mesa · no muevas el móvil».

El juego recuerda dónde la fijaste: la próxima vez basta con comprobarlo y pulsar «Fijar aquí». Si el móvil se mueve en plena partida, se pausa y sigue sola en cuanto el móvil vuelve a su sitio (o a los 8 segundos, con la arena donde estaba). Para recolocarla: «Ajustar arena» → «Mover la arena». Para volver a la hoja: «Usar una hoja».

### Para que la cámara vea bien los dedos

- **Mucha luz**, de frente o desde arriba. Con poca luz la cámara alarga la exposición y los dedos salen movidos: el juego avisa con «Falta luz».
- La mano a **25–40 cm de la cámara**: si se ve muy pequeña, el juego avisa «Acerca la mano».
- Pellizca con las **puntas** de pulgar e índice y que la cámara vea esas dos puntas (no las tapes con el resto de la mano).
- Mientras juegas verás **dos puntos blancos** en las puntas de tu pulgar e índice, unidos por una línea: es lo que ve el detector. Cuando la línea se pone **amarilla y continua**, el pellizco cuenta. Si los puntos no aparecen o saltan, la cámara no está viendo bien la mano.
- Te sientas detrás del móvil, viendo la pantalla, y metes **una mano** en la imagen por un lado o por debajo. La mano tapa a los gremlins que quedan detrás de ella, como si estuvieran de verdad en la mesa.
- Luz uniforme y abundante. Evita una ventana o lámpara justo detrás de la mesa (contraluz).
- La mano debe verse entera, con el pulgar y el índice visibles para la cámara.

Esta postura es una recomendación de partida **sin validar todavía en un teléfono**. Si resulta incómoda, prueba la cámara frontal (Ajustes → Cámara → Frontal) con el móvil mirando hacia ti.

## 5. Cómo se juega

**Objetivo:** que el núcleo del centro aguante 90 segundos. Los gremlins salen de los portales naranjas y van hacia él; cada uno que lo toca le quita una de sus tres vidas. Para eliminarlos, atrapa uno y lánzalo contra otro: caen los dos y sumas puntos. Encadena golpes seguidos (menos de 2,5 s entre uno y otro) para subir el **combo** hasta ×5.

La primera vez hay un **tutorial** de 3 pasos, sin reloj ni peligro: atrapar, lanzar contra otro y «¡Defiende el núcleo!». Después, el combate tiene **3 oleadas**: solo Runners; llegan los Bomb y los Tank; y la oleada final. Si quitas la mano más de unos segundos, cambias de pestaña o se mueve el móvil, la partida se pausa sola y sigue cuando todo vuelve a estar en su sitio.

| Enemigo | Cómo reconocerlo | Qué hacer |
|---|---|---|
| Runner | Verde, ovalado, orejas | Munición básica: atrápalo y lánzalo |
| Bomb | Naranja, redondo, con mecha | Lánzalo contra un grupo: explota y derriba a todos los de alrededor (y a otros Bomb) |
| Tank | Morado, ancho, con casco | No se puede levantar. Dale 3 golpes (pierde la armadura por partes) o hazle explotar un Bomb cerca |

| Quieres… | Haz… |
|---|---|
| Empezar o repetir | Palma abierta y quieta sobre el núcleo hasta que se llene el anillo |
| Atrapar | Acerca la mano a un gremlin (se marca con un anillo amarillo) y junta pulgar e índice |
| Cargar | Mantén el pellizco; el anillo crece y cambia de blanco a naranja |
| Lanzar | Mueve la mano hacia el objetivo y abre los dedos **durante** el movimiento; la flecha amarilla indica hacia dónde saldrá |
| Soltar sin lanzar | Abre los dedos con la mano quieta |

La pantalla solo se toca antes de jugar: para dar permiso, cambiar ajustes y colocar la arena.

**Ajustes disponibles** (pantalla inicial): cámara trasera/frontal, hoja de referencia (carta o A4), sensibilidad del pellizco, invertir espejo, reducir efectos, efectos de sonido, música, la mano real tapa a los gremlins, texto grande, modo asistido (enemigos más lentos) y diagnóstico. **Ajustar arena** (pantalla de preparación): con hoja, tamaño, «Buscar la hoja otra vez», «Marcar esquinas a mano» y «Jugar sin hoja»; sin hoja, «Mover la arena» y «Usar una hoja». Todo se guarda solo en ese dispositivo.

**Privacidad:** el vídeo se analiza dentro del navegador del móvil. No se graba, no se envía a ningún servidor y no hay cuentas ni analíticas. Para apagar la cámara: botón «Ajustes» (antes o después de una ronda) o cierra la pestaña.

## 6. Si algo falla

| Síntoma | Qué hacer |
|---|---|
| El móvil no carga la página | Si el PC cambió de Wi-Fi desde que abriste `iniciar.cmd`, la dirección «Network» ya no vale: cierra la ventana y ábrela de nuevo. Además: misma Wi-Fi; dirección con `https://` y `:8443`; permite Node.js en el Firewall; algunas redes de invitados bloquean la conexión entre dispositivos |
| «Sin permiso de cámara» | Sigue los pasos de la pantalla y pulsa «Reintentar» |
| «Hace falta una conexión segura» | Abriste `http://`; usa la dirección `https://` |
| La mano se mueve al revés | Ajustes → Invertir espejo |
| Cuesta atrapar | Ajustes → sube la sensibilidad; mejora la luz; acerca la mano a la cámara |
| Se lanza sin querer | Baja la sensibilidad y avísame con la línea «Último» del diagnóstico |
| «No se pudo cargar el detector de mano» | Ejecuta `setup.cmd` otra vez (faltó la descarga del modelo) |
| No encuentra la hoja | Que se vea entera y sin la mano encima; mesa más oscura que la hoja; más luz y sin reflejos fuertes. Si sigue sin verla: «Marcar esquinas a mano» o «Jugar sin hoja» |
| Los dedos fallan (no agarra, suelta solo) | Más luz; mano a 25–40 cm; que se vean las puntas de pulgar e índice (los dos puntos blancos deben seguirlas sin saltar). Si agarra mal, Ajustes → sube la sensibilidad; si suelta sin querer, bájala |
| Al volver a activar la cámara la imagen cambia de tamaño | Ya corregido en la versión 1.2: se reutiliza la misma cámara. Si aún ocurre, anota la línea «Cámara» del diagnóstico antes y después |
| La arena no coincide con la hoja | Revisa en Ajustes que el tamaño de hoja (carta/A4) sea el correcto y pulsa «Buscar la hoja otra vez» |
| «El móvil se movió» sin haberlo tocado | Una vibración de la mesa o un cambio brusco de luz. Fija mejor el soporte; si ocurre a menudo, avísame con la línea «Cámara» del diagnóstico (el valor «quieto» baja de 0,55 cuando el juego cree que se movió) |
| Los gremlins desaparecen alrededor de la mano | Es la mano real tapándolos; si molesta, Ajustes → desactiva «La mano real tapa a los gremlins» |
| Va a tirones | Activa el diagnóstico y anota FPS y Visión; prueba añadiendo `?delegate=cpu` a la dirección |

## 7. Comandos para quien quiera revisar el proyecto

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor local sin HTTPS (`http://localhost:5190`), solo para este PC |
| `npm run dev:movil` | Lo mismo que `iniciar.cmd` |
| `npm test` | Pruebas unitarias |
| `npm run smoke` | Prueba de humo automática en Chrome: cámara falsa, mano simulada con el ratón y un vídeo sintético de una mesa con una hoja para el anclaje; capturas en `qa-artifacts/` |
| `npm run build` | Versión estática en `dist/`, la misma que se publica en GitHub Pages |

Parámetros de dirección útiles: `?diag=1` (diagnóstico), `?delegate=cpu` (detección sin GPU), `?sim=1` (solo desarrollo: el ratón hace de mano; botón izquierdo = pellizco, botón derecho o tecla O = palma abierta). Solo en desarrollo o simulación: `?duracion=N` acorta la partida y `?inicio=N` la empieza con N segundos transcurridos.

## 8. Dependencias y licencias

| Paquete | Uso | Licencia |
|---|---|---|
| three 0.187 | Render 3D | MIT |
| @mediapipe/tasks-vision 1.2 | Detección de mano (runtime WASM) | Apache-2.0 |
| Modelo `hand_landmarker.task` (Google) | Modelo de 21 puntos de la mano | Apache-2.0 |
| @fontsource-variable/fredoka | Tipografía Fredoka | OFL-1.1 |
| vite 8, vitest 5 | Servidor de desarrollo, compilación y pruebas | MIT |
| typescript 7 | Comprobación de tipos | Apache-2.0 |
| @vitejs/plugin-basic-ssl | Certificado local para HTTPS | MIT |
| playwright-core | Prueba de humo (usa el Chrome ya instalado) | Apache-2.0 |

No hay modelos 3D, imágenes, sonidos ni música de terceros: las figuras son geometría generada por código y los sonidos y la música se sintetizan en el navegador. La detección de la hoja y el cálculo de la pose son código propio. Ningún servicio de pago, clave ni cuenta (GitHub Pages es gratuito para repositorios públicos).
