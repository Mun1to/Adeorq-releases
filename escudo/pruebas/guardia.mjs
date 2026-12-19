// No test may open a window on Munir's screen.
//
// Claude Code and Codex load the INSTALLED shield from C:\Program Files and C:\ProgramData whatever the test
// gives them (they find it through Windows, and that is the point of it). So a test that starts one of them
// and asks for a protected write goes to two shields at once: the copy, with its fake Adeorq, and the real
// one, with the real Adeorq on 3012. On 2026-12-12 that cost Munir seven PIN windows in fifteen minutes.
//
// With the real shield installed those tests do not run, and say so. There is no flag to force them: they
// belong on a machine without the shield. Gemini is different: it takes its system file from
// GEMINI_CLI_SYSTEM_SETTINGS_PATH, so a test can hand it only the copy.
import fs from "node:fs";
import path from "node:path";

const DE_VERDAD = {
  claude: path.join(process.env.ProgramFiles ?? "C:\\Program Files", "ClaudeCode", "managed-settings.json"),
  codex: path.join(process.env.ProgramData ?? "C:\\ProgramData", "OpenAI", "Codex", "requirements.toml"),
};

/** Whether this CLI would load a shield that is not the test's. A file that cannot be read counts as one. */
export function escudoDeVerdad(cli) {
  const f = DE_VERDAD[cli];
  if (!f || !fs.existsSync(f)) return false;
  try {
    return /adeorq[ -]escudo/i.test(fs.readFileSync(f, "utf8"));
  } catch {
    return true;
  }
}

/** Says what is skipped and why. True when it has to be skipped. */
export function seSalta(cli, que) {
  if (!escudoDeVerdad(cli)) return false;
  console.log(`SALTADA ${que}: aquí está instalado el escudo de verdad (${DE_VERDAD[cli]}) y ${cli} lo carga siempre, así que saldrían ventanas con PIN en la pantalla. NO PROBADO en esta vuelta.`);
  return true;
}

/** At the end: did the installed shield hear of this test's folder? Any line there is a leak. */
export function fugas(carpeta) {
  const registro = path.join(process.env.LOCALAPPDATA ?? "", "Adeorq", "escudo", "registro.jsonl");
  const marca = path.basename(carpeta).toLowerCase();
  try {
    return fs.readFileSync(registro, "utf8").split("\n").filter((l) => l.toLowerCase().includes(marca));
  } catch {
    return [];
  }
}
