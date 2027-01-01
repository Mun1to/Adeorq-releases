# La sesión suprema

> Una terminal que dirige a las demás. Munir la pidió el 2026-08-10 con un boceto
> del lienzo: «que una sesión suprema controle otras sesiones, un árbol de
> sesiones retroalimentándose, de momento primero en el canvas, y que tenga
> acceso a otros proveedores no solo Claude».

## Qué es y qué no es

**Es un agente de verdad**, no un despachador. Decidido por Munir el 2026-08-10
frente a las otras dos opciones (reparto determinista, o híbrido con vigía): una
terminal normal, con su CLI y su cuota, a la que le hablas tú. Ella decide a
quién abrir, les manda encargos, lee lo que devuelven y te contesta una sola vez.

**No es un harness propio.** Hablar con las APIs directamente rompería el
argumento de producto de Adeorq («funciona con TU cuenta»): pasaríamos de gastar
suscripciones a pagar tokens por API, que es otro bolsillo y otro negocio.

**No es un MCP nuevo.** El de Adeorq ya existe (`mcp.rs`, puerto 3012) y ya
expone las tres primitivas duras: `get_active_panes`, `read_pane_transcript` y
`send_command`. Una sesión con ese MCP puesto ya puede leer y escribir en las
demás; lo que le falta es **crear** sesiones y **conectarlas**. (Desde la
0.9.164 hay tres más, salidas de usarlo de verdad: `send_keys` para Escape y
Ctrl+C, `read_pane_screen` para leer lo que se VE en la pantalla alternativa, y
`send_command` pulsa el Intro aparte y avisa si el texto se quedó en la caja;
ver «Escribirle a una sesión desde fuera» en `AGENTS.md`.)

Y el MCP es lo que hace esto multi-proveedor sin esfuerzo: es el único idioma que
hablan todos los CLIs a la vez, así que la suprema puede ser Codex dirigiendo a
Claude y a Gemini sin que ninguno sepa nada del otro.

## Lo que ya estaba construido (2026-08-10)

Media pieza estaba hecha y no figuraba en `METAS.md`:

- **El árbol del lienzo son los relevos.** Dibujas una flecha entre dos
  terminales y, al terminar el turno el agente de origen, `onTurnEnd`
  (`CanvasView.tsx`) convierte cada flecha saliente en un relevo: el resultado
  del anterior entra en el prompt del siguiente (`runRelay`).
- **Con sus frenos ya puestos**: no entrega si el agente te estaba hablando a ti
  (`TE_HABLA_A_TI`), avisa si la flecha cierra un círculo (`alcanza`), y una
  flecha automática que se dispara 3 veces en 10 minutos se pasa a manual sola
  (`TOPE_AUTO`), porque cada vuelta es un turno de agente que se paga.
- **`createCanvasPane` ya acepta un comando propio y una cuenta**, así que el
  lienzo puede abrir cualquier CLI aunque su `SpawnKind` solo nombre tres.
- **El buzón** (`crew.rs`, `inbox.rs`) es el transporte de vuelta que ya usa la
  casa para que los agentes se hablen.
- **`encargos.rs`** guarda para qué se abrió cada sesión, que es lo que la
  suprema necesita para saber a quién mandó qué.

## Lo que falta

| pieza | dónde |
|---|---|
| Que la suprema **abra** sesiones | `open_pane` en el MCP |
| Que la suprema **conecte** dos sesiones | `link_panes` en el MCP |
| Que un agente sepa **quién es** | `ADEORQ_PANE_ID` en el entorno del PTY |
| Que el resultado **suba** al padre | la flecha de vuelta, sobre el buzón |

## El puente que no existía

El MCP vive en Rust y las terminales del lienzo las monta React. `send_command`
no lo necesitaba (escribe directo al PTY, que es estado de Rust), pero **crear**
un panel obliga a pedírselo al front.

Patrón: petición y respuesta sobre los eventos que ya usa el PTY.

```
  MCP (hilo del cliente)                    Front (App.tsx)
        │                                         │
        ├── emit("mcp:pedido", {id, ...}) ───────►│
        │                                         ├── abre el panel
        │◄──── comando mcp_reply(id, paneId) ─────┤
        │  (recv_timeout, 20 s)                   │
        ▼                                         │
   devuelve {paneId} al agente
```

Cada cliente MCP se atiende en su propio hilo (`thread::spawn` en `mcp.rs`), así
que bloquear ese hilo esperando la respuesta es correcto: no para nada más.

**Un evento no se guarda: antes de emitir, se espera a que la ventana escuche.** El
MCP contesta a los dos segundos de arrancar Adeorq y la ventana escucha a los seis
(un Mac de GitHub, casa nueva). Un `open_pane` pedido en ese hueco se emitía a nadie y
esperaba el tope entero para acabar en «la ventana de Adeorq no contestó a tiempo»:
así cayó la prueba del Mac de la 0.9.256. Desde entonces `usePuenteMcp`, al empezar a
escuchar, llama a `mcp_oyente_listo`, y `pedir_a_la_ventana_con` espera a esa señal
dentro del mismo tope. Laboratorio: `scripts/laboratorio/carrera-arranque-de-verdad.mjs
directo` (rojo a los 25 s sin el arreglo, verde en 1,6 s con él).

## Los dos frenos, que no son opcionales

Munir eligió el agente que decide, así que el control no puede ser «pregúntame
cada vez» (sería inusable). Es presupuesto duro, en Rust, donde el agente no
puede tocarlo:

1. **Cuántas vivas a la vez por MCP, según la memoria libre** (desde el 2026-11-25; antes
   eran seis fijas, el mismo tope que la cuadrilla). Munir: que los agentes, «en base a la
   memoria que tienes», puedan abrir terminales «sin saturar tu ordenador», y en los dos topes
   (decisión d1a213cb2ce0, «Los dos»). Lo elige en Ajustes › Terminales y lo guarda Rust
   (`src-tauri/src/cabida.rs`, `tope-agentes.json` en la carpeta de datos), con dos cosas:
   - **Por la memoria** (de fábrica): cabe otra si, con lo que el equipo dice que le queda,
     queda sitio para una terminal más sin bajar de la reserva (un 15 % de la RAM, nunca menos
     de 2 GB). Una terminal cuenta lo que pesan de media las que ya tienen un agente, nunca
     menos de 500 MB. Las que se están abriendo todavía no ocupan, y se descuentan.
   - **Como mucho N** (de 1 a 12, de fábrica 12): el techo, vaya o no por la memoria. Sin la
     memoria es el tope fijo. Doce porque es lo que deja el tope por hora: por encima no se
     llegaría nunca. Un archivo tocado a mano no lo sube de ahí.
   - Si el sistema no dice cuánta RAM tiene, seis, como antes.
2. **Doce aperturas por hora**, para que un bucle no abra y cierre sin parar. Este no cambia.

Al llegar al tope, `open_pane` no falla en silencio: devuelve el motivo, para que
la suprema lo cuente en su respuesta en vez de quedarse esperando.

Y un tercero, de dinero: **el modelo de un Claude que abre un agente lo decide su encargo**
(`lib/encargo.ts`, desde el 23-dic-2026; antes era siempre Opus). Ejecutar algo ya decidido,
Sonnet; pensar, diseñar o revisar, Opus; y si no se sabe, Opus. Si el encargo solo dice «está
en tal archivo», Rust lee ese archivo para decidir (`mcp/encargo_leido.rs`), y de un `BUZON.md`
solo su entrada. La respuesta dice cuál y por qué palabras. Si quien la abre da `model` (haiku,
sonnet u opus), se respeta. Mandan también las notas «router:» y el cerebro por defecto de
Ajustes, y no cuenta el modelo de fábrica de la persona. Banco: `scripts/encargo-check.ts`; uno
mal clasificado que se vea en uso se añade ahí. **Fable se rechaza** (`modelo_para_agente` en
`mcp.rs`, con su prueba). Munir, 2026-10-18: las
sesiones que le abría una suprema salían en Fable porque ese era su modelo de fábrica
(un `/model` en otra sesión lo cambia para todas), y «no abras Fable, gasta mucho; como
mucho Opus». Fable lo abre una persona, no un agente. **Con un plan Pro el reparto es otro** (el
modo ahorro, desde el 24-dic-2026): los recados, a Haiku o a un modelo gratis en una copia pública;
lo demás, a Sonnet; y dos de Claude a la vez como mucho. Está en `docs/contexto/ahorro.md`.

## Las terminales delegadas las limpia quien las abrió (2026-10-15)

Munir, 2026-10-12: *«que se limpien automáticamente, que luego todo se satura»*. Y el 15,
contestando cuándo y cómo: se dan por terminadas *«cuando el agente supremo principal lea la
sesión y considere que la tarea se ha terminado»*, y entonces *«se elimina por completo, para
mantener un espacio limpio, con su respectivo rastro de handoff o feedback»*. Eligió esto frente
a un reloj (cerrarla a la media hora), a una tira de «delegadas» y a un botón.

- **Adeorq apunta quién abrió cada una** (`Puente::delegadas` en `mcp.rs`, con el panel que
  presentó el puente del agente, y por su conversación en `delegadas.json`, que sobrevive a
  reiniciar: ver «Quién la abrió sobrevive a reiniciar» abajo). `get_active_panes` lo dice:
  «Abierta por: ti (cuando su tarea esté hecha, ciérrala con close_pane y su rastro)» a quien la
  abrió, y «Abierta por: el panel N» a los demás.
- **`close_pane` pide su `rastro`** para una que abrió un agente: qué hizo, dónde dejó su parte y
  qué falta, de 40 a 8.000 caracteres. Sin él, o si no se puede guardar, no la cierra. Se guarda
  en `%LOCALAPPDATA%\Adeorq\rastros\<fecha UTC>-<nombre>.md` con su carpeta, la conversación que
  corría (`claude --resume <id>`) y quién la abrió y la cerró (`rastros.rs`). Su conversación va a
  la papelera unos minutos después (ver «a la papelera» abajo), así que el rastro y el traspaso al
  que apunta son lo que queda.
- **Se va entera**: el cierre por MCP no deja el aviso de «cerrada» ni el Ctrl+Z de la X
  (`quitarPane(id, false)` en `App.tsx`). La X de Munir sigue igual.
- **Lleva el color de su proyecto** (2026-10-21, Munir: *«que les cambie de color el header de la
  sesión al proyecto el cual se está trabajando para identificarlas más fácilmente»*): una terminal
  con `abiertaPor` lleva `data-delegada` y `--proy`, el tono del lienzo (`coloresDeProyectos`) del
  proyecto de su carpeta (`proyectoDeCarpeta`), en el borde y en la cabecera, como una cuadrilla; el
  foco sigue mandando en el borde. Lo mira `scripts/laboratorio/delegada-con-color.mjs`.
