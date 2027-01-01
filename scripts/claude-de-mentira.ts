// Un Claude Code 2.1.358 a pantalla completa con un diálogo delante, imitado tecla a
// tecla, para probar que lo que se contesta desde el móvil le llega. Todo lo que hace se
// midió con el programa de verdad el 2027-01-01 (un ConPTY y una API de mentira):
//
//   - con 9 filas el permiso solo enseña la opción del cursor («❯ 1. Yes») y «↑ 7 more
//     lines»; con 10, también la siguiente, con una flecha («↓ 2. …»); con 12, todas;
//   - un número elige sin Intro; las flechas mueven el cursor y no dan la vuelta;
//   - con algo en su caja no deja contestar («Send or clear your message to answer ·
//     ctrl+s to stash») y el número se escribe detrás. Ctrl+S lo aparta;
//   - lo que se manda con un permiso delante va a la cola y el permiso se queda. Un
//     momento después («You can answer in a moment», unos 0,7 s) se puede contestar; antes,
//     el número cae en la caja;
//   - con una pregunta suya delante (AskUserQuestion), lo pegado y su Intro la CONTESTAN;
//   - Tab abre la opción del cursor para enmendarla, y un número se escribe dentro;
//   - agrandarle la terminal le hace pintar el diálogo entero, y al volver queda igual.
//
// Hace también de xterm (`rows`, `buffer`, `resize`), lo justo para `lib/terminales.ts`.

/** Es otro proceso: que la ventana frene los suyos no le toca. */
const suReloj = setTimeout;

export interface DialogoFalso {
  clase: "permiso" | "pregunta";
  /** Lo que va de la raya a la pregunta, sin recortar. «$ …» es la orden, que se parte al
   *  ancho como él: con su «│», y una palabra que no cabe ni sola, por dentro. */
  encima: string[];
  pregunta: string;
  /** Cada opción, con las filas que ocupa debajo. */
  opciones: string[][];
}

export const MOMENTO_MS = 700;
const ABRE = "\x1b[200~";
const CIERRA = "\x1b[201~";

/** El permiso del vídeo de Munir, con una orden inventada. */
export const PERMISO_DEL_VIDEO: DialogoFalso = {
  clase: "permiso",
  encima: [
    " Bash command",
    " Sube el botón nuevo a su panel privado",
    "╌╌╌",
    "$ cd ./panel-privado && git status --short && git log --oneline -3 && git push origin HEAD:refs/heads/feat/el-boton-nuevo-del-panel 2>&1 | tail -4 && echo \"subido el botón nuevo\"",
    "╌╌╌",
    " │ This command changes directory before running a version-control command, which can pick up untrusted hooks or",
    " │ repository configuration from the target directory. Approve only if you trust it.",
    " Rule Bash(git push:*) from project local settings overrides auto mode.",
    " /permissions to let auto mode decide",
    "",
  ],
  pregunta: " Do you want to proceed?",
  opciones: [["Yes"], ["No"]],
};

export const PERMISO_DE_CUATRO: DialogoFalso = {
  clase: "permiso",
  encima: [" Bash command", " Crea una carpeta", "", "╌╌╌", " mkdir nueva && echo hecho", "╌╌╌", ""],
  pregunta: " Do you want to proceed?",
  opciones: [
    ["Yes"],
    ["Yes, and always allow access to", "      C:\\proyectos\\una-carpeta-de-nombre-largo\\con-otra-dentro-también-larga\\la-demo-nueva from this", "      project"],
    ["Yes, and switch to auto mode · auto mode handles these prompts for you"],
    ["No"],
  ],
};

export const PREGUNTA_DE_COLOR: DialogoFalso = {
  clase: "pregunta",
  encima: ["  Ask · Color", ""],
  pregunta: "  ¿Qué color le ponemos al botón de enviar?",
  opciones: [
    ["Azul", "       El de siempre"],
    ["Verde", "       Como el de Mac"],
    ["Naranja", "       Para que se vea más"],
    ["Type something else"],
  ],
};

