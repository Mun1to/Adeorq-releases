import { useEffect, useMemo, useState } from "react";
import { listSkills, type Skill } from "../lib/pty";
import { COMMANDS, GRUPO_LABEL, GRUPOS, TOOL_LABEL, type CommandDoc, type Tool } from "../lib/commands";
import { useT } from "../lib/i18n";

interface Props {
  /** Sends the command to the focused pane; null when there is none. */
  onUse: ((cmd: string) => void) | null;
}

const TOOLS: Array<Tool | "todos"> = ["todos", "claude", "agy", "skill"];

export default function CommandsView({ onUse }: Props) {
  const { lang, t } = useT();
  const [q, setQ] = useState("");
  const [tool, setTool] = useState<Tool | "todos">("todos");
  const [skills, setSkills] = useState<Skill[]>([]);
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    listSkills().then(setSkills).catch(() => {});
  }, []);

  // Munir's own skills belong in the same list: they are commands too.
  const all: CommandDoc[] = useMemo(
    () => [
      ...COMMANDS,
      ...skills.map((s) => ({
        cmd: s.invocation,
        tool: "skill" as Tool,
        es: s.description,
        en: s.description,
        tags: s.name,
      })),
    ],
    [skills],
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((c) => {
      if (tool !== "todos" && c.tool !== tool) return false;
      if (!needle) return true;
      return (
        c.cmd.toLowerCase().includes(needle) ||
        c.es.toLowerCase().includes(needle) ||
        c.en.toLowerCase().includes(needle) ||
        (c.tags ?? "").toLowerCase().includes(needle)
      );
    });
  }, [all, q, tool, ]);

  const use = (cmd: string) => {
    if (!onUse) return;
    onUse(cmd);
    setSent(cmd);
    window.setTimeout(() => setSent(null), 1600);
  };

  /* Una tarjeta: su nombre arriba y sus comandos como líneas. Se llama como
     función y no como componente, para que no se remonte en cada render. */
  const tarjeta = (clave: string, titulo: string, lista: CommandDoc[], cuenta: boolean) =>
    lista.length ? (
      <section key={clave} className="cmd-section">
        <h2 className="cmd-section-title">
          {titulo}
          {cuenta && <span className="cmd-section-count">{lista.length}</span>}
        </h2>
        <div className="cmd-grid">
          {lista.map((c) => (
            <button
              key={`${c.tool}-${c.cmd}`}
              className="cmd-card"
              data-tool={c.tool}
              data-sent={sent === c.cmd}
              disabled={!onUse}
              onClick={() => use(c.cmd)}
            >
              <code className="cmd-name">{c.cmd}</code>
              <span className="cmd-desc">{lang === "en" ? c.en : c.es}</span>
            </button>
          ))}
        </div>
      </section>
    ) : null;
  const buscando = q.trim() !== "";

  return (
    <div className="panel commands">
      <header className="panel-hero">
        {/* Cómo se mandan, en el globo del título y no en una frase debajo,
            como las teclas de Decisiones («La mezcla», 2026-11-29). */}
        <h1
          data-tip={
            onUse
              ? t("Clic en un comando y se escribe en la terminal activa (tú le das Enter).")
              : t("Abre una terminal en la Cabina y podrás mandarlos con un clic.")
          }
        >
          {t("Comandos")}
        </h1>
      </header>

      <div className="cmd-bar">
        <input
          className="finder cmd-search"
          placeholder={t("Buscar: contexto, cuota, deshacer, seguridad…")}
          value={q}
          autoFocus
          onChange={(e) => setQ(e.currentTarget.value)}
        />
        <div className="chip-row">
          {TOOLS.map((tl) => (
            <button
              key={tl}
              className="choice"
              data-on={tool === tl}
              onClick={() => setTool(tl)}
            >
              {tl === "todos" ? t("Todos") : TOOL_LABEL[tl][lang]}
            </button>
          ))}
        </div>
      </div>

      <div className="cmd-sections">
        {(["claude", "agy", "skill"] as Tool[]).map((tl) => {
          const group = shown.filter((c) => c.tool === tl);
          // Con la lista de Claude entera, una tarjeta por grupo de uso
          // (`grupo` en `lib/commands.ts`); buscando, los que encajan juntos.
          if (tl === "claude" && !buscando) {
            return GRUPOS.map((g) =>
              tarjeta(`claude-${g}`, GRUPO_LABEL[g][lang], group.filter((c) => c.grupo === g), false),
            );
          }
          return tarjeta(tl, TOOL_LABEL[tl][lang], group, true);
        })}
        {shown.length === 0 && (
          <p className="card-hint">{t("Nada con ese nombre. Prueba con otra palabra.")}</p>
        )}
      </div>
    </div>
  );
}