- **Y su conversación se archiva sola en la barra** (2026-10-21). Munir, con 36 sesiones en el
  proyecto Adeorq: *«hay demasiadas sesiones… ordenar y organizar todo… que esto no vuelva a
  pasar»*. De las 35 de los últimos treinta días, 22 eran delegadas ya cerradas con su rastro: el
  panel se iba, la conversación se quedaba un mes en la barra. Ahora `rastros::cerradas` dice qué
  conversaciones tienen rastro y cuándo, y `archivadasSolas` (`lib/enLaBarra.ts`) las pasa a
  «Archivadas» mientras nadie escriba en ellas después del rastro (diez minutos de margen), no
  estén abiertas en un panel y no las desarchives (desarchivar las pone en `traidas`). No se
  escribe nada en el estado de la barra ni se borra nada: retomarla la devuelve sola. Las doce
  viejas de antes de que existiera el rastro se cerraron ese día con uno escrito a mano («la cerró
  la sesión 572c3eb8 al ordenar la barra»). Casos en `scripts/barra-check.ts`, la lectura en
  `cargo test --lib rastros::` y la barra pintada en `scripts/laboratorio/barra-archiva-solas.mjs`.
  **Tu X también deja rastro:** una terminal con `abiertaPor` que cierras con la X (Cabina o
  lienzo) escribe uno «la cerró Munir con la X» (`rastro_de_la_x`) y la barra se relee al momento;
  «Reanimar» no, que la vuelve a abrir. Y el latido de la barra (45 s) relee los rastros además de
  las sesiones: antes solo los leía al montarse, así que la que cerraba un agente con la app abierta
  seguía en la barra hasta reiniciar. Los dos caminos, en vivo, en
  `scripts/laboratorio/x-archiva-la-delegada.mjs` (rojo sin el latido: 61 s y seguía).
  **La edad sale del reloj, no del caché** (2026-10-22): con su app abierta desde la tarde, la
  barra decía «5 h» de una conversación de hacía doce y no archivaba nada, porque el caché de
  `sessions.rs` devolvía la foto de la primera lectura con su edad, y `archivadasSolas` la usa
  para saber si se escribió después del rastro. `al_reloj` la pone en hora en cada vuelta
  (`cargo test --lib la_edad_no_se_congela`, rojo con «3 h»), y
  `scripts/laboratorio/barra-edad-con-la-app-abierta.mjs` deja la app aislada abierta nueve
  minutos antes de mirar, que es lo que ningún laboratorio de la barra hacía.
- **Y desde el 2026-11-08 va a la papelera, no a «Archivadas».** Munir, con la barra llena:
  *«quiero que se eliminen y ya no se archiven, y estén las sesiones supremas y ya está»*, que era
  lo que pidió el 15-oct. `rastros/papelera.rs` da una vuelta cada dos minutos (no en la ventana de
  desarrollo, que no ve los paneles de la de verdad; `ADEORQ_PAPELERA=1` la enciende ahí) y tira a
  la papelera de Windows, con la carpeta de al lado (subagentes), la conversación de un rastro **de
  agente** («La abrió el panel N», «un agente sin panel» o la X sobre una delegada), con tres
  minutos desde el rastro, sin nada escrito más de dos minutos después de él, y que no esté abierta
  en un panel, fijada ni traída. Luego apunta «- A la papelera: …» en el rastro: sacarla de la
  papelera la devuelve a «Archivadas» y no se vuelve a tirar. No toca el relevo, los rastros
  escritos a mano ni una terminal tuya que cerró un agente, que desde ese día dice «No la abrió un
  agente» (antes salía «La abrió un agente sin panel», igual que una delegada huérfana). Lo que
  trabajó sigue contando en tu uso (`idos_de` en `uso_historia.rs`). Lo que queda en «Archivadas»
  son las tuyas. `cargo test --lib rastros::` y `uso_historia::`.
  **Las de la segunda cuenta de antes del 3-nov** no se tiran solas: su comando no nombraba la
  conversación y su rastro dice «su comando no la nombraba». Esas se tiraron a mano el 2026-11-08.
- **Lo que no cubre:** una delegada cuyo agente se cerró antes que ella se queda sin dueño; esa la
  cierra Munir o la Suprema (con la X ya deja su rastro, ver abajo). Y el rastro no se ve todavía
  en la app: vive en esa carpeta.
- **Medido:** `cargo test --lib rastros::` y `node scripts/laboratorio/rastro-de-verdad.mjs` (el
  puente de verdad contra una Adeorq aislada: abre, lista, se niega sin rastro, cierra con él,
  escribe el archivo y no enseña el aviso). NO PROBADO con un agente de verdad decidiendo solo.

## Las delegadas no pasan de la raya roja de contexto (2026-10-30)

«Orquio General», 22-oct: las seis terminales que abrió ese día acabaron entre 587.778 y 831.704
tokens, y Munir: *«¿no tienes la habilidad de compactar las sesiones que controlas, o cerrarlas y
crear nuevas?»*. Condición suya: una terminal que trabaja NUNCA se compacta sola, y en las suyas,
sin su clic no (D8). Las rayas son las de la D7 (300k aviso, 400k compacta, 600k terminal nueva).

- **`get_active_panes`** dice los tokens de cada Claude Code («Contexto: 412.000 tokens de
  1.000.000») y, pasada una raya, qué hacer. **`send_command`** no manda trabajo nuevo desde el
  aviso sin `confirm: true` (ver `escribir-a-una-sesion.md`).
- **A quien la abrió se le avisa** en la respuesta de su siguiente llamada al MCP, una vez por raya
  desde los 400k (`aviso_de_tus_terminales`, `Puente::avisadas`), y se olvida al bajar.
- **La delegada se compacta sola** a la campana de un turno acabado, con el `/fin` entero (su traspaso y los commits de su propio trabajo, sin subir nada; Munir, R1 del 15-nov-2026: antes era `/fin sin commits`) y
  luego `/compact`, aunque el ajuste de Munir diga «no» o «sin commits» (`esDelegada` en
  `lib/contexto.ts`, que apunta `lib/puenteMcp.ts` al abrirla). Con las mismas llaves que el
  automático de siempre: transcript en «lista», sin subagentes, sin menú, sin borrador y sin «esc
  to interrupt» en pantalla. Ya compactada dos veces no lo hace una tercera (D4): el aviso le dice
  a quien la abrió que la cierre con su rastro o la compacte él.
- **Y si el turno no acaba, se le corta** (orden de Munir del 1-nov-2026, «sí o sí»: la
  «seguridad14-core» pasó de 600.000 y siguió 48 minutos más en un solo turno, hasta 930.958).
  Pasada la raya de la nueva (600k) y trabajando todavía, el panel la mira cada 30 s
  (`alPasarse` en `lib/contexto.ts`); si a los 3 minutos (`CORTAR_TRAS_MS`) sigue en el mismo
  turno, un Escape lo corta y sigue el baile de siempre: el `/fin`, que deja en el
  traspaso lo que llevaba, y `/compact`. Tras el Escape el transcript no dice «lista» sino
  «[Request interrupted by user]», así que lo que dice que paró es la pantalla (sin «esc to
  interrupt», en su caja). No se corta con un menú suyo en pantalla (el Escape lo contestaría),
  parada por cuota, ni compactada ya dos veces, y nunca en una terminal de Munir. El aviso a quien
  la abrió lo dice (`aviso_a_quien_la_abrio`). Prueba: «Una delegada pasada de 600k en un turno que
  no acaba» en `scripts/contexto-check.ts` (sin el Escape, 6 rojos).
- **`compactar_terminal(paneId)`** (escalón «auto», como `send_command`): el mismo baile pedido
  por el agente, sin esperar a la raya. Solo en delegadas de Claude Code; en una de Munir contesta
  que sin su clic no. Si ya hay un traspaso en marcha no empieza otro; el pedido caduca a los 30
  minutos si no para.
- **`close_pane`** dice con cuánto contexto acabó, y **`open_pane`** cuánto llevan las otras que
  ya abrió quien llama.
- **Medido:** `cargo test --lib tope_contexto` (11, rojo antes con las funciones vacías),
  `pnpm bancos contexto` (rojo antes: no existían) y
  `node scripts/laboratorio/tope-de-contexto-de-verdad.mjs` (27 de 27, Adeorq aislada con Claudes
  de mentira). NO PROBADO: con un Claude Code de verdad cruzando los 400k, ni el laboratorio
  contra el código viejo. Las delegadas se olvidan si la ventana se recarga (`DELEGADAS` vive en
  la página; Rust sigue sabiéndolo y `compactar_terminal` funciona, pero el automático no).
- **Lo que vio la revisión (2026-10-30)**, seis caminos por los que tecleaba donde no debía:
  - **Solo la conversación del panel, y solo si corre.** `leerDelPanel` (`lib/contexto.ts`) no
    lee nada sin la conversación de su comando (antes caía en «la más reciente de la carpeta», la
    de quien la abrió), y `ContextInfo.viva` dice si su id está en `~/.claude/sessions/<pid>.json`
    de un proceso vivo. Medido con Claude Code 2.1.314: cada `/clear` pasa ese registro a un id
    nuevo y al salir se borra, así que tras un `/clear` o con el CLI cerrado la de antes no
    cuenta, ni en la ventana ni en Rust (`carga_de`: ni tokens en la lista ni retener). Desde el
    2026-12-31 el panel sigue además en la nueva (`docs/contexto/movil.md`, «Tras un /clear»).
  - **Claude Code por el `kind`**, que se mira sin el encargo: un Codex al que se le encarga algo
    de «claude» ya no recibe `/fin`.
  - **Tercera llave, la caja:** nada se teclea solo si la pantalla no es Claude Code parado en su
    caja vacía entre dos rayas (`esperaEnSuCaja`); un PowerShell, un menú o un borrador, no.
  - **Un candado** para la campana, el botón y `compactar_terminal`, y el `/compact` solo con una
    lectura de después del `/fin` (antes podía salir pegado detrás).
  - **El aviso a quien la abrió** se olvida al bajar de 300k y no de 400k: rondando la raya se
    repetía. **Un modelo que no está en la tabla** se lee de un millón (`context_window`): de
    200k, un Opus nuevo compactaba a 120k.
  - Medido: `cargo test --lib tope_contexto` y `sessions::` (rojos antes), `pnpm bancos contexto`
    (17 rojos antes) y el laboratorio (R1, R3, R4, R5; con el frente de `HEAD`, R1 y la campana
    de R3 en rojo).
  - **`send_command` no retiene la respuesta a una pregunta** (`ed9a7b1`): contestar a lo que
    pregunta (un permiso, el «Type something», un «no» en prosa) pasa sin `confirm`
    (`tope_contexto::retiene`). El paso R4 del laboratorio, rojo antes y verde después.

## Una terminal quieta casi una hora: avisar antes de que caduque su caché (2026-12-23)

**De fábrica ya no se compacta sola: se avisa.** Munir quiere su `/fin` antes de compactar, siempre. A
los 50 minutos de su última llamada (`AVISO_QUIETA_MS`), con 100.000 tokens o más, `alQuieto` lo dice
en la franja del panel y en la campana, sin sonar y una vez por parada: «Escríbele o compáctala antes
de las 14:05: después, volver paga otra vez 283k tokens». El botón Compactar de la franja
es el de siempre, con su `/fin`. Se quita al caducar, con un Intro o con su ×. También avisa de la que
acabó preguntando (es a la que se vuelve seguro); no de una delegada, que la lleva quien la abrió, ni
de una con algo de fondo, que se despierta sola. En la campana (`conCaducidad`, `lib/campana.ts`) se
apoya en el «terminó» que ya hubiera, y al caducar lo deja como estaba.

El ajuste (Ajustes › Terminales, «Una terminal parada casi una hora») tiene tres: avisar, compactarla
sola sin `/fin`, o nada. Quien tenía la casilla de antes puesta a mano sigue en «sola». Medido del 16
al 23-dic: 20 vueltas en frío, unos 39 $ de 2.234 con precios de API, 13 de la que orquestaba. Banco:
`contexto-check` («O avisar») y `campana-check`; y con un Claude Code de verdad en una Adeorq aislada,
`scripts/laboratorio/quieta-de-verdad.mjs --aviso` (tres minutos: el turno se apunta 50 antes).

Lo que sigue es cómo funciona «sola», que fue lo de fábrica del 23-nov al 23-dic-2026.

### Compactarla sola (2026-11-23)

Munir, al ver que los arranques en frío eran el 11,7 % de su semana: *«lo de las sesiones que
estén inactivas por una hora o así, compactarlas»*. La caché del hilo de Claude Code dura una hora
desde la última llamada al modelo; pasada, el mensaje siguiente reescribe el contexto entero (489 $
del 16 al 22 de noviembre con precios de API, `node scripts/cuota-por-terminal.mjs`). Compactando a
los 55 minutos, el resumen relee la caché todavía viva y al volver se escriben unos 40k en vez de
300k.

