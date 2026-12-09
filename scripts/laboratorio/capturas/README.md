# Las capturas de la web y de los README

Las veinte capturas de `web/assets/screens/es` y `/en` salen de aquí (más `board.png` y `swarm.png`,
recortadas de `canvas.png` con las cajas que imprime `fotos.mjs` por dos: `crop=934:492:816:578` y
`crop=542:614:3090:504` con las de hoy). Son **la app de verdad**
(el binario de desarrollo) abierta en una casa de pruebas, con un taller inventado (Sam y sus seis
proyectos) y fotografiada **por dentro**, por el puerto de depuración del WebView: ni ratón ni
teclado en el escritorio de nadie, y nada de lo que hay encima de la ventana se cuela.

Qué es verdad y qué es de demostración en una captura, para decirlo igual en el README:

- **La app, entera.** No hay maqueta ni retoque.
- **Los agentes de las terminales** son sesiones reales de Claude Code y de Codex, grabadas en los
  proyectos de demostración y reproducidas en el panel. La casa de pruebas no tiene sesión iniciada
  en ningún CLI, así que no pueden pensar en directo.
- **Las consolas de la foto de Archivos** (`node --test`, `git diff`) son en directo.
- **Las cuentas, su plan y su cuota** son datos de ejemplo, contestados en la página (ver abajo; las
  fechas de renovación se calculan respecto al día de la foto, que una fecha fija sale ya pasada).
  Y lo que hablaría de la máquina de quien hace la foto (el Pulso, los modelos locales, la versión).
- **Tu uso** (el del inicio y el del Perfil) también es de ejemplo: doscientos días de Sam que
  inventa `historiaDeSam` en `escena.mjs`, con semilla, para que inglés y español pinten lo mismo.
  Con sus pocas sesiones grabadas el año saldría con una casilla.
- **Las notas de la Memoria** son la bóveda de Sam (`P:\notes`), que escribe `casa.mjs`.
- **Las sesiones de relleno** de la barra, la agenda, las decisiones y las notas: datos del taller
  inventado, en `textos.mjs` y `preparar-sesiones.mjs`.

## Cómo se repiten

Con `cargo build` hecho (`C:\ct\debug\adeorq.exe`) y `pnpm dev` en marcha (el binario de desarrollo
carga de `localhost:1420`):

> **Si otra sesión tiene el 1420 o cambios a medias en `src/`** (lo normal aquí), todo sale de un
> worktree con su propio binario y su propio puerto, para que en las fotos no entre nada a medias:
>
> ```bash
> git worktree add --detach <scratchpad>/wt origin/main   # y CI=true pnpm install --frozen-lockfile dentro
> TAURI_CONFIG='{"build":{"devUrl":"http://127.0.0.1:1495"}}' CARGO_TARGET_DIR='C:\ct\demo-web' \
>   cargo build --manifest-path <wt>/src-tauri/Cargo.toml        # 3 min, aparte de C:\ct\debug
> node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 1495 --strictPort   # desde <wt>
> export ADEORQ_EXE='C:\ct\demo-web\debug\adeorq.exe' ADEORQ_URL=127.0.0.1:1495
> ```
>
> `ADEORQ_EXE` lo leen `abrir.ps1`, `cerrar.ps1` y la grabadora (`motor.mjs`); `ADEORQ_URL`, la
> conexión a la ventana (`cdp.mjs`). **Ojo con `P:`**: apunta DENTRO del worktree, así que un
> `git -C P:/projects/<nombre>` con el nombre vacío sube hasta el worktree y un `reset --hard` se
> lleva tus cambios sin commitear (pasó el 2026-10-18). Comprueba que `P:/projects/<nombre>/.git`
> existe antes de reponer un proyecto.

```powershell
subst P: <esta carpeta>\p            # la casa de pruebas vive en P:
mkdir P:\home\AppData\Local, P:\wv2, P:\bin, P:\data\Adeorq
copy repetir.mjs P:\bin\
"P:\projects" | Set-Content P:\data\Adeorq\raiz.txt -Encoding ascii
node sembrar-proyectos.mjs P:\projects
ffmpeg -f lavfi -i color=c=black:s=1920x1080 -filter_script:v fondo.filtro -frames:v 1 -q:v 2 P:\data\Adeorq\fondo.jpg
```

