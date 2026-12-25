/**
 * /app-de-escritorio-o-terminal y /en/desktop-app-or-terminal: qué cambia entre usar
 * Claude Code o Codex desde su app de escritorio y desde la terminal.
 *
 * Munir, 2026-12-20: «pongamos la diferencia entre la app desktop de claude o de codex
 * etc a diferencia de usarlo en una terminal bien explicado las diferencias sus pros y
 * contras». En una página aparte y no en la portada: el 2026-11-24 quitó de la portada
 * el bloque «¿Y la app de escritorio de Claude?» («nadie se lo va a leer, es aburrido»).
 * Por lo mismo, corta: la tabla manda y cada lista se queda en lo que la tabla no dice.
 *
 * Adeorq lleva su «Lo malo» como las otras dos: una página que solo gana no se cree.
 *
 * Los datos de las apps salen de sus fuentes oficiales, comprobadas el 20 de diciembre de
 * 2026; la ficha con cada fuente y lo que NO se puede decir está en
 * docs/fichas/app-de-escritorio-o-terminal.md. Caducan cada mes: antes de tocar esta
 * página se vuelven a leer. Lo de Adeorq sale de la guía (docs/GUIA.md),
 * docs/contexto/archivos.md y la comparativa (sin agentes en la nube).
 */
import { figura, lista, parrafos, seccion, tablaFichas } from './armazon.mjs'
import { CLIENTES } from './claude-code-codex-gemini.mjs'

const enlace = (href, texto) => `<a href="${href}" rel="noopener">${texto}</a>`
const sub = (texto) => `      <h3>${texto}</h3>`

const CLAUDE = 'https://code.claude.com/docs/en'
const F = {
  claudeApp: `${CLAUDE}/desktop`,
  claudeComparar: `${CLAUDE}/desktop#feature-comparison`,
  claudeFalta: `${CLAUDE}/desktop#whats-not-available-in-desktop`,
  claudeDesdeCli: `${CLAUDE}/desktop#coming-from-the-cli`,
  claudeConfig: `${CLAUDE}/desktop#shared-configuration`,
  claudeVersion: `${CLAUDE}/desktop#claude-code-version-in-the-code-tab`,
  claudeLinux: `${CLAUDE}/desktop-linux`,
  claudeSetup: `${CLAUDE}/setup`,
  claudeLimite: 'https://support.claude.com/en/articles/11145838-using-claude-code-with-your-pro-or-max-plan',
  codexNovedades: 'https://learn.chatgpt.com/docs/whats-new',
  codexModos: 'https://learn.chatgpt.com/docs/environments/modes',
  codexConfig: 'https://learn.chatgpt.com/guides/best-practices',
  codexPrecios: 'https://learn.chatgpt.com/docs/pricing',
  codexExec: 'https://learn.chatgpt.com/docs/non-interactive-mode',
  codexRemoto: 'https://learn.chatgpt.com/docs/remote-connections',
  copilotApp: 'https://docs.github.com/en/copilot/concepts/copilot-surfaces/github-copilot-app',
  copilotCli: 'https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli',
  gemini: 'https://github.com/google-gemini/gemini-cli',
  antigravity: 'https://antigravity.google/download/',
}