- **Cuándo** (`alQuieto` en `lib/contexto.ts`, el porqué de cada número en `QUIETA_MS`): entre los
  55 y los 58 minutos desde que empezó la última llamada del hilo (`ultimaLlamadaMs`, que Rust lee
  de la línea de justo antes de la respuesta, tu mensaje o el resultado de una herramienta, que se
  apunta al mandarla; si no la hay a menos de 5 minutos, de la primera línea de su `requestId`, que
  llega tarde: 11 s de mediana, y 5 de 779 llamadas pasaron de 86 s, hasta 2 min), con 100.000
  tokens o más y la caché escrita para una hora (`cacheHora`, de
  `usage.cache_creation`: con la de cinco minutos no queda nada que leer). Pasados los 58 no. El
  panel mira cada minuto (`MIRAR_QUIETA_MS`), en las terminales de Claude Code con su conversación
  sabida, también las de Munir: es otro ajuste que el de la raya.
- **Con las llaves de siempre** (turno acabado, sin subagentes, sin menú, sin borrador, en su caja,
  con cuota, sin otro traspaso en marcha) y lo que vio la revisión aparte del mismo día: solo en
  «lista» (una que acabó preguntándote, «ofrece», pasaría a «lista» tras la marca y dejaría de
  decir TE ESPERA); nunca una delegada (su `/compact` le llegaría a quien la abrió como «trabajo de
  fondo» y luego «paró sin entregar», y cada aviso es una llamada de esa otra); sin trabajo de
  fondo en su pie (`trabajoDeFondoEnPantalla`: `agentsLive` ya no lo cuenta tras cinco minutos sin
  escribir), y sin un `/goal` sin cumplir (`goal`). Y de la segunda revisión: nunca una relevada
  (ya sigue en una terminal nueva: sería un resumen que nadie va a leer; «Ocultar aviso» la
  devuelve), ni una compactada ya `COMPACTADA_DE_MAS` veces (un resumen de un resumen: la raya roja
  tampoco compacta sola una tercera). Una vez por llamada (`quietaHecha`). No toca
  `hecho`: si el `/compact` no se hace (un Esc, sin cuota), la raya roja y el corte de las delegadas
  siguen; si se hace, la marca trae `postTokens` (205 de 205) y el número baja solo.
- **Solo `/compact`** con lo de siempre que conservar (`ordenDeCompactar`). Ni `/fin` (un turno
  entero con quien la usa lejos) ni «sigue» después: cualquier mensaje es otra llamada.
- **Callada**: el fin de ese turno lo ve el detector del panel (`lib/finDeTurno.ts`), y sin más
  sería un «terminó» con su brillo, su aviso al móvil y el salto a pantalla completa, a una hora
  en que no hay nadie. `finDeQuieta` lo dice una vez (hasta `CALLAR_QUIETA_MS`, y se gasta con un
  Intro de quien la usa: si el fin del `/compact` no se vio, el siguiente es suyo) y `TerminalPane`
  no hace nada de eso, y le devuelve el brillo que tenía antes de compactar (el «trabajando» del
  `/compact` lo apaga), salvo que la hayas mirado entretanto. **Y el que decide es el transcript,
  no el camino del mensaje** (segunda revisión): un mensaje que esperaba en cola (del móvil, de
  `send_command`, de Adeo, de una flecha del lienzo) arranca nada más acabar el `/compact`, sin
  asentarse en la caja, y el panel ve UN solo fin, el suyo; por eso `finDeQuieta` relee el
  transcript, y si una llamada al modelo empezó después de teclear el `/compact` (el `/compact` no
  apunta llamada), ese fin avisa como siempre; sin poder leerlo, también. `TerminalPane` lo aplica
  en cuanto llega la lectura, si entretanto no empezó otro turno. El transcript no hace falta callarlo: Claude Code apunta el `/compact` y su
  resumen al acabar, detrás de la marca, y su estado sigue en «lista» (ni la campana de la lista
  ni el salto de `App` lo ven como un fin).
- **Por qué compensa, medido**: la cuenta lleva `tengu_compact_cache_prefix` (en `cachedGrowthBookFeatures`
  de `~/.claude.json`, con `tengu_compact_cache_sharing_success` en el binario 2.1.330): el
  `/compact` comparte el prefijo del hilo y lo lee de caché. Y en sus transcripts de 14 días
  (`node scripts/quietas-que-vuelven.mjs 14`), de las quietas 55 minutos con 100-200k
  volvió a hablarles el 84 % (36 de 43), con 200-450k el 94-100 %; a 100k compensa desde un 45 %.
- **El ajuste**: Ajustes › Terminales, «Una terminal parada casi una hora» en «Compactarla sola, sin
  /fin» (`leerQuietas`, `adeorq-compactar-quietas`).
- **Medido:** `pnpm bancos contexto` (los casos de «Compactar una quieta»: sin la ventana de 55-59
  minutos o sin mirar el `/goal`, 4 en rojo), `cargo test --lib el_contexto_dice_cuando_empezo` y
  el paso Q de `node scripts/laboratorio/tope-de-contexto-de-verdad.mjs` (Claude de mentira con la
  hora en su transcript: a los 50 minutos nada, a los 56 un `/compact`, sin brillo al acabarlo y
  nada detrás; el turno siguiente sí brilla). El laboratorio se quedó atrás con las rayas del
  14-nov (esperaba 400k y una expresión mal escapada lo tiraba en el paso 3): puesto al día el
  mismo día. Lo de la segunda revisión, en el banco: el mensaje en cola, sin transcript, la
  relevada y la tercera compactación (quitando cada guarda, su caso en rojo), y la hora de tu
  mensaje en el `cargo test` (en rojo sin ella).
- **Con un Claude Code de verdad quieto una hora (2026-11-24):** `node scripts/laboratorio/quieta-de-verdad.mjs`
  (unos 65 minutos). Claude Code 2.1.331 real en una terminal de Munir de una Adeorq aislada y
  minimizada, contra una API de mentira (150k, caché de una hora; no gasta cuota): a los 55,2 minutos
  se le tecleó `/compact Conserva…`, Claude Code compactó de verdad, y en los 4 minutos siguientes ni
  se le tecleó nada ni empezó otro turno. Segunda vuelta, con el laboratorio tal como está: a los 56,0,
  con la página escondida en los 102 vistazos (el WebView con sus relojes frenados la hora entera, el
  caso peor para el vigía de cada minuto). Dos cosas que se vieron: el WebView2 no siempre se da por
  escondido al minimizar (minimizada 45 s y la página seguía «visible»), y algo devolvía a veces la
  ventana minimizada sin saberse qué; el laboratorio vuelve a minimizar en cada vistazo y cuenta lo
  que dice la página. NO PROBADO: la bajada de los arranques en frío, que se mide una semana
  después de publicar con `cuota-por-terminal.mjs`.

## Una sesión se compacta a sí misma y sigue: `compactarme` (2026-11-11)

Munir, por «Orquio General» (BUZON, 11-nov): *«que puedas tú coger el mensaje de compactación y
compactar por tu cuenta en Adeorq y retomar la sesión»*, y luego en esta sesión: *«que una sesión
se autocompacte con el skill de fin mensaje de compactación + que se retome automáticamente»*.

- **`compactarme({ mensaje, seguir? })`** (escalón «plan», `mcp/compactarme.rs`): solo la terminal
  de quien llama, la que presenta su puente con SU contraseña (`ADEORQ_PANE_ID` +
  `ADEORQ_PANE_CLAVE`). Sin terminal, con una de antes de las contraseñas o con otra que no es
  Claude Code, contesta que no. El mensaje se limpia de teclas (un ESC cerraría el pegado entre
  corchetes) y como mucho lleva 20.000 caracteres. Vale también en las terminales de Munir: lo
  pide la propia sesión.
- **Un `claude -p` lanzado desde la terminal no es la terminal** (2026-12-05, `c838eb4d`): hereda
  su entorno, contraseña incluida, y el 29-nov compactó a su madre con su propio bloque (Orquio
  General, BUZON). `compactarme` y `entregar` se le niegan: el servidor sube por los padres del
  proceso que conecta y, si hay dos `claude.exe` hasta la terminal, contesta que no y por qué
  (`hijo_por_su_madre` en `mcp.rs`, `claude_dentro_de_claude` en `mcp/quien_conecta.rs`). Un
  Claude Code de npm corre como `node.exe` y ahí no se ve. Medido: `cargo test --lib quien_conecta`
  y `node scripts/laboratorio/hijo-no-compacta-a-su-madre.mjs` (rojo con el binario de antes).
- **Lo hace el panel** (`pedirPropia` en `lib/contexto.ts`): espera a que acabe el turno en que la
  pidió, teclea `/compact <mensaje>`, mira cada 3 s hasta ver una compactación más en el
  transcript con Claude Code parado en su caja, y le escribe `seguir` (sin él, el de la casa:
  `seguirTrasCompactar`; vacío, nada). Si en el minuto siguiente a compactar no se queda parada,
  alguien siguió con ella y el «sigue» no se le echa encima. Si ya iba a seguir en una terminal
  nueva, contesta `nueva` y no compacta; si había un `/fin` de la raya o de
  `compactar_terminal`, lo sustituye y no hay dos `/compact`.
- **Sin campana:** Claude Code 2.1.322 no toca la campana al acabar un turno, así que esto mira
  cada 3 s además de oírla. Desde el mismo día lo hacen también el botón, la raya roja y
  `compactar_terminal` (`mirarSinCampana`), y el fin de turno de la pantalla hace de campana
  (`lib/finDeTurno.ts`): lo medido y lo que no ve, en `docs/contexto/fin-de-turno.md`.
- **Una conversación seguida en otra** (2026-11-27): al reanudar una muy larga, Claude Code cierra
  el transcript viejo con `{"type":"continued-in","continuedInSessionId":…}` y escribe en el
  nuevo, pero el panel sigue con el id de su `--resume`. `compactarme` contaba las 116
  compactaciones del viejo, esperaba una más que caía en el nuevo y a los 30 min se rendía sin
  teclear el «seguir» (Orquio General, dos veces el 26-nov). `transcript_en` en `sessions.rs`
  sigue la cadena (64 KB del final, 8 saltos, sin bucles) y todo lo que lee la conversación
  sabida pasa por ahí. Medido: `cargo test --lib -- continua seguida` (en rojo sin seguirla) y
  `mide_una_continuacion` con el transcript de verdad (3 compactaciones, 3,7 ms).
- **La skill `/fin`** (`~/.claude/skills/fin/SKILL.md`, §5): dentro de Adeorq llama a
  `compactarme` con su bloque y lo dice en una línea; `/fin sin compactar` se lo salta.
- **Medido:** `pnpm bancos contexto` (los casos de `compactarme`; sin la lectura asentada o sin el
  minuto de gracia, en rojo), `cargo test --lib compactarme` y
  `node scripts/laboratorio/compactarme-de-verdad.mjs`, con un Claude Code 2.1.322 de verdad
  contra una API de mentira: 13 de 13; antes de mirar sin campana, 6 en rojo (el `/compact` no
  llegaba nunca). NO PROBADO con una sesión de Munir y su modelo de verdad.

## Un Claude tecleado en una consola es un Claude, y `open_pane` pide el esfuerzo (2026-11-17)

Munir, con la terminal de Moods pidiéndole a él el /compact: *«¿por qué coño no se compacta solo
como las demás?»*. Un agente le había abierto una consola (`cli: "shell"`) y le había tecleado
`claude --model opus --effort max`, porque `open_pane` no pedía el esfuerzo. Adeorq reconoce a
Claude por el comando con el que NACIÓ el panel, y el de una consola es PowerShell: no se
compactaba sola, `compactarme` contestaba «En tu terminal no corre Claude Code» y
`get_active_panes` le inventaba el modelo.

- **`open_pane` acepta `effort`** (low, medium, high, xhigh o max; `esfuerzo_para_agente` en
  `mcp.rs` y `esfuerzoPedido` en `lib/supremo.ts`). Claude lo lleva siempre; otro CLI, si la tabla
  le conoce la bandera, y si no nace con el suyo y la respuesta lo dice. Fable sigue vetado a los
  agentes (regla del 18-oct).