1. **Grabar** (gasta unos pocos turnos cortos de tu cuenta): `node grabar.mjs guiones/en-storefront.json`,
   y así los ocho. Deja `p/rec/<nombre>.bin`. Antes de regrabar un proyecto, devuélvelo a su punto
   de partida (`git checkout`), o el agente no tiene nada que arreglar. **Ojo: inglés y español
   graban en las MISMAS carpetas**: entre la tanda `en-*` y la `es-*`, repón `storefront-api`,
   `landing-web` e `invoice-cli` como se dice abajo, o las de español contestan «ya estaba
   corregido» (pasó el 2026-11-16 y hubo que repetir tres). Una sesión de Claude solo se
   regraba borrando antes su transcript (`~/.claude/projects/P--projects-<proyecto>/<sesion>.jsonl`):
   con el mismo `--session-id` Claude se niega a arrancar y la grabación sale vacía.
   **Después, `node avisos.mjs`**: con la cuenta justa, Claude Code pinta «You've used 98% of your
   session limit» encima del prompt y sale en la web; la que lo lleve se regraba. Codex dice al
   arrancar «You have 1 usage limit reset available», que sube con el scroll antes del corte: ese
   solo importa si se ve en la foto.
   **Codex 0.165 pregunta «Trust this folder?»** con cada carpeta nueva (el guion lo acepta) y guarda
   la decisión en el `config.toml` de su cuenta: quedan entradas `[projects.'…\p\projects\invoice-cli']`
   que hay que quitar al acabar. Y si la cuenta de Codex de fábrica está en su límite («You've hit your
   usage limit») la grabación sale vacía: `GRABAR_CODEX_HOME=<carpeta de otra cuenta>` graba con esa. El
   rollout queda en el `sessions/` de ESA cuenta: se copia a `respaldo/<idioma>/codex/sessions/AAAA/MM/DD/`
   (de ahí lo coge `preparar-sesiones.mjs`) y se borra del original. Para repetir una grabación en un
   proyecto que ya se editó, primero se repone: se para la app de pruebas (`cerrar.ps1`, o sus terminales
   retienen la carpeta: «Device or resource busy»), se borra la carpeta de `P:\projects` y se vuelve a
   lanzar `sembrar-proyectos.mjs`.
2. **Cortar** las dos que salen a mitad de trabajo: `node cortar.mjs en-landing` enseña la línea del
   tiempo; `node cortar.mjs en-landing 34950 en-landing-mid` corta. El mismo instante va en
   `preparar-sesiones.mjs`, que corta el transcript por ahí para que el estado cuadre. En las de
   Codex, corta antes de que ejecute Python: el de la máquina que graba vive en su carpeta de
   usuario, y la ruta saldría en la terminal (`hacer-demo.mjs` se pararía al verla). Se mira también
   dónde sale el primer «Exited (status 1) pytest» (un fallo que no es de Adeorq y no queda bien en
   una foto) y se corta antes. `cortar.mjs <nombre> <ms> <salida> <desde>-<hasta>` quita además un
   tramo de la grabación: el aviso de confianza de Codex enseña la ruta real de la carpeta. Antes de
   fiarse de un corte, `grep -a -c -i "Users\|AppData" p/rec/*-mid.bin` tiene que dar cero.
   Claude Code y Codex enseñan en su línea de estado «running PreToolUse hook» o «Running hook»
   mientras corre un gancho; el corte se busca en un instante en que no lo digan.
   **Las grabaciones solo salen limpias reproducidas al tamaño EXACTO en que se hicieron**: Codex pinta
   con posiciones absolutas, y Claude Code con otras filas también deja texto suelto de pantallas
   anteriores. Las grabaciones de hoy son de **87 × 21**, el tamaño de la Cabina con Contraste en la
   0.9.259 (antes era 90 × 22). `p/rec/repetir.log` dice a qué tamaño se pintó cada panel, y las tres
   terminales del Lienzo miden 87 × 21 con `w: 794, h: 500` en `textos.mjs` (con 785 daban 86 columnas
   desde el 2026-12-09). Si cambia la hoja (otro tema de fábrica, otro borde, otra letra) o se toca el
   lienzo, se mira ahí ANTES de grabar, con `node fotos.mjs en cockpit canvas`, y los ocho guiones van
   a esa medida (`cols` y `rows`). `fotos.mjs` no hace la foto `cockpit` ni la `canvas` si alguna
   grabación se pinta a otra medida: lo dice y acaba con código 1.
   **Ojo, el 2026-12-09 la Cabina de la casa ya no mide eso: da 87 × 22** (cada terminal ganó unos
   17 px de alto desde la 0.9.259), así que `node fotos.mjs <idioma> cockpit` se para hasta que se
   arregle una de dos cosas: volver a grabar los ocho guiones a 87 × 22 (gasta turnos de las cuentas
   y obliga a rehacer la demo a esa medida), o poner en la escena de la Cabina dos terminales
   apartadas, como las de la demo, para que la tira de verdad le quite esos 17 px.
   **El volcado de la demo ya lo compensa**: la demo pone al pie de la Cabina la tira de las apartadas,
   que le quita 34 px al mosaico (17 a cada una de las dos terminales de una columna), y `volcar.mjs`
   deja ese mismo hueco antes de volcar: en este tablero las baja de 22 filas a 21. Las siete
   terminales de la demo (cuatro de la Cabina y tres del Lienzo) tienen que medir
   `width: 765px; height: 452px`, y `web/scripts/hacer-demo.mjs` se para sin escribir nada si falta
   alguna o alguna mide otra cosa (`MEDIDA_GRABACIONES` y `TERMINALES_DEMO`, que cambian si se vuelve
   a grabar a otro tamaño o cambia la escena).