const ES = {
  titulo: 'Claude Code y Codex: ¿app de escritorio o terminal? · Adeorq',
  descripcion:
    'Qué cambia entre usar Claude Code o Codex desde su app de escritorio y desde la terminal: lo bueno y lo malo de cada forma, con datos de sus fuentes oficiales.',
  miga: 'App de escritorio o terminal',
  h1: '¿App de escritorio o terminal?',
  entrada:
    'Claude Code y Codex se usan desde su app de escritorio o desde la terminal. <b>El agente es el mismo</b>; cambia lo que lo rodea. Aquí va lo bueno y lo malo de cada forma, con fuentes oficiales.',
  indice: [
    ['lo-mismo', 'Lo que no cambia'],
    ['frente-a-frente', 'Frente a frente'],
    ['la-app', 'La app de escritorio'],
    ['la-terminal', 'La terminal'],
    ['con-adeorq', 'La terminal, con Adeorq'],
    ['cual', 'Cuál te conviene'],
    ['fuentes', 'De dónde salen los datos'],
  ],
  secciones: {
    'lo-mismo': [
      'Lo que no cambia',
      () =>
        lista([
          `<b>El agente:</b> Anthropic dice que su app ${enlace(F.claudeDesdeCli, 'corre el mismo motor')} que Claude Code en la terminal, y GitHub, que la suya ${enlace(F.copilotApp, 'está construida sobre Copilot CLI')}.`,
          `<b>Tu configuración:</b> en Claude, tu <code>CLAUDE.md</code>, tus servidores MCP y tus skills ${enlace(F.claudeConfig, 'valen en las dos')}; en Codex, la app y el CLI ${enlace(F.codexConfig, 'leen la misma')}.`,
          '<b>No hay que elegir:</b> puedes tener las dos abiertas en el mismo proyecto.',
        ]),
    ],
    'frente-a-frente': [
      'Frente a frente',
      () =>
        tablaFichas(
          ['', 'App de escritorio', 'Terminal', 'Terminal en Adeorq'],
          [
            ['Para empezar', 'Instalas, entras y escribes, sin comandos.', 'Instalas el CLI con un comando y escribes <code>claude</code> o <code>codex</code>.', 'Eliges proyecto y cliente con un clic; si falta el CLI, lo instala.'],
            ['Varias sesiones', 'En la barra lateral o lado a lado, cada una en su copia del repositorio si quieres.', 'Una terminal por sesión, y las ordenas tú.', 'Todas en un mosaico o en un lienzo, cada una con su proyecto.'],
            ['Otras marcas', 'Solo la suya.', 'Las que instales, cada una en su terminal.', `${CLIENTES.length} clientes en la misma ventana.`],
            ['Ver los cambios', 'Línea a línea, con comentarios para el agente.', 'En texto, en la terminal, o en tu editor.', 'Qué archivos tocó y cuántas líneas; en Modo Espejo, línea a línea con notas.'],
            ['Con el PC apagado', 'Claude y Codex tienen sesiones en la nube.', 'Se para.', 'Se para: Adeorq no tiene nube.'],
            ['Guiones y CI', 'La de Claude es «solo interactiva».', '<code>claude -p</code>, <code>codex exec</code>, <code>copilot -p</code>.', 'No es para eso: tus guiones siguen en la terminal o en tu CI.'],
            ['Sistemas', 'La de Claude: macOS, Windows y Linux en beta, solo Ubuntu y Debian.', 'El CLI de Claude, también en Fedora, RHEL y Alpine.', 'Windows, Linux y Mac con Apple Silicon.'],
          ],
        ),
    ],
    'la-app': [
      'La app de escritorio',
      () =>
        [
          parrafos(
            `Claude Code está en la pestaña Code de ${enlace(F.claudeApp, 'la app de Claude')}. Codex vive desde julio de 2026 ${enlace(F.codexNovedades, 'dentro de la app de ChatGPT')}. Copilot y Antigravity también tienen la suya.`,
          ),
          sub('Lo bueno'),
          lista([
            `<b>Otra máquina, por SSH:</b> la sesión corre en tu servidor y la llevas desde la app (${enlace(F.claudeApp, 'Claude')} y ${enlace(F.codexRemoto, 'Codex')}).`,
            '<b>Lo de alrededor, con botones:</b> tareas programadas, servidores MCP sin editar archivos y, en la de Claude, PDF además de imágenes.',
          ]),
          sub('Lo malo'),
          lista([
            `<b>Le faltan funciones:</b> en Claude, los equipos de agentes y Code Mode ${enlace(F.claudeFalta, 'solo están en el CLI')}.`,
            `<b>Otra versión:</b> la de Claude ${enlace(F.claudeVersion, 'lleva su propia copia de Claude Code')}, que puede no coincidir con tu <code>claude</code>.`,
          ]),
        ].join('\n'),
    ],
    'la-terminal': [
      'La terminal',
      () =>
        [
          sub('Lo bueno'),
          lista([
            '<b>El CLI entero:</b> todas sus órdenes y sus modos, también los que la app no tiene.',
            '<b>Cualquier marca:</b> Claude Code, Codex, Copilot, Antigravity y los demás.',
          ]),
          sub('Lo malo'),
          lista([
            '<b>Muchas terminales que mirar:</b> con cuatro abiertas, vas de una a otra para ver quién acabó o quién te pregunta.',
            `<b>El móvil, aparte:</b> en Codex, seguir desde el móvil ${enlace(F.codexRemoto, 'solo se configura desde la app')}.`,
          ]),
        ].join('\n'),
    ],
    'con-adeorq': [
      'La terminal, con Adeorq',
      (lang) =>
        [
          parrafos(
            'Adeorq es una app de escritorio, pero <b>no envuelve al agente</b>: dentro corre la terminal de verdad, con el CLI que instalaste.',
          ),
          sub('Lo bueno'),
          lista([
            '<b>Te enteras sin mirar:</b> la terminal se enciende al acabar, y Adeo te avisa si una te pregunta.',
            '<b>Desde el móvil,</b> por Tailscale: escribes en tus terminales y te llegan los avisos.',
            '<b>Encargos programados:</b> abre una sesión sola a la hora que digas.',
          ]),
          sub('Lo malo'),
          lista([
            '<b>Sin nube:</b> el móvil solo llega con el PC encendido.',
            '<b>Los cambios línea a línea, solo en Modo Espejo,</b> que se elige al abrir la terminal.',
            '<b>En Mac, solo con Apple Silicon,</b> y Windows avisa al instalar: el instalador aún no lleva certificado de editor.',
          ]),
          figura(
            lang,
            'cockpit',
            'La Cabina de Adeorq con Claude Code y Codex en cuatro terminales, y una pregunta de permiso con botones',
            'Claude Code y Codex en la misma ventana. Abajo a la izquierda, Claude pide permiso y la pregunta sale con botones.',
          ),
        ].join('\n'),
    ],
    cual: [
      'Cuál te conviene',
      () =>
        lista([
          '<b>Usas una sola marca y prefieres botones a comandos:</b> su app de escritorio, que es la opción oficial.',
          '<b>Quieres que siga con el PC apagado:</b> su app, con sesiones en la nube.',
          '<b>Automatizas con guiones o CI:</b> la terminal.',
          '<b>Trabajas con varias marcas a la vez:</b> la terminal, en Adeorq, que las junta en una ventana.',
        ]),
    ],
    fuentes: [
      'De dónde salen los datos',
      () =>
        parrafos(
          `<span class="doc-fuentes">Comprobado el 20 de diciembre de 2026 en las fuentes oficiales de cada una. Claude: ${enlace(F.claudeApp, 'la app')}, ${enlace(F.claudeComparar, 'su comparación con el CLI')}, ${enlace(F.claudeConfig, 'la configuración compartida')}, ${enlace(F.claudeLinux, 'Linux')}, ${enlace(F.claudeSetup, 'instalación')} y ${enlace(F.claudeLimite, 'límites')}. Codex: ${enlace(F.codexNovedades, 'novedades')}, ${enlace(F.codexModos, 'modos')}, ${enlace(F.codexConfig, 'buenas prácticas')}, ${enlace(F.codexPrecios, 'precios')}, ${enlace(F.codexExec, 'modo sin interfaz')} y ${enlace(F.codexRemoto, 'conexiones remotas')}. Copilot: ${enlace(F.copilotApp, 'la app')} y ${enlace(F.copilotCli, 'el CLI')}. Gemini y Antigravity: ${enlace(F.gemini, 'Gemini CLI')} y ${enlace(F.antigravity, 'descargas de Antigravity')}. Estas apps cambian cada mes: si algo ya no es así, ${enlace('https://github.com/Mun1to/Adeorq-releases/issues', 'avísanos')} y se corrige.</span>`,
        ),
    ],
  },
  preguntas: [
    {
      q: '¿La app de escritorio gasta menos cuota que la terminal?',
      a: 'Ningún fabricante lo dice. Anthropic cuenta Claude y Claude Code contra el mismo límite, y en Codex los mensajes locales y los de la nube salen de la misma bolsa del plan.',
    },
    {
      q: '¿Y Gemini y Copilot?',
      a: 'Copilot tiene CLI y app de escritorio, construida sobre ese CLI. Desde el 18 de junio de 2026, el plan gratis y los de Google AI Pro y Ultra usan Antigravity, que tiene app y CLI (<code>agy</code>). Adeorq abre los tres, cada uno en su terminal.',
    },
    {
      q: '¿Adeorq incluye Claude Code o Codex?',
      a: 'No. Usa los que ya tienes instalados y la sesión que ya tienes iniciada, y lo que gastes va contra tu cuenta. Adeorq no está afiliado a Anthropic ni a OpenAI.',
    },
  ],
  cierre: 'Gratis y sin cuenta. Si ya usas Claude Code o Codex en la terminal, en dos minutos los tienes juntos en una ventana.',
}

