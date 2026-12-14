# MATH UNIVERSE — Notebook (Tauri)

Version **0.5.4**. Desktop and Android app whose **only module is the math notebook**. All previous modules, servers and containers were removed. The whole UI is in English.

The app icon is the same mark shown next to "Math Universe — Math notebook": the `ƒ` on an indigo-to-cyan gradient.

## Qué incluye

- **Cuadernos** con crear / renombrar / eliminar. La barra lateral de escritorio es plegable (botón `«`/`»`); en móvil sigue siendo un cajón con el botón ☰.
- **Páginas-pizarra** con crear / renombrar / eliminar.
- **Lienzo** con herramientas **Select** (clic para seleccionar (y volver a clicar/arrastrar cuantas veces quieras), arrastrar sobre el vacío para seleccionar varias con un marco, mover/redimensionar la selección (el texto se mueve y se borra solo con Select, sin tirador ni botón de borrar en su caja), agrupar y desagrupar con los botones del recuadro o `Ctrl+G` / `Ctrl+Shift+G`, doble clic en texto para editar y `Supr` para borrar), **Draw** (pluma) y **Text**, además del borrador. Los grupos se guardan en la página y se mueven/seleccionan como una unidad. No hay herramienta Pan: la vista se desplaza con el **botón central del ratón** o arrastrando con **dos dedos**, y el pellizco con dos dedos amplia/reduce. Cursor circular y control de grosor/color.
- **Caja tipo Paint y transparente**: sobre el lienzo solo se ve el contenido renderizado, sin borde ni fondo. Al hacer clic aparece el editor sin marco; al hacer clic fuera solo queda el texto.
- **Edición LaTeX tipo GeoGebra**: dentro de esa caja se usa un `<math-field>` de MathLive: escribes y ves la fórmula visualmente, sin pasar por un intérprete de texto.
- The Tauri window is created with `transparent: true`. There is no custom symbol panel: on mobile the **native MathLive virtual keyboard** is used (`math-virtual-keyboard-policy="auto"`), opened on focus and kept open while the field stays mounted; it closes when you tap outside the text.
- Each box has a **LaTeX / Text** switch and its own font family and size. Plain text mode uses a normal editable text box, so backspace behaves as expected.
- **Real local persistence:** SQLite at `%APPDATA%/Math Universe/math-universe.sqlite` (Windows), `~/Library/Application Support/Math Universe/` (macOS), `~/.math-universe/` (Linux) and `/data/data/com.mathuniverse.notebook/files/math-universe.sqlite` (Android). No server, no Docker, no login.
- **Modo gráfica:** el lienzo muestra un plano de coordenadas con ejes, rejilla, puntos alineados con la rejilla (4 puntos intermedios entre líneas) y etiquetas. Un botón pequeño arriba a la derecha del lienzo abre un popup con la lista de ecuaciones; escribes (`y = x^2`, `x^2 + y^2 = 9`, `y = sin(x)`, `x = 3`, ...) y se dibujan al pulsar **Plot** o **Enter**. Se admiten funciones explícitas e implícitas, varias curvas con color propio, ocultar/borrar cada una, zoom (botones del popup, rueda del ratón o pellizco con dos dedos en el lienzo, que también permite desplazar; el zoom escala el texto y los trazos del cuaderno) y desplazamiento con la herramienta **Pan**. En móvil el popup se abre como hoja inferior. Las ecuaciones se guardan con la página.
- Autoguardado con retardo de 600 ms.

## Arquitectura

```
src/                  Frontend React + TypeScript + Vite + KaTeX
src/components/       Whiteboard, MathEditor, MathKeyboard
src-tauri/src/        Comandos Rust + capa SQLite (rusqlite)
src-tauri/tauri.conf.json  Configuración Tauri v2
```

Comandos Tauri expuestos: `list_notebooks`, `create_notebook`, `rename_notebook`, `delete_notebook`, `list_pages`, `create_page`, `rename_page`, `save_page_elements`, `delete_page`.

Cuando se abre con `npm run dev` en un navegador (sin Tauri), se usa un adaptador `localStorage` con la misma interfaz para desarrollo.

## Desarrollo y compilación

```powershell
npm install
npm run dev          # frontend en http://localhost:1420
npm run tauri:dev    # ventana de escritorio con recarga
npm run tauri:build  # instalador / ejecutable en src-tauri/target/release
npm run build        # solo compilación web
```

## PC y móvil

- La interfaz es responsive: en pantallas estrechas el panel lateral pasa arriba y el lienzo sigue siendo táctil (`touch-action: none`).
- El teclado LaTeX se abre desde cada cuadro y está dimensionado para pantallas táctiles.
- Tauri v2 admite Android e iOS. Para generar esos objetivos hace falta el SDK correspondiente:

```powershell
npx tauri android init
npx tauri android dev
npx tauri android build      # release (unsigned) + AAB
npx tauri android build --debug  # signed debug APK

# Signed release APK generated in this workspace:
src-tauri/gen/android/app/build/outputs/apk/universal/math-universe-0.5.4.apk
# Signing keystore: android-release.jks (password: mathuniverse) — keep it private and change it for real releases.
```

Los proyectos móviles se generan bajo `src-tauri/gen/`. Sin Android SDK/iOS toolchain no se pueden compilar aquí, pero el código Rust y la interfaz ya están preparados.

## Estado

No hay calculadora, motor SymPy, PAU, IA ni teoremas: fue eliminado a petición. Las gráficas sí están incluidas dentro del cuaderno (barra de ecuaciones sobre el lienzo), no como módulo independiente. Si en el futuro se quiere recuperar cálculo simbólico, se añadirá como una nueva funcionalidad del cuaderno.

## Verificación realizada

- `npm run build`: correcto.
- `cargo check` y `npx tauri build --no-bundle`: correctos; ejecutable generado en `src-tauri/target/release/math-universe.exe`.
- Arrancé el ejecutable: se abrió y creó el archivo SQLite en `%APPDATA%`.
- En navegador de desarrollo: crear cuaderno → crear página → colocar cuadro de texto → abrir teclado (20 teclas) → escribir `$$x^2-1=0$$` → LaTeX renderizado y guardado en `page.elements`.