3. **Sesiones**: `node preparar-sesiones.mjs en` (y `es`; con el Vite del worktree encendido el
   renombrado final puede dar `EPERM`: se copia `sesiones/<idioma>.nuevo` a `sesiones/<idioma>`). Pone en `PANELES` de `textos.mjs` los
   títulos que imprime. Guarda además el transcript entero de cada grabada en `respaldo/<idioma>/`,
   y de ahí los saca cuando el hogar ya está limpio (paso 6): se puede relanzar otro día. Si le
   falta una fuente no toca lo que había preparado, lo dice y sale con error.
4. **Abrir** la app apartada de las pantallas: `powershell -File abrir.ps1`.
5. **Fotos**: `node fotos.mjs en` y `node fotos.mjs es` (o solo unas: `node fotos.mjs en canvas files`).
   Salen en `salida/<idioma>/` a 3840x2160.
6. **Cerrar** (`cerrar.ps1`), `subst P: /D` desde PowerShell, y borrar de `~/.claude/projects` las
   carpetas `P--projects-*` y de `~/.codex/sessions` los rollouts de `P:\projects\…` que dejó grabar.

A la web van con `ffmpeg -i salida/en/x.png -compression_level 9 -pred mixed web/assets/screens/en/x.png`.
Después, desde `web/`, `node scripts/hacer-tamanos.mjs`: saca las copias de 960 y 1440 px de las cinco
de «Qué hace» (`cockpit`, `canvas`, `files`, `decisions`, `accounts`), que son las que pinta la
portada; sin eso `scripts/capturas-check.mjs` se pone rojo en `pnpm comprobar`.
El vídeo de `promo/` las coge de ahí con `pnpm capturas`.

**Las tres del móvil** (`phone-home.png` y `phone-concierge.png`, la sección «En tu móvil» de la
portada, y `phone-menu.png`, el cajón de la izquierda abierto, que solo sale en los README) no
necesitan la casa de pruebas: son la página del móvil servida por un doble con el taller de Sam. Un
comando las rehace en los dos idiomas, directas a `web/assets/screens` (con nombres detrás, solo
esas: `fotos-movil.mjs phone-menu`):

```powershell
node scripts/laboratorio/capturas/movil/fotos-movil.mjs
```

Lanza y para él mismo `movil/doble-sam.mjs` (4392 y 4393). Hay que repetirlas cada vez que
`src-tauri/src/movil.html` cambia de cara.

**Las cuatro de los estilos** (`style-terminal.png`, `style-console.png`, `style-flat.png` y
`style-glass.png`, arriba en los README, en la portada y en la imagen del enlace) tampoco necesitan
la casa abierta: son la demostración de la portada (abajo), que ya es el DOM de esta app con las
sesiones grabadas, con la hoja de los estilos (`src/estilos/42-aspectos.css`) y `data-aspecto`
puestos como los pone la app. Se rehacen las ocho con un comando, y hay que repetirlas cuando
cambia esa hoja o se vuelve a volcar la demostración:

```bash
PLAYWRIGHT_CORE=C:/proyectos/Orquio/web/node_modules/playwright-core node web/scripts/fotos-estilos.mjs
```

## La demostración de la portada sale de aquí también

La ventana que se puede tocar en la portada de adeorq.com (`web/demo/`) no es una maqueta: es el
DOM de esta misma app de pruebas, volcado vista por vista. Con la app abierta como para las fotos
(pasos de arriba hasta el 4):

```powershell
node volcar.mjs es        # deja volcado/es/*.html, volcado/hojas.css
node volcar.mjs en
node ..\..\..\web\scripts\hacer-demo.mjs   # o `pnpm demo` desde web/
```

`volcar.mjs` saca la ventana entera en la Cabina y en el Lienzo, la raíz de cada una de las otras
vistas con cada una de sus pestañas, los paneles que se abren encima o al lado (objetivos, Pulso,
paleta, los de la derecha en el orden de su franja, la barra en logos y en tira, el menú de
Posponer de Decisiones y la lista del Chat con cada una de sus dos pestañas) y las hojas de estilo
que la página tiene cargadas. `hacer-demo.mjs` lo empaqueta y **se para si encuentra una ruta o una
dirección de la máquina que hizo el volcado**; el único correo que deja pasar es el de contacto
público de Adeorq (`CORREO` de `src/lib/informar.ts`), que lleva el aviso de que Adeo es una IA.
Una parte suelta se repite con `node volcar.mjs es chat barra`.

- **Adeo sale dos veces**: desde la Cabina se abre en la barra de la derecha (`x-lateral-0`, la
  primera cara de la franja), y desde las demás vistas flota (`x-capataz`, que por eso se vuelca
  desde el Panel). `vivo.js` hace lo mismo con el orbe y con Ctrl+Mayús+A.
- **El Pulso solo sale en ámbar o en rojo**, y con los datos de Sam no sale: `volcar.mjs` dice
  «no encuentro button.pulso» y no hay `x-pulso`. No es un fallo.

- **El volcado sale del árbol de trabajo**, no del último commit: el binario de pruebas carga la
  página de `pnpm dev`. Si otra sesión tiene cambios a medias en `src/`, salen en la demostración.
  Se hace con el árbol limpio, o desde un worktree.
- Lo que cuenta de la MÁQUINA de quien vuelca se contesta en `GUARDA` con los datos de Sam: el
  Pulso (memoria, núcleos, procesos), los modelos locales, la versión del binario, la tarjeta de
  «hay una versión nueva», tu uso y la lista de bóvedas de Obsidian (sale del `%APPDATA%` de
  verdad, que la casa no aísla: el resumen de la Memoria del Perfil enseñaba la bóveda de quien
  hacía el volcado).
- Cuentas, Agenda, Memoria y Comandos viven dentro del Perfil desde la 0.9.220: `vista()` llega a
  ellas tocando su resumen, y `volcar.mjs` deja aparte la vuelta de encima (`x-volver-<vista>`) y la
  lista de tu uso con cada pestaña (`x-porfolio-N`).
- Las terminales se vuelcan con el pintado de reserva (`sinWebgl`), que es texto: con WebGL son un
  lienzo y no hay nada que volcar. Lo mismo el mapa de la Memoria, que por eso se vuelca con un
  documento abierto.
- La barra se vuelca con todos los proyectos desplegados (la lista de sesiones de uno plegado no
  existe en la página) y `hacer-demo.mjs` vuelve a plegar todos menos el primero.
- Después, `web/scripts/censo-demo.js` pulsa todos los botones en los dos idiomas.

## Lo que costó averiguar

**La casa de pruebas**

- La casa falsa necesita `AppData\Local` creada, o el puerto de depuración no se abre.
- **No aísla**: el Administrador de credenciales, lo que suena en el equipo, el estado de la barra
  (`adeorq-state.json`, que vive en la carpeta de la app por su identificador) ni el protocolo de
  archivos (solo sirve la carpeta de datos DE VERDAD, así que el fondo no carga). Todo eso se tapa
  en la página, en `GUARDA` de `escena.mjs`: las llamadas a Rust viajan por `fetch` a
  `ipc.localhost/<comando>` y ahí se contestan `media_now`, `secret_*`, `load_ui_state`, y las
  cuentas de demostración. El fondo se le da a la imagen como `data:`.