- **Un `claude` tecleado con `send_command` en una consola se apunta como su comando**
  (`mcp/tecleado.rs`): la línea, con un `--session-id` que le pone Adeorq justo detrás del
  programa. Rust lo guarda en `Puente.tecleados` y lo del MCP que mira si un panel es Claude y cuál
  es su conversación lee los paneles por `la_ficha`/`las_fichas`; la ventana lo recibe
  (`claude_tecleado`, `lib/claudeTecleado.ts`) y el panel lo usa para saber qué CLI es y cuál es
  su conversación, así que su contexto se vigila y se compacta solo como en las demás.
- **Solo en una consola pelada que espera una orden:** el panel tiene que haber nacido sin CLI
  (`nacio_consola` en `mcp.rs`, `lineaQueCuenta` en la ventana) y su última línea tiene que ser un
  `PS …>`, `C:\…>`, `…$` o `… %` (`espera_una_orden`; se le esperan 3 s al nacer). Un «Claude,
  revisa…» mandado a un Codex o a un Claude que ya corre es un mensaje: la primera versión lo
  apuntaba y con eso un Codex en «plan» pasaba al escalón de Claude, porque
  `programa_de_la_conexion` leía lo tecleado (lo cazó la revisión aparte; ahora lee el comando de
  nacimiento). Tampoco cuenta un `claude -p`, un subcomando (`claude mcp …`) ni un
  `--resume`/`--continue`/`--session-id` propio: esa conversación no la estrenó Adeorq, podría ser
  de Munir, y apuntarla haría a este panel su dueño (sus delegadas, su papelera).
- **Lo que no hace:** una consola donde Munir teclea `claude` a mano sigue siendo consola (solo
  se ve lo que pasa por `send_command`); si ese Claude se cierra, el panel sigue contándose como
  Claude hasta que se le teclee otro o se cierre (su escalón no cambia: sale del comando de
  nacimiento), y desde que se guarda en disco eso dura también tras actualizar. Una consola con un prompt a medida (starship, oh-my-posh, fish: `❯`, `λ`, `> `) no
  casa con `espera_una_orden` y su `claude` no se apunta nunca: falla por el lado prudente, y la
  respuesta lo dice.
- **Sobrevive a reiniciar Adeorq (2026-11-19).** La S45 de winshotx: tras instalar la 0.9.262, el
  panel 57 (consola con su `claude` tecleado, viva en el proceso de terminales) volvió a ser
  consola, porque el apunte solo vivía en memoria; `compactarme` la rechazó y `get_active_panes`
  decía «default shell». Ahora `tecleado::guardar` lo apunta también en
  `%LOCALAPPDATA%\Adeorq\tecleados-<canal>.json` (`estable` la instalada, `desarrollo` la de
  desarrollo: un archivo por canal; una terminal no hereda el canal, `ADEORQ_TERMINALES_CANAL`,
  así que una Adeorq de desarrollo lanzada desde una de ellas va por el suyo), por la vida de los números (`conserje::arranque`, la del
  proceso de terminales) y el número del panel, que sobreviven juntos al reinicio y no se repiten
  nunca; nada secreto (ni la contraseña del panel). Al reengancharse, `al_reengancharse` lo
  recupera para los paneles vivos (`tecleado::recuperar`), y la ventana nueva lo recibe con
  `pty_vivas` (`tecleado`) y lo apunta (`recogerTecleados` en `lib/claudeTecleado.ts`, desde
  `lib/tablero.ts`). Se olvida al cerrar el panel desde Adeorq (`pty_kill`, que es la X y lo que
  hace `close_pane`), y NO al fin de su PTY: al cortar la conexión para actualizar, la app da por
  terminadas todas las terminales (`terminales.rs`) y siguen vivas. Lo de la vida de ahora no se
  poda nunca; lo de otra vida del mismo canal, en el acto si la app está enganchada a su proceso de
  terminales (en un canal vive uno solo) y, si no, al mes. La ventana de desarrollo comparte la
  carpeta con la instalada, pero no su archivo: ni le poda nada ni se pisan el temporal (uno por
  proceso). Un archivo que está pero no se puede leer no se reescribe (`leer_para_reescribir`):
  dejaba solo lo nuevo y se perdían las demás consolas. Y una consola DELEGADA con su `claude`
  sigue siéndolo: al reengancharse, las delegadas se buscan por el comando con que nació el panel
  (`lo_que_sigue` en `mcp.rs`), porque se apuntaron con él (`panel-<arranque>-<panel>`); buscadas
  por la conversación tecleada, su `entregar` se rechazaba, su madre no se enteraba, salía en «ya
  no están» y `compactar_terminal` decía que era de Munir (las tres bajas de la revisión aparte del
  2026-11-19). **Para las notas de la versión:** la primera actualización desde una versión sin
  esto no recupera nada, porque lo tecleado con ella no se guardó en disco. Medido: `cargo test --lib un_claude_tecleado_sigue_contando` (rojo con el
  guardado de mentira: «el 57 volvió a ser consola») y `pnpm bancos supremo` (dos fallos sin
  `recogerTecleados`). Y de verdad, con un Claude Code 2.1.328 contra una API de mentira y las
  terminales aparte: `node scripts/laboratorio/compactarme-de-verdad.mjs <fotos> [exe] --reiniciar`
  teclea el `claude` en una consola, reinicia la app como al actualizar y la compacta con
  `compactarme`. Con `--sin-disco` (borra lo guardado antes de reabrir, que es como estaba
  antes) salen 8 MAL, los de la S45: «default shell» y «En tu terminal no corre Claude Code». Sin
  él, todo en verde, incluido que `close_pane` tras el reinicio borra lo guardado, que sigue siendo
  delegada y que `compactar_terminal` de otro agente se acepta (con el binario de antes de la
  BAJA 1, esas dos salían MAL).
- **Medido:** `cargo test --lib tecleado una_consola esfuerzo`, `pnpm bancos supremo` (rojo con
  la línea de siempre, verde con la tecleada) y `node scripts/laboratorio/compactarme-de-verdad.mjs
  <fotos> [exe] --consola`, con un Claude Code 2.1.326 de verdad contra una API de mentira: con el
  binario de main, 8 MAL («En tu terminal no corre Claude Code»); con el arreglo, 16 de 16, incluido
  que un «claude …» reenviado al Claude que ya corre no se apunta. Sin
  `--consola`, el mismo laboratorio abre el Claude con `effort: "max"`: main nace en «medium» y
  el arreglo en «max».

## La hija dice cómo acabó y la madre se entera sin mirar: `entregar` (2026-11-15)

Era el paso 5 de abajo y el único punto en que los rivales iban por delante
(`docs/propuestas/orquestador.md`, «la vuelta hacia arriba»): la madre gastaba turnos en
`read_pane_screen` y `get_active_panes` para saber si sus hijas habían acabado.

- **`entregar({ estado, resumen, archivos?, commit? })`** (escalón «plan», `mcp/entregar.rs`):
  `estado` es `hecho`, `bloqueada`, `falla` o `necesito_a_munir`; el resumen, de 40 a 2.000
  caracteres y limpio de teclas; como mucho 50 rutas; el commit, un hash. Solo una terminal que
  está en `Puente::delegadas` y que presenta SU contraseña. Se guarda en `delegadas.json`
  (`Delegada::entrega`, por su conversación) y sale en `get_active_panes` («Entregó: hecho hace
  4 min («…»)»). Si su madre tiene panel abierto, se le pide a la ventana (`entrega`); a la hija
  se le contesta a quién se lo entregó, o que se guardó si su madre no tiene terminal (el
  Capataz, un programado, un bot) o ya no está, o que Munir apagó los avisos.
- **A la hija se le pide**: al final de su encargo va `COLA_DE_ENTREGA` (`lib/supremo.ts`), una
  línea `[adeorq]` que le dice que llame a `entregar`. No en las instrucciones del MCP, que ya
  rozan su tope de 2.048 caracteres (`al_conectarse_se_le_dice_que_reparta_lo_que_se_parte`), y
  así le llega a cualquier CLI. No va en una de otra cuenta (no ve el MCP) ni en lo que abre una
  persona desde fuera. La descripción de `open_pane` le dice a la madre que no tiene que mirar.
- **La madre se entera** (`lib/vueltaArriba.ts`, puro, y `vueltaArribaVivo.ts`, montado desde la
  campana): quién es hija de quién lo apunta `puenteMcp.ts` al abrir (`p.quien`). A la cola de la
  madre van la entrega, «paró sin entregar» (un minuto en «lista» sin haber entregado desde que
  empezó a trabajar y sin trabajo de fondo vivo: ver abajo), «se paró a preguntar» (un menú, o
  acabar preguntando sin haber entregado)
  y «se cerró» (la X, o su proceso terminó; si la cierra su madre con `close_pane`, no). Cada 3 s,
  a la madre con cola se le teclea UNA línea (`sendPty`, Intro aparte) si está sin subagentes,
  sin nada en pantalla que diga que trabaja y con su caja vacía, leída por el lector de su CLI
  (`lib/cajaDeEntrada.ts`, el que dice `cajaEnPantalla` en la tabla de proveedores: Claude Code,
  Codex y Gemini desde el 2026-11-16). Con el turno en disco (el transcript de Claude, el rollout
  de Codex), además en «lista»; Gemini no lo deja, y ahí manda la pantalla sola, vista igual en
  dos miradas seguidas. Hace falta esa prueba positiva: a una madre Kimi, Qwen u otra cuya caja
  no se sabe leer o a una consola no se le teclea nada (la
  hija oye «sin_caja» y queda en `get_active_panes`). La revisión aparte del 2026-11-15 lo cazó:
  con «si no se ve una consola», la línea iba detrás de un borrador de Munir o se ejecutaba en
  un `cmd.exe` con el `&` del resumen. Tope de 20 por hora y madre; pasado, solo la campana. Tras
  teclear, espera a verla trabajar (o 45 s). Que la línea no se quede en su caja es cosa de
  `lib/avisoEnCaja.ts` (abajo). Quién es hija de quién lo rehace la ventana desde
  Rust cada 30 s (`madres_de_delegadas`, con la madre por su conversación): tras reiniciar, un
  Reanimar o un relevo por cuota no se pierde, y un relevo no se cuenta como «se cerró».
  Interruptor en Ajustes › Terminales, encendido de fábrica (`adeorq-vuelta-arriba`).
- **Medido:** `cargo test --lib entregar` (7) y los de `mcp_clientes`; `pnpm bancos vuelta-arriba`
  (con la consola dada por buena, en rojo); y `node scripts/laboratorio/entregar-de-verdad.mjs`,
  con dos Claude Code 2.1.325 de verdad (madre e hija) contra una API de mentira: 13 de 13 (un
  agente sin terminal no puede; la hija recibe la línea `[adeorq]` en su encargo, entrega y se le
  dice a quién; a la madre le llega la línea después de acabar su turno; `get_active_panes` dice
  «Entregó: hecho»; cerrada por otro, «se cerró» una vez y nada más), repetido tras los arreglos
  de la revisión. NO PROBADO: el modelo de verdad decidiendo cuándo entregar, y la resincronía
  tras reiniciar.
