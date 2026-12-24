---
name: Firmas Vectoriales
personality: "Tinta sobre papel: un escritorio neutro donde lo único con color es la acción"
tokens:
  primary: "#3f5fdd (oscuro) / #2743b8 (claro)"
  background: "#121211 (oscuro) / #e4e2db (claro)"
  font-display: "Geist"
  font-body: "Geist"
---

# DESIGN.md — Firmas Vectoriales

Los valores viven en `src/styles/_variables.scss`. Si un token cambia allí, este archivo se actualiza en el mismo commit.

## 1. Overview & Brand Personality

Herramienta de trabajo, no página de marketing. La interfaz es neutra y compacta para que la firma sea lo que más se ve. El color se reserva para la tinta azul de las acciones y de lo seleccionado. El detalle propio es la hoja vacía: muestra la línea de firma de un contrato, con su ✕, y desaparece al dibujar.

## 2. Color System & Semantic Roles

El tema oscuro es el predeterminado (`body`). El claro se activa con `body.light-mode`.

| Token | Oscuro | Claro | Uso |
| :--- | :--- | :--- | :--- |
| `--bg` | `#121211` | `#e4e2db` | Escritorio, detrás de la hoja |
| `--surface` | `#1b1b1a` | `#f9f8f5` | Cabecera, panel y ventanas |
| `--paper` | `#262624` | `#ffffff` | Hoja de firma |
| `--fg` / `--fg-muted` | `#f2f1ed` / `#aeaca4` | `#1b1b19` / `#5b5952` | Texto principal / secundario |
| `--accent` / `--accent-hover` | `#3f5fdd` / `#4b69e2` | `#2743b8` / `#1f3696` | Relleno de acciones y selección, con `--on-accent` |
| `--accent-text` | `#a3b6ff` | `#2743b8` | Acento como texto, icono, foco o deslizador |
| `--good` / `--warn` / `--bad` | `#7fd1a3` / `#f0b86a` / `#ff9c94` | `#126643` / `#814200` / `#a8261d` | Solo estados |
| `--bad-fill` | `#b3352c` | `#a8261d` | Relleno destructivo |

`--surface-2`, `--surface-3`, `--border`, `--border-strong` y `--accent-soft` se derivan con `color-mix`.

Contraste calculado: el texto da al menos 5,3:1 sobre `--bg`, `--surface` y `--paper` en ambos temas, y el blanco sobre rellenos al menos 4,7:1.

Los colores de trazo y los favoritos son datos de la persona usuaria, no tokens. El trazo inicial es blanco en oscuro y negro en claro, hasta que se elige un color.

## 3. Typography Hierarchy

Dos familias: **Geist** para la interfaz y **Geist Mono** para formatos, extensiones y medidas en píxeles.

| Nivel | Token | Tamaño | Uso |
| :--- | :--- | :--- | :--- |
| H1 | `--text-h1` | 28–36 px | Uno visible por página; en el lienzo está oculto a la vista |
| H2 | `--text-h2` | 18 px | Panel, ventana, paso del conversor |
| H3 | `--text-h3` | 15 px | Grupo dentro de un panel |
| Cuerpo | `--text-body` | 15 px | Texto general |
| Pequeño | `--text-small` | 13 px | Etiquetas y controles |
| Mínimo | `--text-eyebrow` | 12 px | Insignias y extensiones |

Los textos van en mayúscula inicial de frase. Las cifras que cambian usan `tabular-nums`.

## 4. Spacing & Spatial Rhythm

Múltiplos de 4 px, de `--space-1` (4 px) a `--space-12` (48 px). El conversor usa dos columnas en escritorio, título del paso y contenido, separadas por líneas finas.

## 5. Elevation, Depth & Surfaces

Primero borde de 1 px, luego cambio de superficie y por último sombra. Solo la hoja (`--shadow-paper`) y lo flotante (`--shadow-popover`) tienen sombra. Sin degradados decorativos ni efecto cristal.

## 6. Shapes & Border Radius

`--radius-sm` 4 px, `--radius-md` 6 px, `--radius-lg` 8 px, `--radius-xl` 12 px para ventanas y `--radius-full` para muestras de color e interruptores. La hoja tiene el radio que elija la persona usuaria.

## 7. Component Patterns

- **Campos** (`src/layout/shared/fields.ts`): `rangeField`, `stepperControl`, `stepperField`, `toggleField` y `swatchField`. Un control nuevo del panel se construye con ellos.
- **Botones**: uno primario por vista; el resto, secundarios o de icono con `aria-label`.
- **Grupos segmentados**: opciones excluyentes. La activa lleva relleno de acento.
- **Ventanas** (`src/scripts/dialog.ts`): se abren con `openDialog` y se cierran con `closeDialog`, que gestionan Esc, el foco atrapado y su devolución.
- **Ventanas con vista previa** (`src/layout/modal/preview-modal.ts`): exportar e importar comparten `previewModal`, con la vista previa a un lado y los ajustes al otro.
- **Recuadro de selección**: línea continua de 1 px y ocho tiradores de 10 px, del mismo tamaño en pantalla con cualquier zoom. Las esquinas mantienen la proporción (con `Mayús`, libre) y los lados estiran. El dibujo acompaña al puntero durante todo el gesto.
- **Avisos**: `showToast(mensaje, tono)` con `success`, `info`, `warning` o `error`; nunca un color.

## 8. Do's and Don'ts

- ✅ Usar tokens semánticos, un solo acento y estados completos (hover, foco, activo, deshabilitado).
- ✅ Mantener `.canvas-color-layer` transparente en CSS: la exportación SVG lee su color calculado.
- ❌ Hexadecimales sueltos, `transition: all`, mayúsculas sostenidas o controles visibles solo al pasar el ratón.
- ❌ Medir la hoja con `getBoundingClientRect` para exportar: incluye el zoom.

## 9. Responsive Adaptation

- **Más de 768 px**: el panel de ajustes empuja el área de trabajo y la hoja sigue centrada.
- **Hasta 768 px**: el panel se superpone y las herramientas pueden ocupar dos filas.
- Si la hoja no cabe a lo ancho, arranca con el zoom reducido. No afecta al tamaño exportado.
- Con `pointer: coarse`, los controles principales suben a 44 px y las muestras de color amplían su zona táctil.

## 10. Motion & Tactile Feedback

`--duration-micro` 140 ms, `--duration-popover` 180 ms, `--duration-surface` 240 ms, con `--ease-out`. Se animan `transform` y `opacity`. La pantalla de carga dura 800 ms y se omite con `prefers-reduced-motion`.

## 11. Known Gaps & Roadmap

- Los trazos ya dibujados conservan su color al cambiar de tema: uno blanco no se ve sobre la hoja clara.
- El conversor apenas tiene traducción al inglés y aún usa algunos `alert()`.
- Los botones para reordenar favoritos en el selector de color son pequeños para uso táctil.