/** Una fila con sus celdas, todas del color de siempre. */
/** Una orden, partida al ancho de la terminal como la parte Claude Code. */
function partida(orden: string, cols: number): string[] {
  const ancho = cols - 4;
  const filas = [""];
  for (const trozo of orden.match(/\s*\S+/g) ?? []) {
    let resto = trozo;
    if (filas[filas.length - 1].length + resto.length > ancho) {
      if (resto.length > ancho) {
        const cabe = ancho - filas[filas.length - 1].length;
        filas[filas.length - 1] += resto.slice(0, cabe);
        resto = resto.slice(cabe);
      }
      if (resto) filas.push("");
    }
    filas[filas.length - 1] += resto;
  }
  return filas.map((f) => ` │ ${f}`);
}

const linea = (texto: string) => {
  const letras = [...texto];
  const celda = (x: number) => ({
    getChars: () => letras[x] ?? "", getWidth: () => 1, isDim: () => 0, isBold: () => 0,
    isFgRGB: () => false, isFgPalette: () => false, getFgColor: () => 0,
  });
  return { translateToString: () => texto.trimEnd(), isWrapped: false, length: letras.length, getCell: celda };
};

export class ClaudeDeMentira {
  /** Lo que se ha elegido, por su número, y lo escrito en la enmienda o en la tuya. */
  elegidas: { n: number; texto: string; de: DialogoFalso }[] = [];
  /** Lo que acabó en la cola como mensaje. */
  mensajes: string[] = [];
  /** Cada escritura que le ha llegado, tal cual. */
  recibido: string[] = [];
  apartado = "";
  /** Lo dice en una línea a la derecha, entre el aviso y su caja, mientras no se puede contestar. */
  recienApartado = false;
  caja = "";
  cursor = 1;
  /** La opción del cursor, abierta para escribir en ella. */
  abierta = false;
  dentro = "";
  /** Se traga los números que le lleguen, sin hacer nada. */
  sordo = false;
  /** El próximo número cae en la caja, como si «en un momento» acabara de empezar. */
  cae = false;
  /** El de `/tui default`: sin pantalla alternativa, lo que no cabe se va a su historial. */
  clasico = false;
  /** Subido con la rueda, y agrandarlo no lo baja. */
  subido = false;
  /** Veces que se le ha cambiado el tamaño. */
  tamanos: string[] = [];
  cola: DialogoFalso[];
  cols: number;
  rows: number;
  private momento = 0;
  private filasPty: number;
  private colsPty: number;

  constructor(cola: DialogoFalso[], cols = 120, rows = 9) {
    this.cola = cola;
    this.cols = cols;
    this.rows = rows;
    this.filasPty = rows;
    this.colsPty = cols;
  }

  // ── De xterm ──
  options = {};
  resize(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
  }
  get buffer() {
    if (this.clasico) {
      const alto = this.filasPty;
      this.filasPty = 300;
      const todas = this.pintar();
      this.filasPty = alto;
      while (todas.length && !todas[0]) todas.shift();
      const baseY = Math.max(0, todas.length - this.rows);
      const normal = {
        type: "normal" as const, baseY, viewportY: baseY, cursorY: 0, length: baseY + this.rows,
        getNullCell: () => null, getLine: (y: number) => (y < baseY + this.rows ? linea(todas[y] ?? "") : undefined),
      };
      return { normal, alternate: { length: this.rows, baseY: 0 }, active: normal };
    }
    const filas = this.pintar();
    return {
      normal: { length: 0, baseY: 0 },
      alternate: { length: this.rows, baseY: 0 },
      active: {
        type: "alternate" as const, baseY: 0, viewportY: 0, cursorY: 0, length: this.rows,
        getNullCell: () => null,
        getLine: (y: number) => (y < this.rows ? linea(filas[y] ?? "") : undefined),
      },
    };
  }

