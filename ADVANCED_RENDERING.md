# Motor de trazo

El trazo que se ve al dibujar, el de la muestra del panel y el de los archivos exportados salen de la misma función, `buildStrokeShape`. Cada trazo es una forma rellena hecha con curvas de Bézier, no una línea con grosor fijo.

## Archivos

| Archivo | Función |
| :--- | :--- |
| `src/scripts/stroke-input.ts` | Recoge las posiciones del puntero y dibuja el trazo en curso |
| `src/scripts/stroke-engine.ts` | Limpia las posiciones, calcula el grosor y construye el contorno. Lo pinta en un canvas o lo escribe como `<path>` |
| `src/scripts/sheet-view.ts` | Ajusta los lienzos a la resolución de la pantalla y pinta los trazos terminados |
| `src/scripts/curve-fitting.ts` | Ajusta curvas de Bézier cúbicas a una lista de puntos (algoritmo de Schneider) |

`signature_pad` solo aporta los eventos de inicio y fin y la lista de trazos. No pinta nada.

## Pasos

1. **Captura.** Se usan todas las posiciones que entrega el navegador (`getCoalescedEvents`), no solo una por fotograma.
2. **Limpieza** (`refineStroke`, una sola vez, al soltar):
   - Reparte los puntos a la misma distancia sobre una curva Catmull-Rom centrípeta.
   - Suaviza con una regresión cuadrática local, que quita el temblor sin encoger los bucles. El control "Suavizado de curvas" decide cuánto; en 0 % no se suaviza.
   - Quita los temblores (`steadyRadii`): alarga el tramo que promedia mientras el trazo se mueva menos de lo que mide un temblor. En rectas y curvas amplias llega lejos; en bucles y letras pequeñas se queda como estaba. El control "Corrección de temblores" decide qué tamaño de ondulación cuenta como temblor; en 0 % no se corrige ninguna.
   - Detecta las esquinas y suaviza cada tramo por separado para que sigan siendo esquinas.
   - Guarda en cada punto un peso (`weight`) de 0, fino, a 1, grueso. Depende de la velocidad o, con un lápiz que la informe, de la presión.
3. **Contorno** (`buildStrokeShape`): desplaza los dos bordes según el peso, afina las puntas, redondea los giros más cerrados que la punta y ajusta curvas de Bézier a cada borde.

El peso se guarda en el punto, así que mover, girar, escalar, copiar o deshacer no cambia la forma del trazo.

Las distancias y velocidades de la limpieza se miden en píxeles de pantalla. El zoom no cambia cuánto se suaviza el gesto.

Mientras se dibuja, solo se vuelve a limpiar el final del trazo (`refineLive`), para que un trazo largo no vaya más lento. Al soltar se limpia entero.

## Resolución en pantalla

Un píxel del lienzo es siempre un píxel de la pantalla, con cualquier zoom y escala de Windows. Si el navegador tuviera que estirar o encoger el lienzo, las curvas y diagonales se verían escalonadas. Por la misma razón, `.canvas-container` no lleva `will-change: transform`: con Windows al 125 o 150 % dejaba el lienzo entre dos píxeles y el trazo se veía borroso.

Para que no cueste memoria, los lienzos cubren solo la parte visible de la hoja y su margen (`CANVAS_MARGIN`). `syncSheetView` los recoloca y `paintSheet` repinta los trazos en cada cambio de zoom, posición o tamaño. Lo que se pinte en el lienzo fuera de `paintSheet` se borra en el siguiente cambio.

## Estilos

El grosor mínimo y máximo de cada estilo está en `getThicknessRange` (`canvas.ts`). El suavizado y las puntas, en `PROFILES` (`stroke-engine.ts`).

| Estilo | Grosor respecto al elegido | Puntas |
| :--- | :--- | :--- |
| Fino | 95–105 % | Redondas |
| Marcador | 90–110 % | Redondas |
| Pluma | 60–140 % | Algo afinadas |
| Natural | 50–150 % | Afinadas |
| Pincel | 20–180 % | Muy afinadas |

"Trazo uniforme" iguala el mínimo y el máximo y quita el afinado.

## Imágenes importadas

- **Mantener original**: la imagen es un elemento más de la lista de trazos, con sus cuatro esquinas como puntos (`sheet-image.ts`). `paintStroke` y `strokeToSvg` la reconocen por el campo `image`. En el SVG va dentro de un `<image>`.
- **Convertir en vectores**: `traceImage` (`image-tracing.ts`) lee cuánta tinta y de qué color hay en cada píxel (`ink-map.ts`), amplía las imágenes pequeñas hasta que las formas cubren cada píxel lo mismo que en el original, y recorre el borde de cada mancha y de sus huecos, con precisión menor que un píxel. `fitOutline` (`contour-fitting.ts`) lo convierte en rectas, esquinas y curvas de Bézier. Cada mancha es un elemento con el campo `outline`, que guarda los comandos del trazado (`M`, `L`, `C`, `Z`); sus coordenadas están en `points`, así que se mueve y escala como un trazo. No tiene grosor ni estilo. Los colores que se tocan son piezas separadas. Las formas conservan el color original o toman todas el del panel, según se elija; si no se distingue sobre la hoja, la ventana avisa y no lo cambia.

No hay valores que ajustar: todos salen de la imagen. Solo se elige el color de las formas y qué colores detectados quitar.

La conversión se ejecuta en un *worker* para no bloquear la ventana. Las fotos se vuelven a codificar en su formato al importarlas, para que la ubicación y otros metadatos no acaben en el SVG exportado.

## SVG

Cada trazo es un único `<path>` relleno con la regla `nonzero`. La opacidad va en `fill-opacity`, porque varios editores vectoriales no leen `rgba()`.