- **Tampoco aísla Discord**: con el Discord de quien hace las fotos abierto, la app de pruebas
  publicaba su actividad en ese perfil mientras estaba en marcha (visto el 2026-10-12). Desde el
  2026-10-13 `GUARDA` contesta `discord_set` y `discord_clear` en la página y la orden no llega a
  Rust: Ajustes > Discord sigue diciendo «Publicado en tu Discord», que es lo que diría con uno
  de verdad, y en el perfil de nadie sale nada.
- **Los transcripts de las grabadas viven en el hogar real hasta que se limpian** (paso 6).
  El 2026-10-12 se relanzó `preparar-sesiones` después de limpiar y borró lo preparado antes de
  ver que no tenía de dónde rehacerlo: las cuatro sesiones en español se perdieron y hubo que
  suplirlas a mano con lo que el volcado anterior enseñaba de ellas. Ahora guarda copia en
  `respaldo/` y arma lo nuevo aparte antes de cambiar nada.
- La brújula de la Agenda: `fetch` a Supabase tiene que FALLAR por red, nunca contestar un error.
  Con un error HTTP la app borra la credencial guardada.

**La foto**

- Se saca a doble escala (`Emulation.setDeviceMetricsOverride`). El lienzo WebGL de xterm no se
  entera de esa escala (mide píxeles de verdad) y pinta un cuarto de la terminal, así que las
  terminales van con su pintado de reserva, que es texto y sale nítido. Desde el 2026-11-16 la casa
  no ofrece WebGL2 (`GUARDA` de `escena.mjs`) y nacen ya con él: si nacían con WebGL y luego se les
  soltaba el contexto (`sinWebgl`, que queda de red), se quedaban con las columnas que midió WebGL,
  que a doble escala redondea la celda a píxeles del dispositivo (Cascadia a 15 px: 8,5 en vez de
  8,79). En la Cabina eran 90 columnas en un hueco de 87 y la última salía cortada («whole numbe»).
- La escala muere al cerrar la conexión, y con ella cambia el tamaño de los paneles. Todo lo de una
  tanda va en UNA conexión.
- Lo que se siembra en `localStorage` se pone con un guion de arranque de página
  (`recargarCon`), no antes de recargar: la app guarda su tablero cada vez que cambia y lo pisa.
  Lo mismo con `lienzo.json`: se escribe después de esperar a que la app termine de guardar.
- Un clic en un proyecto de la barra **abre una sesión nueva**, no lo despliega.
- En el Lienzo, por debajo de 0,55 de zoom las terminales salen como tarjeta con su nombre. El
  tablero de tareas ya vuelve a donde se guardó y con su medida (hasta el 2026-10-13 caía centrado
  en el origen: al reabrir se creaba sin pasarle su sitio).

**Reproducir una sesión**

- El panel sabe de qué CLI es por la última palabra de su línea (`… repetir.mjs x.bin claude`).
  Sin el id de la sesión: con él la app cambia la línea por la de retomarla de verdad.
- La grabación es lo que escribió el ConPTY, así que solo se ve bien a las mismas filas y con al
  menos las mismas columnas. Hay que medir el panel antes de grabar (`repetir.log` lo apunta).
- Al reproducir se quitan las preguntas a la terminal (`ESC[6n`): la respuesta saldría escrita.

**Grabar**

- La grabadora es el motor de terminales de la app (`adeorq.exe --terminales`) suelto, con su canal.
  Hay que contestarle al `ESC[6n` del principio o no pinta nada.
- Claude Code se lanza con `--setting-sources project,local --strict-mcp-config`: sin los ajustes,
  los hooks ni los MCP de quien graba, y sigue con su sesión iniciada.
- El aviso de confianza de una carpeta nueva trae marcado «No, exit»: flecha abajo y luego Intro.
- El modo de permisos de fábrica puede ser el automático: para que pregunte, `--permission-mode default`.
- En Windows el agente usa la herramienta PowerShell además de Bash: las dos en `--allowedTools`.
- **Codex ofrece actualizarse al arrancar, con «Update now» marcado.** Un Intro del guion lo
  aceptó una vez y cambió la versión instalada. Va con `-c check_for_update_on_startup=false`, y
  `grabar.mjs` no teclea nada si ve ese aviso.
- Los guiones (JSON) se escriben con el editor, no desde la terminal: una barra invertida comida en
  `cwd` arrancó una sesión en la carpeta personal en vez de en el proyecto.
