// Footer status line: <ticket, if configured> · <GLM plan quota, if a key is stored>.
// Goes through ctx.ui.setStatus, so it lands on the built-in footer's status row next to
// the model, thinking level, folder and branch pi already shows there. Recomputed on the
// events that can change it and on a slow timer, so the reset countdowns keep ticking and a
// branch switched between turns still shows up.

import { type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { hyperlink } from "@earendil-works/pi-tui";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute } from "node:path";
import type { QuotaSource } from "./quota-source.ts";
import { confPaths, findTicket, loadTicketConfig, ticketFromEnv, type Ticket } from "./statusline.conf.ts";
import { formatQuota } from "./zai-quota.ts";

const STATUS_KEY = "dotfiles";
const REFRESH_MS = 30_000;

export default function registerStatusline(pi: ExtensionAPI, quotaSource: QuotaSource): void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  let reported: string | undefined;

  // Never rejects, and no caller awaits it: pi awaits its event handlers, so a render that
  // waited on git or the quota request would hold up every turn.
  const render = async (ctx: ExtensionContext): Promise<void> => {
    try {
      if (stopped || !ctx.hasUI) return;
      const ticket = await detectTicket(pi, ctx.cwd, pi.getSessionName());
      const quota = await quotaSource.get(ctx);
      const color = (pct: number, text: string) =>
        pct > 90 ? ctx.ui.theme.fg("error", text) : pct >= 70 ? ctx.ui.theme.fg("warning", text) : text;
      const parts = [
        ...(ticket ? [ticket.url ? hyperlink(ticket.id, ticket.url) : ticket.id] : []),
        ...(quota ? formatQuota(quota, Math.floor(Date.now() / 1000), color) : []),
      ];
      ctx.ui.setStatus(STATUS_KEY, parts.length > 0 ? parts.join(" · ") : undefined);
      reported = undefined;
    } catch (error) {
      // /reload or a session switch retires the ctx while a render is still awaiting git or
      // the quota request: that render is dropped. Any other failure is reported once, until
      // a render succeeds again.
      if (stopped) return;
      const message = error instanceof Error ? error.message : String(error);
      if (message === reported) return;
      reported = message;
      ctx.ui.notify(`Footer update failed: ${message}`, "error");
    }
  };

  pi.on("session_start", (_event, ctx) => {
    void render(ctx);
    if (ctx.mode === "tui") {
      timer = setInterval(() => void render(ctx), REFRESH_MS);
      timer.unref?.();
    }
  });
  pi.on("session_info_changed", (_event, ctx) => void render(ctx));
  pi.on("model_select", (_event, ctx) => void render(ctx));
  pi.on("turn_start", (_event, ctx) => void render(ctx));
  pi.on("agent_settled", (_event, ctx) => void render(ctx));
  pi.on("session_shutdown", () => {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = undefined;
  });
}

async function detectTicket(pi: ExtensionAPI, cwd: string, sessionName: string | undefined): Promise<Ticket | undefined> {
  let config = ticketFromEnv(process.env);
  if (!config) {
    const [repoRoot, commonDir] = (await git(pi, cwd, "rev-parse", "--show-toplevel", "--git-common-dir"))?.split("\n") ?? [];
    // --git-common-dir is absolute exactly when cwd is a linked worktree; from the main
    // checkout it comes back relative and the toplevel already covers it. Inside a linked
    // worktree --show-toplevel is the worktree itself, created without the usually-gitignored
    // conf, which is why the main checkout is searched as well.
    const mainRoot = commonDir && isAbsolute(commonDir) ? dirname(commonDir) : undefined;
    const paths = confPaths(cwd, homedir(), repoRoot, mainRoot);
    config = loadTicketConfig(paths, (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined));
  }
  if (!config) return undefined;
  const branch = await git(pi, cwd, "branch", "--show-current");
  return findTicket(config, [sessionName ?? "", branch ?? ""]);
}

/** Trimmed stdout of a git command run in `cwd`, or undefined when it fails or prints nothing. */
async function git(pi: ExtensionAPI, cwd: string, ...args: string[]): Promise<string | undefined> {
  const result = await pi.exec("git", ["-C", cwd, "--no-optional-locks", ...args], { timeout: 5000 });
  const out = result.stdout.trim();
  return result.code === 0 && out ? out : undefined;
}