  // ── Del PTY ──
  /** El tamaño llega por su lado y el programa repinta un poco después. */
  async tamano(cols: number, rows: number): Promise<void> {
    this.tamanos.push(`${cols}x${rows}`);
    await new Promise((r) => suReloj(r, 25));
    this.colsPty = cols;
    this.filasPty = rows;
  }
  get tamanoPty(): string {
    return `${this.colsPty}x${this.filasPty}`;
  }

  escribir(datos: string): void {
    this.recibido.push(datos);
    let resto = datos;
    while (resto) {
      if (resto.startsWith(ABRE)) {
        const fin = resto.indexOf(CIERRA);
        this.pegar(resto.slice(ABRE.length, fin));
        resto = resto.slice(fin + CIERRA.length);
        continue;
      }
      const m = /^(\x1b\[[0-9;]*[A-Za-z~]|[\s\S])/u.exec(resto);
      const tecla = m ? m[0] : resto[0];
      this.pulsar(tecla);
      resto = resto.slice(tecla.length);
    }
  }

  /** Como `mandar_texto` (pty.rs): un número suelto es una tecla; un texto, pegado y su Intro. */
  mandar(texto: string): void {
    if (/^[1-9]$/.test(texto)) return this.escribir(texto);
    this.escribir(`${ABRE}${texto}${CIERRA}`);
    this.escribir("\r");
  }

  private get dialogo(): DialogoFalso | undefined {
    return this.cola[0];
  }
  private get enUnMomento(): boolean {
    return Date.now() < this.momento;
  }
  private esLaTuya(n: number): boolean {
    return /^Type something/.test(this.dialogo?.opciones[n - 1]?.[0] ?? "");
  }
  private elegir(n: number, texto = ""): void {
    const de = this.cola.shift();
    if (!de) return;
    this.elegidas.push({ n, texto, de });
    this.cursor = 1;
    this.abierta = false;
    this.dentro = "";
  }
  private pegar(texto: string): void {
    if (this.abierta) this.dentro += texto;
    // Delante de una pregunta, lo pegado es ya su respuesta (medido: la contestó por error).
    else if (this.dialogo?.clase === "pregunta") { this.abierta = true; this.cursor = this.dialogo.opciones.length; this.dentro = texto; }
    else this.caja += texto;
  }
  private pulsar(t: string): void {
    const d = this.dialogo;
    if (t === "\r") {
      if (this.caja) {
        this.recienApartado = false;
        this.mensajes.push(this.caja);
        this.caja = "";
        this.momento = Date.now() + MOMENTO_MS;
      } else if (d && !this.enUnMomento) this.elegir(this.cursor, this.dentro);
      return;
    }
    if (t === "\x13") {
      if (this.caja) { this.apartado = this.caja; this.caja = ""; this.momento = Date.now() + MOMENTO_MS; this.recienApartado = true; }
      return;
    }
    if (t === "\x7f") {
      if (this.caja) { this.caja = this.caja.slice(0, -1); if (!this.caja) this.momento = Date.now() + MOMENTO_MS; }
      else this.dentro = this.dentro.slice(0, -1);
      return;
    }
    if (t === "\x15") { if (this.abierta) this.dentro = ""; else this.caja = ""; return; }
    if (t === "\t" || t === "\x1b[Z") { if (d?.clase === "permiso" && !this.caja) this.abierta = true; return; }
    if (t === "\x1b[A" || t === "\x1b[B") {
      if (!d || this.caja || this.enUnMomento) return;
      this.cursor = Math.max(1, Math.min(d.opciones.length, this.cursor + (t === "\x1b[B" ? 1 : -1)));
      this.abierta = this.esLaTuya(this.cursor);
      this.dentro = "";
      return;
    }
    if (t < " " || t.startsWith("\x1b")) return;
    if (!d || this.caja || this.enUnMomento || this.cae) {
      this.cae = false;
      this.caja += t;
      return;
    }
    if (this.abierta) { this.dentro += t; return; }
    const n = Number(t);
    if (!(n >= 1 && n <= d.opciones.length)) { this.caja += t; return; }
    if (this.sordo) return;
    if (this.esLaTuya(n)) { this.cursor = n; this.abierta = true; return; }
    this.elegir(n);
  }

  pintar(): string[] {
    const filas = this.filasPty;
    const raya = "─".repeat(this.colsPty);
    const puntos = "╌".repeat(this.colsPty);
    const d = this.dialogo;
    if (d && this.subido) return [...Array.from({ length: filas - 1 }, () => ""), "● Subo el botón.          Waiting for your answer (ctrl+end) ↓ "];
    const historia = ["❯ sube el botón", "", "● Subo el botón nuevo del panel.", ""];
    if (!d) return this.alFinal([...historia, "* Gitifying… (3s · ↓ 5 tokens)", "", raya, `❯ ${this.caja}`, raya], filas);
    const encima = [raya, ...d.encima.flatMap((f) => (f === "╌╌╌" ? [puntos] : f.startsWith("$ ") ? partida(f.slice(2), this.colsPty) : [f])), d.pregunta];
    const sangria = d.clase === "pregunta" ? "  " : " ";
    const opcion = (i: number, marca: string): string[] => {
      const [texto, ...debajo] = d.opciones[i];
      const suya = i + 1 === this.cursor && this.abierta;
      const dicho = !suya ? texto
        : d.clase === "pregunta" ? this.dentro || texto
        : this.dentro ? `${texto}, ${this.dentro}` : `${texto}, and tell Claude what to do next`;
      return [`${sangria}${marca} ${i + 1}. ${dicho}`, ...debajo];
    };
    const conCaja = this.caja !== "" || this.enUnMomento;
    if (conCaja) {
      const aviso = `  ${this.caja ? "Send or clear your message to answer · ctrl+s to stash" : "You can answer in a moment"}`;
      const nota = !this.caja && this.recienApartado ? "draft stashed".padStart(this.colsPty - 2) : "";
      const caja = [nota, raya, `❯ ${this.caja || "Press up to edit queued messages"}`, raya];
      const todas = d.opciones.flatMap((_, i) => opcion(i, " "));
      const entero = [...encima, ...todas, "", aviso, ...caja];
      if (entero.length <= filas) return this.alFinal([...historia, ...entero, "  ⏵⏵ auto mode on (shift+tab to cycle)"], filas);
      const caben = Math.max(1, filas - caja.length - 2);
      const cuerpo = [...encima, ...todas];
      return [...cuerpo.slice(0, caben), ` ↓ ${cuerpo.length - caben} more lines `, aviso, ...caja];
    }
    const pie = d.clase === "pregunta"
      ? `  ↑/↓ to navigate · enter to ${this.abierta ? "submit · ctrl+g to edit in Notepad" : "select"} · esc to cancel`
      : ` ${this.abierta ? "" : "tab to amend · "}ctrl+x r to report unwanted prompt · esc to cancel`;
    const todas = d.opciones.flatMap((_, i) => opcion(i, i + 1 === this.cursor ? "❯" : " "));
    const entero = [...encima, ...todas, "", pie];
    if (entero.length <= filas) return this.alFinal([...historia, ...entero], filas);
    const suya = opcion(this.cursor - 1, "❯");
    if (d.clase === "pregunta") {
      const cola = [`  +${d.opciones.length - 1} more options`, pie];
      return this.alFinal([...encima, ...suya, ...cola], filas);
    }
    const vistas = filas >= 12 ? todas : filas >= 10 && this.cursor < d.opciones.length ? [...suya, ...opcion(this.cursor, "↓")] : suya;
    const quedan = Math.max(0, filas - vistas.length - 2);
    const tapadas = encima.length - quedan;
    return [...encima.slice(tapadas), ...vistas, ` ↑ ${tapadas} more lines `, pie];
  }
  private alFinal(filas: string[], alto: number): string[] {
    return filas.length >= alto ? filas.slice(-alto) : [...Array<string>(alto - filas.length).fill(""), ...filas];
  }
}