- **Un aviso de Adeorq no se queda en la caja (2026-12-23, `lib/avisoEnCaja.ts`).** Lo de las hijas,
  la hora de Salud y lo del escudo se teclean por `teclearAviso`, que responde de ellos: o entran o
  se borran. Dos motivos de que se queden: Codex toma por salto de línea el Intro que llega en los
  120 ms tras un pegado (se pulsa otra vez, hasta tres), y un gancho `UserPromptSubmit` que lo
  rechaza, que en Claude Code devuelve el texto a la caja (un Intro más y se borra). Eso segundo le
  impidió a Munir escribir desde el móvil: lo suyo se pegaba detrás y el gancho rechazaba las dos
  cosas, con el móvil contestando que sí. Por eso `sendPty` y `teclearOrden` quitan antes el aviso
  que haya solo en la caja, venga de donde venga el texto. **Trampas medidas** con Claude Code
  2.1.357: un Ctrl+U borra UNA fila de las que se ven, no la caja (con el cursor al principio, la de
  arriba), y por eso `vaciar` va a ráfagas de Ctrl+U y Ctrl+K mirando entre una y otra; con más de
  ocho filas enseña ocho y su raya dice «─── ↑ 3 more ───»; y a partir de 800 caracteres enseña
  «[Pasted text #1]», que solo se toma por nuestro si nadie ha escrito en esa terminal desde que se
  tecleó. Codex y Gemini dicen cuántas letras tiene el suyo (Codex, sin contar las «»). **Lo de la
  persona no se borra:** hace falta que lo escrito sea un trozo seguido de un aviso y nada más, y si
  entre ráfaga y ráfaga sale otra cosa, se para. Con ella tecleando ahí, espera cuatro segundos. Se
  mide con `pnpm bancos aviso-en-caja vuelta-arriba caja-de-entrada`, contra una caja que hace con
  cada tecla lo que la de Claude Code (`scripts/caja-de-mentira.ts`): el banco de antes apuntaba que
  salía un Ctrl+U y estaba en verde con el aviso todavía escrito. Y de verdad, con
  `node scripts/laboratorio/aviso-rechazado-de-verdad.mjs` (y `--otros`: Codex, Gemini y el plegado).
- **Madres Codex y Gemini (2026-11-16):** sus cajas se midieron en una Adeorq aislada con Codex
  0.165.0 y Gemini 0.52.0 de verdad (parados, con borrador, trabajando, cortados con Esc y, Gemini,
  preguntando permiso, que esconde la caja). `pnpm bancos caja-de-entrada` lleva esas filas, y
  `node scripts/laboratorio/vuelta-arriba-otros-cli-de-verdad.mjs` las dos madres de verdad contra
  dos API de mentira: les llega la línea y la envían a su modelo; con un borrador en la caja no
  se les teclea nada en 15 s, y al vaciarla llega. Dos trampas del laboratorio: Codex 0.165 no
  arranca si su `CODEX_HOME` es tan largo que el socket de su servidor de fondo pasa del tope
  (`SUN_LEN`), y prueba antes por WebSocket (con un proveedor propio, `supports_websockets =
  false`). NO PROBADO: Gemini con `ui.useBackgroundColor` apagado (otro marco: dice que no) y un
  panel tan estrecho que parta su frase de ejemplo. **Otra madre (Kimi, Qwen…)** no recibe la
  línea: 🔓 cuando su caja se mida igual y entre en `cajaEnPantalla`.
- **Esperar un proceso propio no es parar (2026-11-18).** Dos hijas que acabaron su turno para
  esperar un `cargo test` de fondo salieron como «paró sin entregar», y el pie invitaba a cerrarlas.
  Ahora `trabajoDeFondoEnPantalla` (`vueltaArriba.ts`) lee de su pantalla si le queda algo vivo, y
  con eso o con `agentsLive` el minuto vuelve a empezar en cada mirada: cuenta desde que ese trabajo
  acabó. Un aviso ya en cola se retira si deja de ser verdad (`aunParadas`). **Claude Code 2.1.327**,
  medido con casa propia y API de mentira a 78 y 44 columnas: `1 shell` en el pie, `· 1 shell still
  running` en la línea del último turno y, con un subagente en segundo plano (que `agentsLive` no
  cuenta, porque su acuse llega al instante), `✻ Waiting for 1 background agent to finish`. Solo vale
  el último `✻`, y el «Waiting for» solo si no hay ningún mensaje (`●`, y `⏺` en macOS, leído en su
  binario) entre él y la caja: el agente vuelve, la hija despierta, y si la API falla (429, medido)
  Claude Code no pinta otro `✻`, salvo que quede otro subagente fuera, que entonces sí pinta `✻ Waiting
  for 1 background agent to finish` (medido). `1 monitor`, `1 team` y `2 background tasks` están leídos
  en su binario, sin medir. El `← 5 agents` del pie sale siempre y
  no es señal. **Codex 0.165**: la fila `  N background terminal(s) running · /ps…` encima de su caja,
  leída en su código y su binario, NO PROBADO en una pantalla de verdad; un mensaje que cite esa fila
  entera justo encima de la caja se lee igual. Gemini y los demás no dejan su turno en disco, nunca
  llegan a «lista» y no se cuentan como paradas. Una terminal sacada a su ventana manda la foto de su
  pantalla (`lib/sueltas.ts`), y se lee como las demás.
- **Compactarse tampoco es parar (2026-11-18).** Una compactación no escribe en el transcript, así que
  la hija seguía en «lista» y a su madre le llegaba «paró sin entregar» mientras se compactaba para
  seguir. Ahora cuenta como trabajo su fila de estado, «✽ Compacting conversation…»
  (`compactandoEnPantalla`), con la forma de 35 pantallas leídas de transcripts reales. Solo esa fila:
  una hija parada que cite «esc to interrupt» en su mensaje sí ha parado. Si no acaba nunca, a los 20
  minutos se avisa como cualquier trabajo de fondo.
- **El trabajo de fondo que no acaba tiene tope (2026-11-18).** Un `pnpm dev` encendido también es
  `1 shell`, y `open_pane` promete que la madre se entera si la hija para sin entregar. A los 20 min
  (`TOPE_FONDO_MS`) se apunta una sola vez: «espera a algo suyo que sigue en marcha (1 shell) desde
  hace 20 min; aún no ha entregado», sin ofrecer `close_pane` (y desde el 23-dic-2026 eso solo no la
  despierta hasta los 90, ver abajo); los minutos se cuentan al teclear, porque la madre puede
  tardar horas en poder recibirla. El contador vuelve a cero cuando la hija se pone a trabajar o
  cuando de verdad para; una mirada suelta sin fondo no lo reinicia. Como un monitor puede despertarla
  cada poco y esos turnos breves reinician ese contador, hay otra cuenta desde su última entrega: a
  los 60 min (`TOPE_TOTAL_FONDO_MS`) se avisa una vez si no se había avisado ya. Solo la reinician
  entregar, parar de verdad o pasar más de 20 min sin verle fondo. Avisada una vez, un turno breve no
  repite el aviso a los 20 min; y un aviso retirado de la cola antes de que nadie lo leyera se rearma
  (`rearmarFondoRetirado`). Límites aceptados: un segundo fondo lanzado en un turno breve, tras el
  aviso del primero, no da otro aviso, porque la madre ya sabe que esa hija sigue sin entregar; y un
  trabajo largo de verdad, de más de 20 min, seguido de más de 20 min de fondo avisa una vez por ciclo.
- **A la madre se la despierta para algo (2026-12-23).** Cada aviso le hace releer su conversación
  entera. Del 16 al 23-dic se le teclearon 130 a la que orquestaba la casa, el 13 % de su gasto: 30
  decían solo que una hija seguía con lo suyo, y 129 traían una sola terminal. `porQueSeJunta` decide
  qué la despierta: una entrega, una pregunta, o algo que ha ido mal (bloqueada, falla, necesita a
  Munir, paró o se cerró sin entregar, lleva 90 min de fondo, `FONDO_DESPIERTA_MS`), al momento y con
  todo lo que hubiera esperando. Un «hecho» espera cinco minutos (`JUNTAR_MS`) solo si queda otra hija
  suya trabajando. Lo que no es noticia (el fondo de menos de 90 min, cerrarse después de entregar) va
  con el siguiente que lo sea. `get_active_panes` dice que espera a propósito, y al rastro no va. Sobre
  esos 130: quitar los 30 es lo que ahorra; juntar los demás a cinco minutos quita 9 de 100, y a diez,
  16 (`scripts/cuota-por-terminal.mjs` cuenta qué despertó cada turno).
- **Lo que una hija no puede contar (2026-12-23).** `revisar` mira además cuatro cosas:
  - **Cortada** (`CORTADA_MS`, dos minutos): su transcript dice «a_medias» o «tuya» y ella está quieta
    en su caja vacía. Es lo que deja un reinicio de Adeorq, un Esc o un fallo de la API; «tuya» porque
    Claude Code apunta «[Request interrupted by user]» como mensaje de la persona. El 11-dic seis
    quedaron así y nadie avisó. No se les escribe solas: su madre decide si siguen.
    Desde el 1-ene-2027 cuenta solo si además lo que se ve sobre su caja no ha cambiado en esos dos
    minutos, y el contador del turno (`contadorEnPantalla`) es trabajar mientras corra. Aquel día la
    Cabina tenía las terminales a 9 filas, y con tan pocas Claude Code no pinta el pie, que era donde se
    leía «esc to interrupt»: una que trabajaba salió nueve veces como cortada. Un contador clavado sí
    se avisa, y cambiar de tamaño la ventana no repite el aviso.
  - **En un gancho de su CLI** (`GANCHO_MS`, cinco minutos): `ganchoEnPantalla` lee la fila de estado
    («Running PreToolUse hook» en Codex) y el aviso dice cuál. Un Codex perdió así un encargo entero.
  - **La orden por la que pide permiso**, entera, con su motivo: `orden_pendiente.rs` la lee del
    transcript (la última herramienta sin resultado), porque la pantalla corta las largas por arriba.
  - **La que acabó y sigue abierta** (`TIRADA_MS`, veinte minutos): no despierta a nadie. Sale en
    `get_active_panes` («SIN HACER NADA desde hace 40 min») y al final del siguiente aviso.
  - Medido con `pnpm bancos vuelta-arriba`, `cargo test --lib orden_pendiente` y dos Claude Code de
    verdad: `entregar-de-verdad.mjs` con `--cortada`, `--reinicio` y `--permiso`. El de permiso cazó
    que a una hija recién nacida no se le pedía la orden (la ventana tarda veinte segundos en saber su
    conversación): ahora la dice su comando. La fila del gancho de Codex sale de lo que se apuntó el
    9-dic. **NO PROBADO:** con un Codex parado de verdad en uno.
- **El pie de la línea (2026-11-18)** manda a `read_pane_screen` (el transcript de un Claude Code a
  pantalla completa son bytes de repintado), con singular y plural, y solo ofrece `close_pane` a la
  que entregó «hecho» y no está ahora con algo (`sigueConAlgo` en `vueltaArribaVivo.ts`: trabajando o
  con trabajo de fondo): «Mírala con read_pane_screen antes de cerrarla: puede no haber acabado.» Si
  todas las de la cola ya se cerraron, no lleva pie. El cable se mide en `pnpm bancos vuelta-arriba`
  (`scripts/vuelta-arriba-vivo-check.ts`, con el módulo de verdad y xterm y Tauri de mentira).

- **Una entrega llega siempre, o dice por qué no (2026-12-23).** Cinco entregas no llegaron en una
  noche y el trabajo estuvo hora y media parado. No eran las pantallas en negro: la madre había
  acabado su turno preguntando («¿publico…?»), que es el estado `ofrece`, y solo se tecleaba en
  `lista`. Lo que vale ahora:
  - `porQueNoTeclea` dice en una frase qué la frena; con `ofrece` se le teclea. Con `a_medias`,
    `tuya` o sin estado, tras dos minutos con la pantalla quieta. La salud (`saludAgentes.ts`) sí
    deja en paz a la que acabó preguntando: esa espera a la persona.
  - Lo que no se puede teclear se queda en la cola y se reintenta. `get_active_panes` dice cuántos
    avisos tiene esperando cada terminal y por qué, y a los cinco minutos queda en el rastro.
  - Rust guarda la entrega como `por_avisar` en `delegadas.json` hasta que la ventana confirma
    (`entrega_avisada`): una página parada (566 s el 17-dic) o un reinicio ya no la pierden.
  - Una terminal en su propia ventana publica foto y estado (`lib/sueltas.ts`): recibe sus avisos,
    y `compactarme` le pasa el encargo a esa ventana (antes, «No tengo pintada la terminal 1»).
  - Si un gancho devuelve la línea a la caja, se pulsa Intro hasta tres veces y, si sigue siendo
    exactamente la nuestra, se borra. Con algo de la persona detrás no se toca.
  - «Paró sin entregar» no sale de la que ya entregó «hecho» y se mueve porque la despierta algo
    suyo; una pregunta cuenta a los dos segundos; una entrega de antes dice que la hija ya ha seguido;
    y el trabajo de fondo dice qué es («1 monitor», «2 shells», «1 subagente»).
  - Un subagente fuera se lee en la lista de debajo de la caja («◯ general-purpose … 9m 9s»). Con
    otras órdenes acabando antes, sus mensajes quedan debajo del «Waiting for» y parecía de vuelta.
  - **Medido:** `entregar-de-verdad.mjs --pregunta` con la interfaz de antes, 2 MAL; con la de
    ahora, todo bien, también con `--minimizada`, con `--suelta` y con `LAB_TERMINALES_APARTE=1`.
    Se lanza sin que se vea nada con `scripts/laboratorio/en-oculto.ps1` (un escritorio aparte).

## La hija de una terminal en copia aparte nace en esa copia, y la dueña no se cierra con trabajo dentro (2026-11-15)

- **Por qué:** los encargos programados trabajan en el Modo Espejo (`docs/contexto/programados.md`,
  «En una copia aparte»), y una hija que abriera en la carpeta de verdad se saldría de la copia por
  la puerta de atrás. Vale para toda terminal que vive en una copia, también la que abrió Munir en
  Modo Espejo.
- **Dónde nace:** `dondeNace` (`src/lib/copiaAparte.ts`, puro, `pnpm bancos copia-aparte`). Con
  `p.quien` en una copia y la carpeta pedida en su proyecto (la de verdad o una de dentro), nace en
  la misma carpeta DENTRO del árbol, sin espejo propio, y se apunta en el registro con la misma
  dueña (así sus nietas también). En otro proyecto, su propio espejo allí (si es repo de git). Su
  encargo lleva `notaDeCopia` antes de la línea de `entregar`, y la respuesta lo dice.
- **Cerrar:** `close_pane` pregunta primero a la ventana `cerrable` (antes de escribir el rastro,
  que si no quedaría el de una terminal viva) y la ventana se niega con la DUEÑA de una copia con
  ficheros sueltos o commits en su rama (`shadow_pendiente`), o si no puede mirarlo; el agente recibe
  el porqué. Las hijas que trabajan dentro se cierran como siempre. El relevo por cuota (`relevo:
  true`) cierra, y la nueva nace con `shadow` y ESE espejo (`abrirElRelevo`).
- **Medido:** con el laboratorio de los programados (`scripts/laboratorio/copia-aparte-de-verdad.mjs`):
  la hija pedida en la carpeta de verdad arranca en la copia de su madre, lo que escribe queda ahí,
  la madre no se deja cerrar por el MCP y la hija sí.

## Quién la abrió sobrevive a reiniciar, y las que ya no están se dicen (2026-10-30)

La Suprema, ese día: tras reiniciar Adeorq, sus delegadas salían sin «Abierta por» y en
`acceptEdits` en vez de `auto`, y una desapareció sin rastro ni aviso («quien la abrió no puede
saber si la cerró Munir, si se murió el proceso o si se perdió al restaurar»). Las dos causas eran
la misma: quién abrió cada una vivía en memoria y por número de panel, y la ventana tampoco lo
guardaba, así que al reiniciar no había «de: …», el tablero la retomaba con el modo de Ajustes y
la X no escribía su rastro (lo escribe solo si el panel tiene `abiertaPor`).

- **Se guarda por conversación** en `%LOCALAPPDATA%\Adeorq\delegadas.json` (`mcp/delegadas.rs`):
  nombre, carpeta, la conversación y el «de: …» de quien la abrió, el modo con que nació, y cómo
  acabó. Lo escribe `open_pane` con lo que contesta la ventana (`datos` en `lib/puenteMcp.ts`).
  Una sin id de conversación (Codex, una consola) va por su número de ese arranque: no se puede
  retomar, pero sí decir cómo acabó. Las cerradas se olvidan a la semana; las que no vuelven, a
  las dos.
- **Al nacer un panel que retoma esa conversación vuelve a ser delegada**, venga del tablero,
  del lienzo, de «Reanimar» o de la barra. En Rust, `al_nacer` (llamado desde `pty_spawn`) la
  apunta otra vez en `Puente::delegadas`, y quien la abrió se reconoce por su conversación
  (`es_suya`), con su número de hoy. En la ventana, `lib/delegadas.ts` lee lo guardado una vez al
  arrancar (`delegadas_guardadas`), y `delegacionDe` le devuelve su «de: …» y la marca para que
  compacte sola (`addPane`, `createCanvasPane` y el tablero). `resumeCommandFor` y «Reanimar» la
  retoman en su modo (`modoAlRetomar`); las de Munir, en el de Ajustes como siempre. Cerrada con
  `close_pane` o con la X, se olvida: retomada otro día, ya es de Munir.
- **Las de los encargos programados también son delegadas** (`apuntar_de_programado` en
  `programados.rs`): nadie hace clic en ellas, así que `compactar_terminal` ya no contesta «es de
  Munir». `get_active_panes` dice «Abierta por: el encargo programado «…»», y al acabar su
  encargo queda dicho que la cerró él.
- **`get_active_panes` dice las que ya no están** (último día, como mucho ocho): con su nombre,
  su conversación, quién la abrió, cuándo (en UTC) y cómo. Con `close_pane` dice por qué panel y
  dónde está su rastro; con la X, que la cerró Munir y su rastro; si su proceso cayó, que salió
  solo y con qué código (`al_salir`, desde el fin del PTY; al cerrar la app no cuenta,
  `se_cierra_la_app`), y si no volvió al reiniciar, que nadie la cerró y cómo se retoma. Un
  «Pane N not found» de una que fue delegada en este arranque lleva lo mismo detrás
  (`por_que_no_esta`). Y si ese número es de antes de reiniciar, desde el 2026-12-23 dice cuál era y
  en qué panel está ahora (`de_otro_arranque`), o que se busque por su nombre.
- **El encargo dentro del comando ya no engaña** (`3440646`): `rastros::sin_encargo` lo quita antes
  de buscar la conversación o si es Claude Code (`sesion_del_comando`, `es_claude`), igual que
  `sinEncargo` en la ventana. Un `--resume` escrito en el encargo ganaba al `--session-id` de
  verdad, y esa es la clave por la que se guarda todo esto.
- **Ojo al probarlo:** un panel corre `cmd /k` y el CLI dentro, así que si solo sale el CLI el PTY
  sigue vivo y no hay fin: «su proceso salió» es la terminal entera cayéndose. Y en Rust, un
  `if let x = m.lock()…` deja el candado cogido en todo el bloque: así se colgó `close_pane` en la
  primera versión.
- **Medido:** `cargo test --lib delegadas` y `rastros::` (el del encargo, rojo antes: cogía la
  conversación del encargo), `tras_reiniciar_la_reconoce_su_conversacion`, y
  `node scripts/laboratorio/quien-la-abrio-de-verdad.mjs` (21 de 21): una Adeorq aislada con
  Claudes de mentira que abre delegadas y una de encargo programado, se reinicia de verdad
  (`reiniciar` en `aislada.mjs`) y mira «Abierta por», el modo, el «de: …», que se compacte sola a
  los 400k y que `close_pane` pida rastro; luego la X, la caída del proceso, `close_pane` y la que
  no volvió. Con el binario de antes, 15 de esos en rojo. **NO PROBADO:** con Claude Code de
  verdad.
- **Con las terminales en su propio proceso** (`terminales.rs`, encendido en la app publicada de
  Windows), medido el mismo día: `LAB_TERMINALES_APARTE=1` delante de los dos laboratorios
  (`aislada.mjs` enciende el ajuste y comprueba que las consolas cuelgan del proceso y no de la
  app). `quien-la-abrio-de-verdad.mjs` 28 de 28, con una parte que solo corre así: reiniciar como
  la tarjeta de actualizar (`reiniciar({ actualizando: true })`), y las delegadas siguen en el
  mismo proceso, con su número, sin `--resume`, «Abierta por: ti» y su «de: …»; la X, la que sale
  sola y la compactación van después sobre las recogidas. `tope-de-contexto-de-verdad.mjs` 38 de
  38. Sin el ajuste, los dos como antes. No hubo nada que arreglar.

## Lo que se le dice a un agente al conectarse (2026-10-17)

Munir, ese día: *«muchos agentes no lo están haciendo muy bien, y ADEORQ también no lo prioriza
que los terminales y los agentes abran terminales nuevas o agentes nuevos para terminar de hacer
un trabajo en el menor tiempo posible»*. Tenía razón por dos lados: el `initialize` no llevaba
`instructions`, y Claude Code carga las herramientas de un MCP **diferidas** (solo el nombre hasta
que las busca), así que un agente ni leía la descripción de `open_pane`, que encima frenaba
(«open the fewest you need»).

- **`instrucciones` en `mcp.rs`** va en la respuesta a `initialize` y Claude Code la mete en su
  prompt de sistema («MCP Server Instructions»): repartir desde el principio lo que se parte en
  piezas que no tocan los mismos archivos ni esperan la respuesta de otra, una terminal por pieza;
  no partir un solo hilo (un bug, un archivo); una búsqueda va a un subagente; cada encargo
  completo (y en el `BUZON.md` si el proyecto lo usa); mirar la pantalla, cerrar con rastro, y
  `get_usage` para elegir cuenta. Unos 1.500 caracteres: el tope de Claude Code era 2.048 hasta
  la 2.1.302, que lo subió a 4.096.
- **Se arma con lo que VE ese cliente** (`herramientas_visibles`): en «plan» (Codex, Gemini de
  fábrica) abre y cierra las que abrió él, pero no escribe (ver abajo); en «mirar», nada.
  Los puentes de casa (conserje, Capataz) no reciben ninguna: llevan su prompt y sus manos.
- **La descripción de `open_pane`** dice lo mismo en corto, y el conserje (`SISTEMA` en
  `conserje.rs`) ganó una línea: un trabajo grande que se parte son varias sesiones a la vez.
- **Medido:** `cargo test --lib mcp::` (`al_conectarse_se_le_dice_que_reparta_lo_que_se_parte`) y
  `node scripts/laboratorio/instrucciones-mcp-de-verdad.mjs`: una Adeorq aislada con el binario
  de la rama, cada escalón, y un `claude -p` de Haiku que las copia de su prompt palabra por
  palabra. NO PROBADO: si Codex, Gemini y los demás clientes muestran `instructions` a su modelo
  (el protocolo lo admite; cada CLI decide).

## Quién la abrió se ve en su cabecera, y en «plan» se cierra lo suyo (2026-10-17)

Munir, ese día: «Una etiqueta pequeña en la cabecera de la terminal: «de: nombre de quien la
abrió». Lo mínimo», y «que cualquiera pueda cerrar las que abrió ÉL, con su rastro, aunque esté en
«plan»». Las de otros, no.

- **«de: …»**: Rust manda en el pedido de `open_pane` el panel que presentó el puente del agente
  (`quien`), y la ventana (`lib/puenteMcp.ts`) apunta en la nueva el título que se ve en la
  cabecera de ese panel (`tituloDeCabecera` en `lib/supremo.ts`: el nombre sin el prefijo de su
  proyecto, la misma cuenta que usa la cabecera). Sale tenue a la derecha del título, en la Cabina
  y en el Lienzo; por debajo de 545 px se va y queda en el globo del título. El tablero guardado no
  lo lleva: al recrear el panel sale de su conversación (`lib/delegadas.ts`, desde el 2026-10-30).
  Una que abre un agente sin panel (Capataz, un
  encargo programado) no lleva «de:». **No sale en la ventana suelta**, que arma su cabecera con el
  nombre que viaja en la dirección de la ventana; si hiciera falta, viajaría igual.
- **El cierre en «plan»**: `close_pane` sale en el `tools/list` de un cliente en «plan»
  (`mcp_clientes::solo_lo_suyo`), y el servidor la deja pasar solo si esa terminal la abrió la
  misma conexión o su panel (`es_suya` en `mcp.rs`; `Puente::delegadas` guarda `Madre { panel,
  conexion }`, y el panel cuenta para cuando el puente se reengancha con otra conexión). Si no, dice
  quién la abrió. El rastro se pide igual que en «auto». Se lo dicen las `instrucciones` de
  `initialize` y el texto de Ajustes.
- **Medido:** `cargo test --lib mcp` (`plan_cierra_lo_que_abrio_y_nada_mas`,
  `plan_cierra_solo_lo_suyo` y las instrucciones), `pnpm bancos supremo` y
  `node scripts/laboratorio/de-quien-de-verdad.mjs <carpeta>`: una Adeorq aislada, una madre que
  abre una hija en la Cabina y otra en el Lienzo con su «de:», el logo y el proyecto sin borde ni
  fondo, y un Codex en «plan» que cierra la suya y no puede con la de la madre; deja dos fotos de
  las cabeceras en esa carpeta. NO PROBADO: un Codex o un Gemini de verdad decidiendo solo cerrar
  las suyas.

## Las delegadas se reparten entre cuentas solas (2026-11-02)

Munir, ese día: *«tengo una cuenta pro de claude que no le han delegado casi ninguna tarea, va por
el 17 % de la semana y se resetea en 2 días, hay que aprovechar bien eso»*. Medido: `open_pane` no
reenviaba `account` ni lo ofrecía, así que todas las delegadas nacían en la cuenta predeterminada
de Cuentas; `get_usage` no listaba la principal (la lista de cuentas no la lleva) ni decía cuándo
se renovaba nada; y el router ordenaba solo por el % que más para, con el tope de 5 horas y el
semanal mezclados.

- **Una sola regla**, `elegirCuenta` en `lib/router.ts`, para `recetar`, el `open_pane` sin
  `account` y la última línea de `get_usage`: gana la que más cuota **perdería** sin usar,
  `(100 − % semanal) / días hasta renovarse` (mínimo 0,25 días; sin dato de gasto, 50 %; sin fecha,
  7 días; una lectura de antes de su renovación que no se pudo refrescar, dato desconocido: 50 %,
  no 0 %, que puede ir ya por el 98 %). Cada terminal abierta por `open_pane` en esa cuenta y aún
  viva suma 10 puntos (`PESO_TERMINAL`) hasta una lectura de más de 10 minutos después de abrirla
  (`cuantasPesan`): con la misma foto, tres aperturas caían en la misma. Se apunta al elegir, antes
  de que nazca, para que dos a la vez se vean, y `get_usage` la cuenta igual que `open_pane`. Fuera
  la parada por su tope de 5 horas y la que va por el 92 % o más (`topeDe`: 99 % a menos de seis
  horas de renovarse, y 97 % a menos de un día si se abre con Sonnet o Haiku, desde el 2026-12-23: el
  15-dic la principal se quedó con un 7 % sin gastar mientras las terminales iban a otro CLI; en Opus
  ese resto se guarda para la sesión de la persona, y `get_usage` dice cuánto se pierde y cuándo),
  salvo que no quede otra, y entonces se dice. Con un modelo pedido, fuera la de un plan que no lo
  da (`techoDelPlan`), salvo que no quede otra; y si no queda otra, `open_pane` la abre con el techo
  de su plan y lo dice (`modeloParaSuPlan`). El Lienzo guarda la carpeta de la cuenta de cada
  terminal de agente, Codex incluido (su pieza es «shell»: el CLI sale del comando), y vuelve a ella
  si sigue en Cuentas. Pro al 17 % en 2 días contra
  principal al 60 % en 5: la Pro (41,5 contra 8 al día). Pro al 17 % en 6 días contra principal al
  30 % en 1: la principal (70 contra 13,8).
- **La tarjeta partida** (`partesDe` en `lib/cuota.ts`): la semana es la línea «all models» (la de
  un modelo suelto solo para a ese modelo), el mes donde no hay semana, y la fecha sale del texto de
  Claude o del número de Codex. `anotarCuota` y la caché del router guardan las cuatro piezas.
  `loQueTePara` sigue igual para el freno de los programados, que pregunta «¿puede arrancar ya?».
- **`open_pane`**: con `account` (la etiqueta de `get_usage`, el id de un programado, o
  `principal`), esa o un error con las que hay; sin él, Rust pide `elegir` y la ventana elige
  (`lib/puenteMcp.ts`) y lo dice en la respuesta. Un encargo programado sin cuenta NO elige: sigue
  en la predeterminada, que es la que mide su freno (`cuentaDeArranque`). La principal viaja como
  cuenta y no como `undefined`, que en `entornoDePane` significaría la predeterminada. La confianza
  en la carpeta se escribe en el `.claude.json` de ESA cuenta. Se ve en la Cabina por las tres
  letras de la cuenta en la cabecera, como cualquier terminal de otra cuenta.
- **`get_usage` dice a qué hora se acaba (2026-12-23)**: «al ritmo de las últimas 24 h (20 %) se
  acaba en 2 días, el jueves a las 13:00, 12 h antes de renovarse», o con cuánto llega si no se acaba
  (`lib/ritmoCuota.ts`, de las lecturas de `cuota-historia.jsonl`; suma las subidas, así que cruzar una
  renovación no resta; con menos de seis horas de lecturas no dice nada). Y **recién renovada se vuelve
  a leer** (`leidaAntesDeRenovarse`, `lib/cuota.ts`): a las 8:07 del 23-dic daba el 98 % de la semana
  vieja porque la lectura tenía nueve minutos. Vale para todo el que pregunta la cuota, también para el
  tope de 5 horas. Banco: `ritmoCuota-check`.
- **`get_usage`** lista la principal de cada CLI (`conLasPrincipales` en `lib/mundo.ts`), cada una
  con su % de semana, cuándo se renueva en palabras («en 2 días, el miércoles a las 8:00») y, aparte,
  si el tope de 5 horas la tiene parada; y al final, a qué cuenta va la siguiente terminal de cada
  CLI y por qué. Sigue sin comparar unidades entre proveedores.
- **Las instrucciones** de `initialize` y la descripción de `open_pane` dicen que se deje `account`
  fuera: un agente reparte sin pensarlo.
- **Medido:** `pnpm bancos reparto-cuentas` (los dos casos de Munir y los bordes), `cargo test --lib
  mcp::` (`open_pane_ofrece_la_cuenta_y_get_usage_la_principal` y las instrucciones), y
  `node scripts/laboratorio/reparto-cuentas-de-verdad.mjs [exe]`: una Adeorq aislada con cuatro
  cuentas de mentira, su cuota sembrada en la caché de la ventana y un `claude` doble en el PATH que
  solo escribe su `CLAUDE_CONFIG_DIR` y sus argumentos; sin `account` nace en la Pro, en modo auto,
  con la carpeta de confianza en la Pro y «2DA» en la cabecera; Reanimar y reiniciar Adeorq la
  retoman en la Pro.
- **Vuelve a su cuenta.** Al reiniciar ya volvía: el tablero guarda el `env` de cada panel. Reanimar
  no: reabría sin cuenta, en la predeterminada, donde su `--resume` no encuentra la conversación.
  Ahora la lee de su entorno (`cuentaDeSuEntorno` en `lib/frenoCuota.ts`).
- **Lo que no ve en otra cuenta.** Cada `CLAUDE_CONFIG_DIR` es una casa aparte. Medido en la «2da
  MAIN» contra la principal: ni el MCP de Adeorq (ni playwright ni vibeset), 1 skill de 25, sin
  plugins activos, y memoria en 5 carpetas contra 48. La respuesta de `open_pane` lo dice en una
  frase con la ruta de la memoria (`loQueNoVe`).
- **Sus barreras sí van con ella.** `pty_spawn` copia a la cuenta con la que nace una terminal los
  `hooks`, las reglas `deny` y `ask` y la `attribution` de la principal (`sembrar_barreras` en
  `accounts.rs`): sin esto, una delegada en modo auto nacía sin `guardian.mjs` y nadie lo había
  decidido (revisión de la 0.9.239). Nada más viaja, ni el modelo ni `allow`. Lo que una cuenta
  tenga de suyo se queda: `barreras-adeorq.json`, en su carpeta, recuerda lo que copió Adeorq para
  poder quitarlo cuando ya no esté en la principal.
- **De verdad:** `node scripts/laboratorio/claude-en-otra-cuenta-de-verdad.mjs <carpeta de la
  cuenta> [exe]` abre un Claude Code real con Haiku por `open_pane` (gasta un mensaje): nace en esa
  cuenta, sin preguntar por la carpeta, con «auto mode on», contesta y su transcript queda en esa
  cuenta, que el laboratorio borra al acabar.

## Una delegada sin cuota sigue sola en otra cuenta (2026-11-14)

Munir, ese día: *«si en una cuenta secundaria que la principal haya abierto una sesion y se le acaba
la cuota a la secundaria que se abra otra terminal en la principal o la que tenga cuota para terminar
la tarea en el menor tiempo posible»*. Solo las delegadas (`Puente::delegadas`, menos las de un
encargo programado, que llevan su cuenta y su freno): las de Munir no se relevan solas (D8), y para
esas sigue el relevo con acta del menú de la terminal (`lib/relevo.ts`).

- **Sigue la MISMA conversación.** Medido con Claude Code 2.1.325 contra una API de mentira: un
  `.jsonl` copiado a `projects/<carpeta>/` de otro `CLAUDE_CONFIG_DIR` se retoma con `--resume <id>`,
  escribe en el mismo archivo y manda la historia entera. La API lo admite por escrito
  (platform.claude.com, «Preserved thinking», «Accounts and cloud platforms»: *«A move to another
  account […] works the same way: keep sending the full history»*): el razonamiento de Opus 5.5 vale
  en cualquier cuenta, y el de Sonnet 5.5, Haiku 5.5 y Fable 5.2 se cae sin error. Y la terminal 19,
  esa misma noche, pasó a mano de la «2da MAIN» a la principal así y siguió (BUZON, «CASO REAL, 02:41»).
- **Cómo se ve:** un vigía en Rust (`mcp/relevo_cuota.rs`, cada 30 s, `ADEORQ_RELEVO=0` lo apaga) lee
  la cola del transcript de cada delegada de Claude Code. Sin cuota es la respuesta de mentira con
  `"error": "rate_limit"` y `quotaLimits.status: "rejected"` (o `apiError: "usage_limit_reached"`)
  sin renovar todavía, o la nota `usageLimitNote: "wrap_up"` con el turno acabado. Un `/compact` o un
  aviso de tarea detrás del 429 no cuentan como mensaje nuevo: el de la terminal 19 tapaba el 429.
  Del transcript y no de la lectura de uso, que esa noche decía «81 %» con la cuenta ya parada.
- **Qué hace:** pide a la ventana la cuenta (`relevo_cuenta`: `elegirCuenta` sin la agotada, y a una
  sin sitio no va), cierra la vieja SIN olvidar que es delegada (`close_pane` con `relevo`), espera a
  que muera su proceso (Claude Code se reanuda solo a la hora de renovarse, y abierta dos veces se
  cuelga), MUEVE la conversación y su carpeta de al lado a la cuenta nueva (`mudar`; dos copias del
  mismo id salían dos veces en la barra y se contaban dos veces en tu uso, por eso
  `uso_historia::mudada` muda también lo ya contado), y abre la nueva (`relevo_abrir`) con `--resume`,
  su modelo, su esfuerzo, `auto`, `CLAUDE_CODE_RESUME_THRESHOLD_MINUTES` alto (sin él, una de más de
  100.000 tokens con el último mensaje de hace más de 70 minutos se para en «Resume from summary»,
  leído en su binario) y un «sigue» como primer mensaje. Al nacer con esa conversación, `al_nacer` la
  vuelve a hacer de la misma madre. Si no se pudo mover, nace con el acta y se apunta aparte.
- **Lo que se le dice a la madre:** en la respuesta de su siguiente llamada al MCP, como la raya roja:
  la vieja, la nueva, las dos cuentas, el tope y cuándo se renueva. Preguntar por la vieja dice en qué
  panel sigue. Sin otra cuenta con sitio se le dice una vez que no se releva y que Claude Code seguirá
  solo al renovarse, y se reintenta a los 15 minutos. Como mucho tres relevos de una conversación en
  seis horas.
- **La cuenta agotada se queda parada en la ventana hasta su hora** (`conLasAgotadas`): el siguiente
  `open_pane` y `get_usage` la saltan aunque la lectura de cuota aún no lo diga.
- **Su rastro** (`rastros::escribir_de_cuota`) no dice «La abrió el panel…», así que la papelera no lo
  toma por una cerrada; la conversación se tira cuando se cierre la nueva con el suyo.
- **Medido:** `cargo test --lib relevo_cuota` (con la línea de verdad de la 2.1.323 y la secuencia de
  la terminal 19), `cargo test --lib uso_historia`, `pnpm bancos relevo-cuota` (rojo con la regla de
  saltar la agotada rota) y `node scripts/laboratorio/relevo-cuota-de-verdad.mjs`: una Adeorq aislada,
  una madre por el puerto y un Claude de mentira (`relevo-cuota-falso.mjs`) que se queda sin cuota.
  `ADEORQ_TRANSCRIPT=<ruta> cargo test --lib relevo_cuota::tests::un_transcript_de_verdad -- --ignored
  --nocapture` lee un transcript de verdad. **NO PROBADO:** con un Claude Code de verdad sin cuota
  relevado por Adeorq (lo de la terminal 19 fue a mano), ni con Codex, que no se releva.

## La línea de casa lleva contraseña (2026-11-03)

Hasta ese día bastaba con mandar `{"adeorq":"de-casa"}` al 3012 (o lanzar `adeorq --mcp
--de-casa`) para saltarse el escalón por cliente entero, aunque Munir los hubiera bajado todos a
«mirar»: lo podía hacer cualquier programa, o cualquier agente en «plan» desde su terminal, con
una línea (medido; encargo S1, `docs/contexto/propuesta-seguridad-local.md`).

- **La contraseña** (`clave_de_casa` en `mcp.rs`): 32 bytes del sistema en hex, inventada en
  cada arranque y solo en la memoria de la app. **No entra en el entorno de la app**: de ahí la
  heredaría cada terminal. Se le pone a mano al proceso que lanza un puente de casa
  (`con_llave_de_casa`: el `claude -p` del Capataz y del conserje, y Codex y Gemini del conserje),
  en la variable `ADEORQ_CASA`, que el puente con `--de-casa` presenta como `{"adeorq":"de-casa",
  "clave":"…"}`. Ni en una línea de órdenes ni en un archivo: cualquier programa tuyo los lee.
- **Sin ella, o con otra**, la línea no hace nada: es un cliente más, con su escalón y apuntado en
  Ajustes, sin error ni pista. La comparación no corta al primer byte distinto (`es_de_casa`).
- **Tras reiniciar Adeorq**, un puente de casa que estaba vivo se reengancha con la contraseña
  vieja (`escuchar_adeorq`), y la nueva Adeorq tiene otra: termina su turno como lo de fuera de
  Adeorq (ver la sección siguiente), que de fábrica solo ve la lista y el uso. Un conserje o un
  Capataz a media respuesta pierde leer y escribir en terminales, y la memoria, hasta su
  siguiente llamada, que ya nace con la contraseña nueva. No se queda sin
  permisos para siempre: dura lo que dure ese turno. Guardarla para que sobreviviera sería dejarla
  en un archivo.
- **Lo que NO para:** un programa que lea la memoria o el entorno de esos procesos. Quita la línea
  fácil, no a un programa malo decidido.
- **Medido:** `cargo test --lib mcp::` (`solo_es_de_casa_quien_trae_la_clave_de_este_arranque`,
  `la_clave_va_al_lanzado_y_no_al_entorno_de_la_app`,
  `el_puente_de_casa_lleva_su_clave_y_la_repite_al_reengancharse`), las líneas de órdenes del
  Capataz y del conserje (`foreman`, `conserje`), y `LAB_CLAUDE_CUENTA=<cuenta> node
  scripts/laboratorio/seguridad-local-de-verdad.mjs`: la línea sin contraseña, con una mala y
  `--de-casa` se niegan; una terminal no la hereda (`CASA=[]` desde dentro); el conserje con Codex
  y con Gemini sin sesión (no gastan) y un Capataz y un conserje de Claude de verdad (Haiku)
  entran como de casa sin quedar apuntados como cliente, y el Capataz escribe con «claude-code» en
  «mirar»; ninguna línea de órdenes ni archivo lleva la contraseña.

## Cada terminal tiene su contraseña, y los permisos van por terminal (2026-11-03)

Munir, ese día: «Las terminales de Adeorq sin preguntar, y cualquier otro programa con un clic
tuyo» y «Que fuera de Adeorq solo pueda abrir terminales y mirar, hasta que lo subas tú en
Ajustes».

- **La contraseña de cada terminal** (`pty::ClaveDePanel`): la inventa `pty_spawn`, nueva en cada
  terminal, y va en su entorno como `ADEORQ_PANE_CLAVE`, junto a `ADEORQ_PANE_ID`. Viaja en el alta
  y en la ficha de la terminal, así que con las terminales en su proceso aparte la app que vuelve
  tras una actualización la conoce (`FichaRemota.clave`). Su `Debug` pinta `***`, nunca va al front
  (`Viva` no la lleva) y no se escribe en ningún registro.
- **El puente la presenta** con su número (`{"adeorq":"panel","id":N,"clave":"…"}`), y el servidor
  solo cree el número con la contraseña de esa terminal (`panel_creible`).
- **Los permisos van por el programa que se abrió en la terminal**, leído de su comando
  (`mcp_clientes::programa_del_comando`): Claude Code puede escribir en otras terminales, los demás
  abren y miran. El nombre con que se presenta el cliente ya no decide.
- **Lo que llega sin una terminal creíble es «Fuera de Adeorq»**: su fila en Ajustes › Terminales,
  que de fábrica ve la lista y el uso, abre, y lee y cierra lo que abrió (decisión A1, 2026-11-04:
  `docs/contexto/bots.md`), y que Munir sube si quiere. Lo que no presenta contraseña pero cuelga de
  una terminal no baja con ella. Lo guardado por nombre se muda solo a su programa, quedándose con
  el menor si dos nombres caen en el mismo.
- **Abrir desde fuera nace en el modo de Ajustes, y con encargo pide un clic** (`pedir_abrir.rs`,
  `PedirAbrir.tsx`): una ventana con el texto, quién lo pide y en qué carpeta, **No / Abrir**. Con
  «No», `open_pane` contesta un error; si nadie contesta en dos minutos, otro. La carpeta no se marca
  de confianza. Las terminales de Adeorq, los puentes de casa y los encargos programados no pasan por
  ella, ni lo de fuera si se sube a «Todo».
- **Un Codex dentro de una terminal también dice quién es**: Codex no pasa su entorno a sus
  servidores MCP, y la app deja en su `config.toml` (el de `CODEX_HOME` y el de cada cuenta que tenga
  la entrada `[mcp_servers.adeorq]`) un `env_vars` con `ADEORQ_PANE_ID` y `ADEORQ_PANE_CLAVE`
  (`mcp_estable::codex_con_su_entorno`; `decisiones-2026-10-07.md`). Sin esa línea, caería en «Fuera
  de Adeorq».
- **Las claves de los agentes** (`adeorq secreto`, `docs/contexto/secretos.md`): desde una terminal
  de Adeorq, como siempre; desde fuera, la ventana pregunta antes de dar una guardada. Cada entrega
  se apunta (rastro y Ajustes › «Claves de los agentes»), sin el valor.
- **Medido:** `cargo test --lib` (`una_terminal_solo_se_cree_con_su_contrasena`, las de
  `mcp_clientes`, y `al_actualizar_no_se_despide`, que exige que la terminal que sobrevive a una
  actualización vuelva con su misma contraseña) y `node scripts/laboratorio/seguridad-local-de-verdad.mjs`
  (también con `LAB_TERMINALES_APARTE=1`), con un `claude` y un `codex` de mentira en las terminales.

## Lo que abre un agente no te quita el teclado ni para en un menú de permisos (2026-12-05)

- **No roba el teclado.** Munir, 2026-12-05: «cuando estoy escribiendo en una terminal y abre una
  sesión otra, de repente lo que estoy escribiendo se va a la que ha abierto». Una terminal que abre
  `open_pane` o el relevo de cuota nace con `quieto: true` en `addPane`: no la enfoca ni cambia de
  vista. Y al montarse, un `TerminalPane` solo coge el teclado si es la enfocada o si ninguna otra caja
  de texto lo tiene (`otraCajaTieneElTeclado` en `lib/tecleando.ts`). Una terminal que abres tú sigue
  cogiéndolo. Lo mide `scripts/laboratorio/no-roba-el-teclado.js` en la Cabina, el Chat y el Lienzo.
- **Arranca sin menú de permisos** (Munir, 30-nov: «quiero que se acepte todo automáticamente menos
  cosas de diseño»). Las columnas `arranqueDesatendido` y `entornoDesatendido` de `lib/providers.ts`
  valen solo cuando nadie mira (`desatendida`, en `lib/arranque.ts`):
  - Codex nace con `codex --approve-for-me`, que no admite `--sandbox` al lado («cannot be used
    with»);
  - Copilot nace con `copilot --allow-all` y `COPILOT_ALLOW_ALL=true`, que también se fía de la
    carpeta. Su `--assisted-approval` no vale: solo arranca sin pantalla («only supported in
    non-interactive prompt mode»).
  Lo que abres tú sigue con su `arranque` de siempre. Comprobar que una bandera existe con
  `--version` detrás NO caza ni los choques entre banderas ni el rechazo en sesión interactiva: se
  mira en una terminal de verdad (`scripts/laboratorio/juez-de-permisos.mjs codex|copilot`).
  `clientes-check.ts` fija las cuatro líneas.
- **El encargo llega aunque venga como `prompt`.** El campo es `brief`; `prompt` vale igual, y la
  respuesta nombra cualquier campo que no se leyó (`mcp/campos_open_pane.rs`). Con `prompt`, antes la
  terminal se quedaba con la caja vacía y pinta de trabajar (Orquio General, 2-dic, tres veces).
  Lo mide `scripts/laboratorio/encargo-por-prompt-de-verdad.mjs`.

## Orden de construcción

1. **`ADEORQ_PANE_ID`** en el entorno del PTY. Sin esto la suprema no puede
   dibujar una flecha desde sí misma, porque no sabe cuál es.
2. **El puente petición/respuesta** en `mcp.rs` + el comando `mcp_reply`.
3. **`open_pane`**, con el CLI como parámetro: por aquí entra el multi-proveedor.
4. **`link_panes`**, que apoya el árbol en las flechas que ya funcionan.
5. **La vuelta hacia arriba**: al terminar un hijo, una nota en el buzón del
   padre. Es lo único conceptualmente nuevo y va al final a propósito. Hecha el
   2026-11-15 como `entregar` y una línea tecleada a la madre (ver arriba).

## Riesgos anotados

- **Cuesta cuota de verdad.** Un árbol de seis retroalimentándose puede quemar la
  semana en veinte minutos. De ahí los topes.
- **La suprema lee el terminal, no la mente.** `read_pane_transcript` devuelve el
  buffer con su ruido ANSI (y en la pantalla alternativa, solo repintados: ahí
  va `read_pane_screen`); el transcript limpio lo sabe leer `sessions.rs` por
  otro lado, y a la larga es de donde debería leer.
- **No todos los CLIs hablan MCP igual.** Que la suprema pueda SER Codex o Gemini
  depende de cómo registre cada uno sus servidores, y eso se verifica CLI a CLI
  antes de prometerlo (ver la regla de verificar un CLI nuevo).
