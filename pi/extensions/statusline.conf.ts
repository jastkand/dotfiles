// Ticket detection for the pi footer. Same config files, same lookup order and same
// detection rules as claude/statusline.sh, so one statusline.conf serves both harnesses:
//   1. PI_STATUSLINE_TICKET_PREFIX / PI_STATUSLINE_TICKET_URL (CLAUDE_STATUSLINE_* as fallback)
//   2. <git repo root>/.claude/statusline.conf   (or <cwd>/.claude/... outside a repo)
//   3. <main checkout>/.claude/statusline.conf   (only differs inside a linked worktree)
//   4. ~/.claude/statusline.conf
// Conf files are parsed as KEY=VALUE, never sourced, so an untrusted repo's config
// cannot execute anything.

export interface TicketConfig {
  /** One prefix or several, matched case-insensitively against the session name and the branch. */
  prefixes: string[];
  /** Optional link target; {ticket} is replaced with the detected id. */
  urlTemplate: string;
}

export interface Ticket {
  /** Already uppercased: <PREFIX>-<number>. */
  id: string;
  /** Set only when the template has a {ticket} placeholder; otherwise the id renders as plain text. */
  url?: string;
}

/** Read the KEY=VALUE lines of a conf file. Blank lines and # comments are ignored; surrounding whitespace and one layer of quotes are tolerated. The first definition of a key wins. */
export function parseConf(source: string): Record<string, string> {
  const conf: Record<string, string> = {};
  for (const line of source.split("\n")) {
    const match = /^[ \t]*([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, raw] = match;
    let value = raw.replace(/[ \t]+$/, "");
    const quoted = value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")));
    if (quoted) value = value.slice(1, -1);
    if (!(key in conf)) conf[key] = value;
  }
  return conf;
}

/** Ticket settings from parsed values: with no non-empty prefix there is no ticket segment. */
export function ticketFromValues(prefix: string | undefined, url: string | undefined): TicketConfig | undefined {
  const prefixes = (prefix ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  if (prefixes.length === 0) return undefined;
  return { prefixes, urlTemplate: url ?? "" };
}

export function ticketFromConf(conf: Record<string, string>): TicketConfig | undefined {
  return ticketFromValues(conf.TICKET_PREFIX, conf.TICKET_URL);
}

export function ticketFromEnv(env: Record<string, string | undefined>): TicketConfig | undefined {
  return ticketFromValues(
    env.PI_STATUSLINE_TICKET_PREFIX || env.CLAUDE_STATUSLINE_TICKET_PREFIX,
    env.PI_STATUSLINE_TICKET_URL || env.CLAUDE_STATUSLINE_TICKET_URL,
  );
}

/** The conf files to try, nearest scope first. `repoRoot` is undefined outside a git repository; `mainRoot` is set only inside a linked worktree, whose own checkout lacks the usually-gitignored conf. */
export function confPaths(cwd: string, home: string, repoRoot: string | undefined, mainRoot: string | undefined): string[] {
  return [
    `${repoRoot ?? cwd}/.claude/statusline.conf`,
    ...(mainRoot ? [`${mainRoot}/.claude/statusline.conf`] : []),
    `${home}/.claude/statusline.conf`,
  ];
}

/** Take the ticket settings from the first conf that defines a prefix. The URL comes from that same file, so a half-configured conf cannot borrow the next one's link target. */
export function loadTicketConfig(paths: string[], read: (path: string) => string | undefined): TicketConfig | undefined {
  for (const path of paths) {
    const config = ticketFromConf(parseConf(read(path) ?? ""));
    if (config) return config;
  }
  return undefined;
}

/** Find a <PREFIX>-<number> id in the sources in order, typically the session name and then the branch. All prefixes are matched in one pass, so the leftmost id in a source wins rather than whichever prefix is listed first. */
export function findTicket(config: TicketConfig, sources: string[]): Ticket | undefined {
  const alternation = config.prefixes.map(escapeRegex).join("|");
  if (!alternation) return undefined;
  const pattern = new RegExp(`(?:${alternation})-[0-9]+`, "i");
  for (const source of sources) {
    const match = pattern.exec(source);
    if (match) return ticketWithUrl(match[0].toUpperCase(), config.urlTemplate);
  }
  return undefined;
}

export function ticketWithUrl(id: string, urlTemplate: string): Ticket {
  return urlTemplate.includes("{ticket}") ? { id, url: urlTemplate.replaceAll("{ticket}", id) } : { id };
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