const EN = {
  titulo: 'Claude Code and Codex: desktop app or terminal? · Adeorq',
  descripcion:
    'What changes between using Claude Code or Codex from their desktop app and from the terminal: the good and the bad of each, with data from their official sources.',
  miga: 'Desktop app or terminal',
  h1: 'Desktop app or terminal?',
  entrada:
    'Claude Code and Codex run from their desktop app or from the terminal. <b>The agent is the same</b>; what surrounds it changes. Here is the good and the bad of each, with official sources.',
  indice: [
    ['lo-mismo', 'What stays the same'],
    ['frente-a-frente', 'Side by side'],
    ['la-app', 'The desktop app'],
    ['la-terminal', 'The terminal'],
    ['con-adeorq', 'The terminal, with Adeorq'],
    ['cual', 'Which one suits you'],
    ['fuentes', 'Where the data comes from'],
  ],
  secciones: {
    'lo-mismo': [
      'What stays the same',
      () =>
        lista([
          `<b>The agent:</b> Anthropic says its app ${enlace(F.claudeDesdeCli, 'runs the same engine')} as Claude Code in the terminal, and GitHub says its own ${enlace(F.copilotApp, 'is built on Copilot CLI')}.`,
          `<b>Your configuration:</b> in Claude, your <code>CLAUDE.md</code>, MCP servers and skills ${enlace(F.claudeConfig, 'work in both')}; in Codex, the app and the CLI ${enlace(F.codexConfig, 'read the same one')}.`,
          '<b>You do not have to choose:</b> you can keep both open on the same project.',
        ]),
    ],
    'frente-a-frente': [
      'Side by side',
      () =>
        tablaFichas(
          ['', 'Desktop app', 'Terminal', 'Terminal in Adeorq'],
          [
            ['Getting started', 'You install, sign in and type, no commands.', 'You install the CLI with one command and type <code>claude</code> or <code>codex</code>.', 'You pick project and client with one click; if the CLI is missing, it installs it.'],
            ['Several sessions', 'In the sidebar or side by side, each in its own copy of the repository if you want.', 'One terminal per session, and you arrange them.', 'All of them in a grid or on a canvas, each with its project.'],
            ['Other brands', 'Only its own.', 'Whichever you install, each in its own terminal.', `${CLIENTES.length} clients in the same window.`],
            ['Seeing the changes', 'Line by line, with comments for the agent.', 'As text, in the terminal, or in your editor.', 'Which files it touched and how many lines; in Mirror Mode, line by line with notes.'],
            ['With the PC off', 'Claude and Codex have cloud sessions.', 'It stops.', 'It stops: Adeorq has no cloud.'],
            ['Scripts and CI', 'Claude’s is “interactive only”.', '<code>claude -p</code>, <code>codex exec</code>, <code>copilot -p</code>.', 'Not what it is for: your scripts stay in the terminal or your CI.'],
            ['Systems', 'Claude’s: macOS, Windows and Linux in beta, Ubuntu and Debian only.', 'The Claude CLI, also on Fedora, RHEL and Alpine.', 'Windows, Linux and Mac with Apple Silicon.'],
          ],
        ),
    ],
    'la-app': [
      'The desktop app',
      () =>
        [
          parrafos(
            `Claude Code is in the Code tab of ${enlace(F.claudeApp, 'the Claude app')}. Since July 2026 Codex lives ${enlace(F.codexNovedades, 'inside the ChatGPT app')}. Copilot and Antigravity have their own too.`,
          ),
          sub('The good'),
          lista([
            `<b>Another machine, over SSH:</b> the session runs on your server and you drive it from the app (${enlace(F.claudeApp, 'Claude')} and ${enlace(F.codexRemoto, 'Codex')}).`,
            '<b>The surroundings, with buttons:</b> scheduled tasks, MCP servers without editing files and, in Claude’s, PDFs as well as images.',
          ]),
          sub('The bad'),
          lista([
            `<b>Missing features:</b> in Claude, agent teams and Code Mode ${enlace(F.claudeFalta, 'are only in the CLI')}.`,
            `<b>Another version:</b> Claude’s ${enlace(F.claudeVersion, 'runs its own copy of Claude Code')}, which may not match your <code>claude</code>.`,
          ]),
        ].join('\n'),
    ],
    'la-terminal': [
      'The terminal',
      () =>
        [
          sub('The good'),
          lista([
            '<b>The whole CLI:</b> all its commands and modes, including the ones the app lacks.',
            '<b>Any brand:</b> Claude Code, Codex, Copilot, Antigravity and the rest.',
          ]),
          sub('The bad'),
          lista([
            '<b>Many terminals to watch:</b> with four open, you go from one to another to see who finished or who is asking.',
            `<b>The phone, separately:</b> in Codex, following along from your phone ${enlace(F.codexRemoto, 'can only be set up from the app')}.`,
          ]),
        ].join('\n'),
    ],
    'con-adeorq': [
      'The terminal, with Adeorq',
      (lang) =>
        [
          parrafos(
            'Adeorq is a desktop app, but <b>it does not wrap the agent</b>: inside runs the real terminal, with the CLI you installed.',
          ),
          sub('The good'),
          lista([
            '<b>You find out without looking:</b> the terminal lights up when it finishes, and Adeo tells you when one is asking you something.',
            '<b>From your phone,</b> over Tailscale: you type in your terminals and get the alerts.',
            '<b>Scheduled jobs:</b> it opens a session on its own at the time you set.',
          ]),
          sub('The bad'),
          lista([
            '<b>No cloud:</b> the phone only reaches it while the PC is on.',
            '<b>Line-by-line changes only in Mirror Mode,</b> which you choose when opening the terminal.',
            '<b>On Mac, Apple Silicon only,</b> and Windows warns you when installing: the installer does not have a publisher certificate yet.',
          ]),
          figura(
            lang,
            'cockpit',
            'The Adeorq Cockpit with Claude Code and Codex in four terminals, and a permission question with buttons',
            'Claude Code and Codex in the same window. Bottom left, Claude asks for permission and the question shows up with buttons.',
          ),
        ].join('\n'),
    ],
    cual: [
      'Which one suits you',
      () =>
        lista([
          '<b>You use one brand and prefer buttons to commands:</b> its desktop app, which is the official option.',
          '<b>You want it to keep going with the PC off:</b> its app, with cloud sessions.',
          '<b>You automate with scripts or CI:</b> the terminal.',
          '<b>You work with several brands at once:</b> the terminal, in Adeorq, which brings them together in one window.',
        ]),
    ],
    fuentes: [
      'Where the data comes from',
      () =>
        parrafos(
          `<span class="doc-fuentes">Checked on 20 December 2026 in each one’s official sources. Claude: ${enlace(F.claudeApp, 'the app')}, ${enlace(F.claudeComparar, 'its comparison with the CLI')}, ${enlace(F.claudeConfig, 'shared configuration')}, ${enlace(F.claudeLinux, 'Linux')}, ${enlace(F.claudeSetup, 'setup')} and ${enlace(F.claudeLimite, 'limits')}. Codex: ${enlace(F.codexNovedades, 'what’s new')}, ${enlace(F.codexModos, 'modes')}, ${enlace(F.codexConfig, 'best practices')}, ${enlace(F.codexPrecios, 'pricing')}, ${enlace(F.codexExec, 'non-interactive mode')} and ${enlace(F.codexRemoto, 'remote connections')}. Copilot: ${enlace(F.copilotApp, 'the app')} and ${enlace(F.copilotCli, 'the CLI')}. Gemini and Antigravity: ${enlace(F.gemini, 'Gemini CLI')} and ${enlace(F.antigravity, 'Antigravity downloads')}. These apps change every month: if something is no longer so, ${enlace('https://github.com/Mun1to/Adeorq-releases/issues', 'tell us')} and it gets fixed.</span>`,
        ),
    ],
  },
  preguntas: [
    {
      q: 'Does the desktop app use less quota than the terminal?',
      a: 'No vendor says so. Anthropic counts Claude and Claude Code against the same limit, and in Codex local messages and cloud chats come from the same plan allowance.',
    },
    {
      q: 'What about Gemini and Copilot?',
      a: 'Copilot has a CLI and a desktop app built on that CLI. Since 18 June 2026, the free plan and the Google AI Pro and Ultra plans use Antigravity, which has an app and a CLI (<code>agy</code>). Adeorq opens all three, each in its own terminal.',
    },
    {
      q: 'Does Adeorq include Claude Code or Codex?',
      a: 'No. It uses the ones you already have installed and the session you are already signed in to, and what you spend goes against your account. Adeorq is not affiliated with Anthropic or OpenAI.',
    },
  ],
  cierre: 'Free, no account. If you already use Claude Code or Codex in the terminal, you can have them together in one window in two minutes.',
}

export function textosAppOTerminal(lang) {
  const t = lang === 'en' ? EN : ES
  return {
    ...t,
    cuerpo: Object.entries(t.secciones)
      .map(([id, [titulo, html]]) => seccion(lang, id, titulo, html(lang)))
      .join('\n\n'),
  }
}
