// La caja de Claude Code 2.1.357 imitada tecla a tecla, para los bancos que teclean en
// ella (`aviso-en-caja-check`, `vuelta-arriba-vivo-check`). Lo que hace cada tecla se midió
// con el programa de verdad el 2026-12-23 (`laboratorio/aviso-rechazado-de-verdad.mjs`):
//   - un Ctrl+U borra la fila de las que se VEN donde está el cursor, no la caja; al
//     principio de una fila, la de arriba. Un Ctrl+K, lo mismo hacia delante;
//   - con más de ocho filas enseña ocho, y la raya dice cuántas tapa;
//   - un pegado de más de 800 caracteres se ve plegado, «[Pasted text #1]»;
//   - si un gancho rechaza lo enviado, lo devuelve a la caja, detrás de lo que hubiera.

export class CajaDeMentira {
  texto = "";
  cursor = 0;
  /** Lo que ha llegado al modelo. */
  enviados: string[] = [];
  /** Cada cosa que rechazó el gancho. */
  rechazados: string[] = [];
  /** Las teclas sueltas que ha recibido, tal cual. */
  teclas: string[] = [];
  intros = 0;
  trabaja = false;
  /** Se traga los Intros que le lleguen, como Codex pegados al texto. */
  sordo = 0;
  private pegados: string[] = [];

  constructor(
    public gancho: (texto: string) => boolean = () => false,
    public cols = 80,
  ) {}

  private filas(): { desde: number; hasta: number }[] {
    const ancho = this.cols - 4;
    const f = [];
    for (let i = 0; i === 0 || i < this.texto.length; i += ancho) f.push({ desde: i, hasta: Math.min(i + ancho, this.texto.length) });
    return f;
  }

  escribir(texto: string): void {
    this.texto = this.texto.slice(0, this.cursor) + texto + this.texto.slice(this.cursor);
    this.cursor += texto.length;
  }

  pegar(texto: string): void {
    if (texto.length <= 800) return this.escribir(texto);
    this.pegados.push(texto);
    this.escribir(`[Pasted text #${this.pegados.length}]`);
  }

  intro(): void {
    this.intros++;
    if (this.sordo > 0) return void this.sordo--;
    const dicho = this.texto.replace(/\[Pasted text #(\d+)\]/g, (_, n) => this.pegados[Number(n) - 1]).trim();
    if (!dicho) return;
    if (this.gancho(dicho)) return void this.rechazados.push(dicho);
    this.enviados.push(dicho);
    this.texto = "";
    this.cursor = 0;
  }

  /** Lo que llega por `pty_write`. */
  recibir(data: string): void {
    this.teclas.push(data);
    for (const c of data.replace(/\x1b\[[\d;]*[A-Z~]/g, "")) {
      const fila = this.filas().find((f) => this.cursor >= f.desde && this.cursor <= f.hasta)!;
      if (c === "\x15") {
        const desde = this.cursor > fila.desde ? fila.desde : Math.max(0, this.cursor - (this.cols - 4));
        this.texto = this.texto.slice(0, desde) + this.texto.slice(this.cursor);
        this.cursor = desde;
      } else if (c === "\x0b") {
        const hasta = this.cursor < fila.hasta ? fila.hasta : this.cursor + (this.cols - 4);
        this.texto = this.texto.slice(0, this.cursor) + this.texto.slice(hasta);
      } else if (c === "\r") this.intro();
      else if (c >= " ") this.escribir(c);
    }
  }

  pantalla(): string[] {
    const raya = "─".repeat(this.cols);
    const todas = this.filas().map((f, i) => `${i ? "  " : "❯ "}${this.texto.slice(f.desde, f.hasta)}`);
    const tapa = Math.max(0, todas.length - 8);
    return [
      ...(this.rechazados.length ? ["∷ UserPromptSubmit operation blocked by hook:", "  Aviso sin novedad.", ""] : ["✻ Worked for 4s · done 7:58"]),
      tapa ? `─── ↑ ${tapa} more ${"─".repeat(this.cols - 14)}` : raya,
      ...todas.slice(tapa),
      raya,
      `  ⏵⏵ auto mode on (shift+tab to cycle)${this.trabaja ? " · esc to interrupt" : ""}`,
    ];
  }

  /** Como una xterm, que se lee en el momento de mirarla. */
  xterm() {
    return {
      rows: 30,
      buffer: { active: { baseY: 0, getLine: (y: number) => ({ translateToString: () => this.pantalla()[y] ?? "" }) } },
    };
  }
}
