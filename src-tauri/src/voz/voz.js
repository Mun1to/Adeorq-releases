// El micrófono del móvil, a lo que quiere el modelo: 16 kHz, un canal, 16 bits.
// Lo sirve el PC en /voz.js y corre en el hilo de audio del teléfono. Manda un
// trozo cada segundo mientras se habla, y el nivel doce veces por segundo.
//
// Así da igual que el iPhone grabe en mp4 y Android en webm: no se graba ningún
// archivo. El filtro quita lo que no cabe en 16 kHz antes de tirar muestras; sin
// él, las eses vuelven como un silbido.
class Voz extends AudioWorkletProcessor {
  constructor() {
    super();
    this.salto = sampleRate / 16000;
    this.lado = Math.ceil(12 * Math.max(1, this.salto));
    this.corte = Math.min(1, 1 / this.salto) * 0.92;
    this.cola = new Float32Array(this.lado * 2);
    this.pos = this.lado;
    this.trozo = new Int16Array(16000);
    this.n = 0;
    this.suma = 0;
    this.cuantas = 0;
    this.fin = false;
    this.port.onmessage = () => {
      this.fin = true;
    };
  }
  soltar() {
    if (this.n) this.port.postMessage({ pcm: this.trozo.slice(0, this.n).buffer });
    this.n = 0;
  }
  process([entrada]) {
    if (this.fin) {
      this.soltar();
      this.port.postMessage({ fin: true });
      return false;
    }
    const x = entrada[0];
    if (!x) return true;
    for (const v of x) this.suma += v * v;
    this.cuantas += x.length;
    if (this.cuantas >= sampleRate / 12) {
      this.port.postMessage({ nivel: Math.sqrt(this.suma / this.cuantas) });
      this.suma = this.cuantas = 0;
    }
    const todo = new Float32Array(this.cola.length + x.length);
    todo.set(this.cola);
    todo.set(x, this.cola.length);
    let p = this.pos;
    for (; p + this.lado < todo.length; p += this.salto) {
      const c = Math.floor(p);
      let s = 0;
      let peso = 0;
      for (let k = c - this.lado + 1; k <= c + this.lado; k++) {
        const d = p - k;
        const a = Math.PI * d * this.corte;
        const h = (Math.abs(a) < 1e-6 ? 1 : Math.sin(a) / a) * (0.5 + 0.5 * Math.cos((Math.PI * d) / (this.lado + 1)));
        s += (todo[k] || 0) * h;
        peso += h;
      }
      this.trozo[this.n++] = Math.max(-1, Math.min(1, s / peso)) * 32767;
      if (this.n === this.trozo.length) this.soltar();
    }
    const quedan = Math.max(0, Math.floor(p) - this.lado);
    this.cola = todo.slice(quedan);
    this.pos = p - quedan;
    return true;
  }
}
registerProcessor("voz", Voz);
