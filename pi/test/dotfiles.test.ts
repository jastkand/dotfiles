// Tests for pi/extensions: conf parsing and ticket detection, the quota parser and
// formatters, the memory store, /code-review, and the statusline against a stubbed pi
// (pi-tui mocked). Run with `make test-pi`, or directly:
// bun test pi/test
//
// Everything runs against a temp dir and a fake HOME, so the real ~/.pi/agent and ~/.claude
// are neither read nor written.

import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import registerCodeReview from "../extensions/code-review.ts";
import { buildReviewPrompt, parseReviewArgs } from "../extensions/code-review-prompt.ts";
import type { QuotaSource } from "../extensions/quota-source.ts";
import { createQuotaSource } from "../extensions/quota-source.ts";
import {
  appendNote,
  buildMemorySection,
  forgetNote,
  formatNote,
  listMemoryFiles,
  memoryFileName,
  replaceNote,
} from "../extensions/memory-store.ts";
import { fetchQuota, formatCountdown, formatLongCountdown, formatQuota, parseQuota, usageTable, type Quota } from "../extensions/zai-quota.ts";
import { confPaths, findTicket, loadTicketConfig, parseConf, ticketFromConf, ticketFromEnv, ticketFromValues } from "../extensions/statusline.conf.ts";

const tmpDirs: string[] = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "pi-dotfiles-test-"));
  tmpDirs.push(dir);
  return dir;
}

// ---- conf parsing ----------------------------------------------------------

describe("parseConf", () => {
  test("tolerates quotes, whitespace and comments; the first definition wins", () => {
    const conf = parseConf('# comment\n  TICKET_PREFIX = proj  \nTICKET_PREFIX=other\nTICKET_URL="https://repo.example/browse/{ticket}"\n\nTICKET_URL=\'later\'\n');
    expect(conf).toEqual({ TICKET_PREFIX: "proj", TICKET_URL: "https://repo.example/browse/{ticket}" });
  });

  test("values stay data: a line that looks like code is just a value", () => {
    const conf = parseConf("EVIL=$(touch /tmp/pwned)\n`touch /tmp/pwned2`\n");
    expect(conf).toEqual({ EVIL: "$(touch /tmp/pwned)" });
  });
});

describe("ticketFromValues", () => {
  test("no prefix, an empty one, or a list of blanks means no ticket segment", () => {
    expect(ticketFromValues(undefined, "https://x.example/{ticket}")).toBeUndefined();
    expect(ticketFromValues("", "https://x.example/{ticket}")).toBeUndefined();
    expect(ticketFromValues(" , ,", "https://x.example/{ticket}")).toBeUndefined();
  });

  test("a comma list is split and trimmed; a trailing comma adds nothing", () => {
    expect(ticketFromValues(" proj , nope ", "")).toEqual({ prefixes: ["proj", "nope"], urlTemplate: "" });
    expect(ticketFromValues("PROJ,", undefined)).toEqual({ prefixes: ["PROJ"], urlTemplate: "" });
  });

  test("env lookup prefers PI_ over CLAUDE_ variables", () => {
    expect(ticketFromEnv({ PI_STATUSLINE_TICKET_PREFIX: "pi", CLAUDE_STATUSLINE_TICKET_PREFIX: "claude" })?.prefixes).toEqual(["pi"]);
    expect(ticketFromEnv({ CLAUDE_STATUSLINE_TICKET_PREFIX: "claude", CLAUDE_STATUSLINE_TICKET_URL: "https://c.example/{ticket}" })).toEqual({
      prefixes: ["claude"],
      urlTemplate: "https://c.example/{ticket}",
    });
    expect(ticketFromEnv({})).toBeUndefined();
  });
});

// ---- conf lookup chain -----------------------------------------------------

describe("conf lookup", () => {
  const home = "/home/me";
  const cwd = "/work/repo";

  test("outside a repository the cwd is searched, then home; no main-checkout slot", () => {
    expect(confPaths(cwd, home, undefined, undefined)).toEqual([`${cwd}/.claude/statusline.conf`, `${home}/.claude/statusline.conf`]);
  });

  test("inside a linked worktree the main checkout sits between the worktree and home", () => {
    const paths = confPaths("/work/wt", home, "/work/wt", "/work/repo");
    expect(paths).toEqual(["/work/wt/.claude/statusline.conf", "/work/repo/.claude/statusline.conf", `${home}/.claude/statusline.conf`]);
  });

  test("the first conf with a prefix wins, and its URL is the only one used", () => {
    const files: Record<string, string> = {
      "/a/conf": "TICKET_URL=https://a.example/{ticket}\n",
      "/b/conf": "TICKET_PREFIX=PROJ\n",
      "/c/conf": "TICKET_PREFIX=OTHER\nTICKET_URL=https://c.example/{ticket}\n",
    };
    const read = (path: string) => files[path];
    // /a has no prefix, so /b supplies it; /b has no URL, and /c's is not borrowed.
    expect(loadTicketConfig(["/a/conf", "/b/conf", "/c/conf"], read)).toEqual({ prefixes: ["PROJ"], urlTemplate: "" });
    expect(loadTicketConfig(["/missing", "/c/conf"], read)).toEqual({ prefixes: ["OTHER"], urlTemplate: "https://c.example/{ticket}" });
    expect(loadTicketConfig(["/missing"], read)).toBeUndefined();
  });
});

// ---- ticket detection (the statusline_test.sh cases) ------------------------

describe("findTicket", () => {
  const branch = "feature/proj-1234-add-thing";
  const url = "https://tracker.example/{ticket}";
  const proj = ticketFromConf({ TICKET_PREFIX: "PROJ", TICKET_URL: url })!;

  test("no match anywhere means no ticket", () => {
    expect(findTicket(proj, ["", "main"])).toBeUndefined();
    expect(findTicket(ticketFromConf({ TICKET_PREFIX: "NOPE", TICKET_URL: url })!, ["", branch])).toBeUndefined();
  });

  test("matches case-insensitively and uppercases the id; the session name wins over the branch", () => {
    expect(findTicket(proj, ["", branch])).toEqual({ id: "PROJ-1234", url: "https://tracker.example/PROJ-1234" });
    expect(findTicket(proj, ["proj-9999 hotfix", branch])).toEqual({ id: "PROJ-9999", url: "https://tracker.example/PROJ-9999" });
    expect(findTicket(proj, ["unrelated name", branch])).toEqual({ id: "PROJ-1234", url: "https://tracker.example/PROJ-1234" });
  });

  test("a prefix with no usable URL shows the bare id, never a broken link", () => {
    expect(findTicket(ticketFromConf({ TICKET_PREFIX: "PROJ" })!, ["", branch])).toEqual({ id: "PROJ-1234" });
    expect(findTicket(ticketFromConf({ TICKET_PREFIX: "PROJ", TICKET_URL: "" })!, ["", branch])).toEqual({ id: "PROJ-1234" });
    expect(findTicket(ticketFromConf({ TICKET_PREFIX: "PROJ", TICKET_URL: "https://tracker.example/browse" })!, ["", branch])).toEqual({ id: "PROJ-1234" });
  });

  test("a prefix with regex metacharacters degrades quietly instead of matching everything", () => {
    expect(findTicket(ticketFromConf({ TICKET_PREFIX: "*", TICKET_URL: url })!, ["", branch])).toBeUndefined();
    expect(findTicket(ticketFromConf({ TICKET_PREFIX: "PROJ(", TICKET_URL: url })!, ["", branch])).toBeUndefined();
  });

  test("lists: a later prefix still matches, blanks are tolerated, the leftmost id wins", () => {
    expect(findTicket(ticketFromConf({ TICKET_PREFIX: "NOPE,PROJ", TICKET_URL: url })!, ["", branch])?.id).toBe("PROJ-1234");
    expect(findTicket(ticketFromConf({ TICKET_PREFIX: " proj , nope ", TICKET_URL: url })!, ["", branch])?.id).toBe("PROJ-1234");
    expect(findTicket(ticketFromConf({ TICKET_PREFIX: "PROJ,ENG", TICKET_URL: url })!, ["eng-7 rolls up proj-1234", ""])?.id).toBe("ENG-7");
    expect(findTicket(ticketFromConf({ TICKET_PREFIX: "NOPE,", TICKET_URL: url })!, ["", branch])).toBeUndefined();
    // A list of only blanks is no configuration at all, so the segment hides before detection runs.
    expect(ticketFromConf({ TICKET_PREFIX: ",,", TICKET_URL: url })).toBeUndefined();
  });

  test("a prefix containing digits is not mangled, and the URL follows whichever matched", () => {
    const two = ticketFromConf({ TICKET_PREFIX: "PROJ1,PROJ2", TICKET_URL: url })!;
    expect(findTicket(two, ["proj1-1234 add thing", ""])).toEqual({ id: "PROJ1-1234", url: "https://tracker.example/PROJ1-1234" });
    expect(findTicket(two, ["proj2-88 fix thing", ""])).toEqual({ id: "PROJ2-88", url: "https://tracker.example/PROJ2-88" });
  });
});

// ---- quota -----------------------------------------------------------------

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const NOW_SEC = NOW / 1000;

function limit(overrides: Record<string, unknown>): Record<string, unknown> {
  return { type: "CREDIT_LIMIT", unit: 3, number: 5, usage: 2000, currentValue: 53, remaining: 1946, percentage: 2, nextResetTime: NOW + 7_200_000, ...overrides };
}

describe("parseQuota", () => {
  test("the shortest window fills the session slot, longer ones are weeks, TIME_LIMIT is dropped", () => {
    const quota = parseQuota(
      [limit({}), limit({ unit: 6, number: 1, percentage: 5, nextResetTime: NOW + 259_200_000 }), limit({ type: "TIME_LIMIT", unit: 5, number: 1, percentage: 1, nextResetTime: NOW + 1_800_000 })],
      NOW,
    );
    expect(quota.session).toEqual({ label: "H", name: "5 hour window", pct: 2, resetEpoch: NOW_SEC + 7200 });
    expect(quota.weeks).toEqual([{ label: "W", name: "1 week window", pct: 5, resetEpoch: NOW_SEC + 259_200 }]);
    expect(quota.maxPct).toBe(5);
  });

  test("windows are sorted by length whatever order the API lists them in", () => {
    const quota = parseQuota([limit({ unit: 6, number: 1, percentage: 5, nextResetTime: NOW + 259_200_000 }), limit({})], NOW);
    expect(quota.session?.name).toBe("5 hour window");
    expect(quota.weeks.map((w) => w.name)).toEqual(["1 week window"]);
  });

  test("a window of a day or more never takes the session slot, even when listed first", () => {
    const quota = parseQuota([limit({ unit: 1, number: 1, percentage: 9, nextResetTime: NOW + 86_400_000 })], NOW);
    expect(quota.session).toBeNull();
    expect(quota.weeks).toEqual([{ label: "D", name: "1 day window", pct: 9, resetEpoch: NOW_SEC + 86_400 }]);
  });

  test("an implausible 5-hour reset keeps the percentage but shows no countdown; a missing one is null too", () => {
    expect(parseQuota([limit({ nextResetTime: NOW + 36_000_000 })], NOW).session).toEqual({ label: "H", name: "5 hour window", pct: 2, resetEpoch: null });
    expect(parseQuota([limit({ nextResetTime: 0 })], NOW).session?.resetEpoch).toBeNull();
    expect(parseQuota([limit({ nextResetTime: undefined })], NOW).session?.resetEpoch).toBeNull();
  });

  test("entries that are not numbers, lack a known unit, or are not objects are skipped; percentages round", () => {
    const quota = parseQuota([limit({ percentage: 2.6 }), "junk", null, { type: "CREDIT_LIMIT", unit: 99, number: 1, percentage: 50 }, limit({ number: "x" })], NOW);
    expect(quota.weeks).toEqual([]);
    expect(quota.session?.pct).toBe(3);
    expect(parseQuota(undefined, NOW)).toEqual({ session: null, weeks: [], maxPct: 0 });
  });
});

describe("formatQuota", () => {
  const quota = {
    ...parseQuota([limit({}), limit({ unit: 6, number: 1, percentage: 72, nextResetTime: NOW + 259_200_000 })], NOW),
    fetchedAt: NOW,
  };

  test("renders S with a countdown and each week without one, coloured per percentage", () => {
    const seen: [number, string][] = [];
    const color = (pct: number, text: string) => (seen.push([pct, text]), pct >= 70 ? `~${text}~` : text);
    expect(formatQuota(quota, NOW_SEC + 60, color)).toEqual(["S:2% (1h59m)", "~W:72%~"]);
    expect(seen).toEqual([[2, "S:2%"], [72, "W:72%"]]);
  });

  test("no countdown once the reset time has passed, or when there never was one", () => {
    expect(formatQuota(quota, NOW_SEC + 7200, (p, t) => t)).toEqual(["S:2%", "W:72%"]);
    const none = { ...quota, session: { ...quota.session!, resetEpoch: null } };
    expect(formatQuota(none, NOW_SEC, (p, t) => t)).toEqual(["S:2%", "W:72%"]);
  });

  test("without a session window only the weeks render", () => {
    const weeksOnly = { ...quota, session: null };
    expect(formatQuota(weeksOnly, NOW_SEC, (p, t) => t)).toEqual(["W:72%"]);
  });
});

describe("countdowns and tables", () => {
  test("the short countdown floors at one minute; the long one switches units by length", () => {
    expect(formatCountdown(7200)).toBe("2h0m");
    expect(formatCountdown(3660)).toBe("1h1m");
    expect(formatCountdown(59)).toBe("1m");
    expect(formatCountdown(0)).toBe("1m");
    expect(formatLongCountdown(90_060)).toBe("1d 1h");
    expect(formatLongCountdown(3660)).toBe("1h 1m");
    expect(formatLongCountdown(59)).toBe("0m");
  });

  test("the table lists every window with reset time and time left, fixed-width columns", () => {
    const quota = { ...parseQuota([limit({}), limit({ unit: 6, number: 1, percentage: 5, nextResetTime: NOW + 259_200_000 })], NOW), fetchedAt: NOW };
    const lines = usageTable(quota, NOW_SEC + 60);
    expect(lines).toHaveLength(3);
    expect(lines[0]!.startsWith("window")).toBeTrue();
    expect(lines[1]).toMatch(/^Current session\s+2% used\s+\w{3} \d{2} at \d{2}:\d{2}.*\s+in 1h 59m$/);
    expect(lines[2]).toMatch(/^Current week \(1 week window\)\s+5% used\s+.*\s+in 2d 23h$/);
    expect(usageTable(quota, NOW_SEC + 10_000_000)[1]!.endsWith("already reset")).toBeTrue();
  });
});

/** Serves `body` from every fetch until the caller puts `original` back. */
function serve(body: unknown, status = 200): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

describe("fetchQuota", () => {
  test("hits the quota endpoint on the base URL's host with a bearer header, and returns undefined without success or without a usable window", async () => {
    let called: { url: string; auth: string | null } | undefined;
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      called = { url: String(input), auth: new Headers(init?.headers).get("authorization") };
      return new Response(JSON.stringify({ code: 200, success: true, data: { limits: [limit({})] } }), { status: 200 });
    }) as typeof fetch;
    try {
      const quota = await fetchQuota("https://api.z.ai/api/coding/paas/v4", "secret-key");
      expect(called).toEqual({ url: "https://api.z.ai/api/monitor/usage/quota/limit", auth: "Bearer secret-key" });
      expect(quota?.session?.pct).toBe(2);
    } finally {
      globalThis.fetch = original;
    }

    const restore = serve({ success: false });
    try {
      expect(await fetchQuota("https://api.z.ai/api/coding/paas/v4", "k")).toBeUndefined();
      serve({ success: true, data: { limits: [] } });
      expect(await fetchQuota("https://api.z.ai/api/coding/paas/v4", "k")).toBeUndefined();
      serve({ success: true, data: { limits: [{ type: "CREDIT_LIMIT", unit: 99, number: 1, percentage: 50 }] } });
      expect(await fetchQuota("https://api.z.ai/api/coding/paas/v4", "k")).toBeUndefined();
    } finally {
      restore();
    }
    expect(await fetchQuota("not a url", "k")).toBeUndefined();
  });
});

// ---- quota source -----------------------------------------------------------

describe("quota source", () => {
  const ctx = {
    model: { provider: "zai" },
    modelRegistry: {
      getProviderAuth: async () => ({ auth: { apiKey: "k" } }),
      getProvider: () => ({ baseUrl: "https://api.z.ai/api/paas/v4" }),
    },
  } as unknown as ExtensionContext;
  const healthy = { success: true, data: { limits: [limit({})] } };

  test("a failed refresh forgets the previous quota instead of serving it until the next attempt", async () => {
    const restore = serve(healthy);
    try {
      const source = createQuotaSource();
      expect((await source.get(ctx))?.session?.pct).toBe(2);

      serve({ success: false });
      expect(await source.get(ctx, { force: true })).toBeUndefined();
      expect(await source.get(ctx)).toBeUndefined();

      serve(healthy);
      expect((await source.get(ctx, { force: true }))?.session?.pct).toBe(2);
    } finally {
      restore();
    }
  });

  test("an ordinary read inside the minute is served from memory, and a forced one joins the request in flight", async () => {
    const restore = serve(healthy);
    try {
      let requests = 0;
      globalThis.fetch = (async () => {
        requests++;
        return new Response(JSON.stringify(healthy), { status: 200 });
      }) as typeof fetch;
      const source = createQuotaSource();
      const first = source.get(ctx);
      expect((await source.get(ctx, { force: true }))?.session?.pct).toBe(2);
      await first;
      expect(requests).toBe(1);
      await source.get(ctx);
      expect(requests).toBe(1);
    } finally {
      restore();
    }
  });
});

// ---- memory store ----------------------------------------------------------

describe("memory store", () => {
  const now = new Date(2026, 11, 10, 9, 5);

  test("file names are topics: sanitized, never paths, with a default", () => {
    expect(memoryFileName(undefined)).toBe("feedback.md");
    expect(memoryFileName("Git Etiquette")).toBe("git-etiquette.md");
    expect(memoryFileName("../../etc/passwd")).toBe("etc-passwd.md");
    expect(memoryFileName("!@#")).toBe("feedback.md");
  });

  test("the first note gives the file a heading; later ones append one line each", () => {
    const path = join(tempDir(), "feedback.md");
    appendNote(path, "Never amend", now);
    expect(readFileSync(path, "utf8")).toBe(`# feedback\n\n${formatNote("Never amend", now)}\n`);
    appendNote(path, "Reply in\nEnglish", new Date(2026, 11, 11));
    const content = readFileSync(path, "utf8");
    expect(content.split("\n")).toHaveLength(5);
    expect(content).toContain("(2026-12-10) Never amend");
    expect(content).toContain("(2026-12-11) Reply in English");

    // A file edited by hand need not end with a newline.
    const handEdited = join(tempDir(), "hand.md");
    writeFileSync(handEdited, "# hand\n\n- (2026-12-10) Written by hand");
    appendNote(handEdited, "Added later", now);
    expect(readFileSync(handEdited, "utf8")).toBe(`# hand\n\n- (2026-12-10) Written by hand\n${formatNote("Added later", now)}\n`);
  });

  test("replace and forget act on the first note containing the needle, never on the heading, and refuse to guess", () => {
    const path = join(tempDir(), "feedback.md");
    appendNote(path, "Never amend", now);
    appendNote(path, "Short subjects", now);
    replaceNote(path, "amend", "Never amend or force-push", new Date(2026, 11, 12));
    const lines = readFileSync(path, "utf8").split("\n");
    expect(lines[2]).toBe(formatNote("Never amend or force-push", new Date(2026, 11, 12)));
    expect(lines[3]).toBe(formatNote("Short subjects", now));
    expect(() => replaceNote(path, "nope", "x")).toThrow(/no note in feedback.md contains "nope"/);
    forgetNote(path, "subjects");
    expect(readFileSync(path, "utf8")).toBe(`# feedback\n\n${formatNote("Never amend or force-push", new Date(2026, 11, 12))}\n`);
    expect(() => forgetNote(path, "subjects")).toThrow(/no note/);
    expect(() => forgetNote(join(tempDir(), "missing.md"), "x")).toThrow(/does not exist yet/);

    // A needle that appears in the topic heading edits or deletes the note, or nothing.
    const titled = join(tempDir(), "tatr.md");
    writeFileSync(titled, "# tatr\n\n- (2026-12-10) The tatr skill has a single source.\n");
    forgetNote(titled, "tatr");
    expect(readFileSync(titled, "utf8")).toBe("# tatr\n");
    expect(() => forgetNote(titled, "tatr")).toThrow(/no note in tatr.md contains "tatr"/);
    expect(() => replaceNote(titled, "tatr", "Still one source.")).toThrow(/no note in tatr.md/);
    expect(readFileSync(titled, "utf8")).toBe("# tatr\n");
  });

  test("listing is sorted and the injected section joins every non-empty file", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "b.md"), "# b\n\n- (2026-12-10) second\n");
    writeFileSync(join(dir, "a.md"), "# a\n\n- (2026-12-10) first\n");
    writeFileSync(join(dir, "empty.md"), "   \n");
    writeFileSync(join(dir, "notes.txt"), "ignored\n");
    const files = listMemoryFiles(dir);
    expect(files.map((file) => file.path.split("/").pop())).toEqual(["a.md", "b.md", "empty.md"]);
    expect(buildMemorySection(files)).toBe(
      "Notes the user asked to keep across sessions. Each one is a standing instruction or a durable fact; follow it without waiting to be told again.\n\n# a\n\n- (2026-12-10) first\n\n# b\n\n- (2026-12-10) second",
    );
    expect(buildMemorySection([])).toBeUndefined();
    expect(buildMemorySection([{ path: "x", content: " " }])).toBeUndefined();
    expect(listMemoryFiles(join(dir, "nowhere"))).toEqual([]);
  });
});

// ---- code review ------------------------------------------------------------

describe("code review", () => {
  test("a leading level word is dropped, flags count anywhere, and the rest is the target", () => {
    expect(parseReviewArgs("xhigh cache-and-status")).toEqual({ target: "cache-and-status", fix: false, comment: false });
    expect(parseReviewArgs("HIGH `#42` fix the off-by-one --comment")).toEqual({ target: "42 fix the off-by-one", fix: false, comment: true });
    expect(parseReviewArgs("  --fix ")).toEqual({ target: "", fix: true, comment: false });
    // A level word that is not first and an unknown flag are target text, as in Claude Code.
    expect(parseReviewArgs("branch max --post")).toEqual({ target: "branch max --post", fix: false, comment: false });
  });

  test("the prompt names the target first, defaults to report-only, and adds one section per flag", () => {
    const bare = buildReviewPrompt(parseReviewArgs("xhigh cache-and-status"));
    expect(bare.startsWith("Review target: `cache-and-status`\n\n# Code review (xhigh effort)")).toBeTrue();
    for (const part of [
      "## Phase 0 — Gather diff and context",
      "### Angle F — Security & data loss",
      "### Angle G — Scale & concurrency",
      "## Phase 2 — Sweep for gaps",
      "## Phase 3 — Verify and deduplicate",
      "Report findings only; change no code.",
    ]) {
      expect(bare).toContain(part);
    }
    expect(bare).not.toMatch(/--fix|--comment/);

    const flagged = buildReviewPrompt(parseReviewArgs("--comment --fix"));
    expect(flagged.startsWith("# Code review")).toBeTrue();
    expect(flagged).not.toContain("Report findings only; change no code.");
    expect(flagged.indexOf("## Posting to GitHub (--comment)")).toBeLessThan(flagged.indexOf("## Applying fixes (--fix)"));
  });

  test("the review runs at xhigh and the session's level returns once the run settles", async () => {
    type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;
    let level: ThinkingLevel = "high";
    let run: ((args: string, ctx: ExtensionCommandContext) => Promise<void>) | undefined;
    const handlers = new Map<string, () => void>();
    const sent: string[] = [];
    const notices: string[] = [];
    const pi = {
      registerCommand: (name: string, command: { handler: typeof run }) => {
        expect(name).toBe("code-review");
        run = command.handler;
      },
      on: (event: string, handler: () => void) => handlers.set(event, handler),
      getThinkingLevel: () => level,
      setThinkingLevel: (next: ThinkingLevel) => {
        level = next;
      },
      sendUserMessage: (text: string) => sent.push(text),
    } as unknown as ExtensionAPI;
    registerCodeReview(pi);

    const context = (idle: boolean) => ({ isIdle: () => idle, ui: { notify: (message: string) => notices.push(message) } }) as unknown as ExtensionCommandContext;
    await run!("xhigh feature/login", context(true));
    expect(level).toBe("xhigh");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.startsWith("Review target: `feature/login`")).toBeTrue();
    handlers.get("agent_settled")!();
    expect(level).toBe("high");

    // A level changed by hand during the review stays.
    await run!("feature/login", context(true));
    level = "max";
    handlers.get("agent_settled")!();
    expect(level).toBe("max");

    // A busy agent gets no review, so its run keeps the session's level.
    await run!("feature/login", context(false));
    expect(sent).toHaveLength(2);
    expect(level).toBe("max");
    expect(notices).toHaveLength(1);
  });
});

// ---- statusline -------------------------------------------------------------

const CLEARED = "(cleared)";

/** A quota request a test resolves or rejects by hand, so a render can be held at its await. */
interface Deferred {
  promise: Promise<Quota | undefined>;
  resolve: (quota: Quota | undefined) => void;
  reject: (error: Error) => void;
}

/**
 * The statusline on a stubbed pi, under a fake HOME so the real conf files are not read.
 * Each render takes the next queued quota request. Like pi's ctx, every property of `ctx`
 * throws once `stale` is set.
 */
async function statusline(home: string, git: (args: string[]) => string | undefined) {
  mock.module("@earendil-works/pi-tui", () => ({ hyperlink: (text: string) => text }));
  const { default: registerStatusline } = await import("../extensions/statusline.ts");
  const envKeys = ["HOME", "PI_STATUSLINE_TICKET_PREFIX", "PI_STATUSLINE_TICKET_URL", "CLAUDE_STATUSLINE_TICKET_PREFIX", "CLAUDE_STATUSLINE_TICKET_URL"];
  const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  process.env.HOME = home;
  for (const key of envKeys.slice(1)) delete process.env[key];
  const timers = { setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };

  const h = {
    statuses: [] as string[],
    notices: [] as string[],
    handlers: new Map<string, (event: unknown, ctx: unknown) => unknown>(),
    pending: [] as Deferred[],
    stale: false,
    cleared: 0,
    tick: () => {},
    ctx: {} as unknown,
    defer: (): Deferred => {
      let resolve!: Deferred["resolve"];
      let reject!: Deferred["reject"];
      const promise = new Promise<Quota | undefined>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      const deferred = { promise, resolve, reject };
      h.pending.push(deferred);
      return deferred;
    },
    restore: (): void => {
      for (const key of envKeys) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      globalThis.setInterval = timers.setInterval;
      globalThis.clearInterval = timers.clearInterval;
    },
  };
  const guard = <T>(value: T): T => {
    if (h.stale) throw new Error("stale ctx");
    return value;
  };
  h.ctx = {
    mode: "tui",
    get hasUI() {
      return guard(true);
    },
    get cwd() {
      return guard("/repo");
    },
    get ui() {
      return guard({
        setStatus: (_key: string, text: string | undefined) => void h.statuses.push(text ?? CLEARED),
        notify: (message: string) => void h.notices.push(message),
        theme: { fg: (_color: string, text: string) => text },
      });
    },
  };
  globalThis.setInterval = ((fn: () => void) => {
    h.tick = fn;
    return { unref() {} } as unknown as ReturnType<typeof setInterval>;
  }) as unknown as typeof setInterval;
  globalThis.clearInterval = (() => {
    h.cleared++;
  }) as unknown as typeof clearInterval;

  const pi = {
    on: (event: string, handler: (event: unknown, ctx: unknown) => unknown) => void h.handlers.set(event, handler),
    exec: async (_command: string, args: string[]) => {
      const out = git(args);
      return out === undefined ? { code: 1, stdout: "" } : { code: 0, stdout: out };
    },
    getSessionName: () => undefined,
  } as unknown as ExtensionAPI;
  const quotaSource: QuotaSource = { get: () => h.pending.shift()?.promise ?? Promise.resolve(undefined) };
  registerStatusline(pi, quotaSource);
  return h;
}

/** Lets fire-and-forget renders run to the end of their awaits. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

describe("statusline", () => {
  test("session_start does not wait for the first render, which reads the conf chain through a worktree's main checkout", async () => {
    const home = tempDir();
    const main = tempDir();
    const worktree = tempDir();
    for (const dir of [home, main]) mkdirSync(join(dir, ".claude"));
    writeFileSync(join(home, ".claude", "statusline.conf"), "TICKET_PREFIX=NOPE\n");
    writeFileSync(join(main, ".claude", "statusline.conf"), "TICKET_PREFIX=PROJ\nTICKET_URL=https://tracker.example/{ticket}\n");
    const branch = "feature/proj-1234-add-thing";

    const outside = await statusline(home, (args) => (args.includes("--show-current") ? branch : undefined));
    const plain = outside.defer();
    outside.handlers.get("session_start")!({ type: "session_start" }, outside.ctx);
    plain.resolve(undefined);
    await flush();
    expect(outside.statuses).toEqual([CLEARED]);
    outside.restore();

    const inside = await statusline(home, (args) =>
      args.includes("--show-current") ? branch : args.includes("--show-toplevel") ? `${worktree}\n${main}/.git\n` : undefined,
    );
    try {
      const quota = inside.defer();
      const start = inside.handlers.get("session_start")!({ type: "session_start" }, inside.ctx);
      // The quota request is still pending here, so a handler that awaited the render would lose this race.
      await Promise.race([start, new Promise((_, reject) => setTimeout(() => reject(new Error("session_start waited for the render")), 500))]);
      expect(inside.statuses).toEqual([]);
      quota.resolve(undefined);
      await flush();
      expect(inside.statuses).toEqual(["PROJ-1234"]);
    } finally {
      inside.restore();
    }
  });

  test("a failing render is reported once and never rejects, from the timer too; shutdown silences it", async () => {
    const h = await statusline(tempDir(), () => undefined);
    try {
      const first = h.defer();
      h.handlers.get("session_start")!({ type: "session_start" }, h.ctx);
      first.resolve(undefined);
      await flush();
      expect(h.statuses).toEqual([CLEARED]);

      const triggers = [() => void h.handlers.get("turn_start")!({ type: "turn_start" }, h.ctx), h.tick];
      for (const trigger of triggers) {
        const failing = h.defer();
        trigger();
        // Reject only once the render is waiting on the request: an earlier rejection has no subscriber yet.
        await flush();
        failing.reject(new Error("git broke"));
        await flush();
      }
      expect(h.notices).toEqual(["Footer update failed: git broke"]);
      expect(h.statuses).toEqual([CLEARED]);

      const recovered = h.defer();
      h.handlers.get("agent_settled")!({ type: "agent_settled" }, h.ctx);
      recovered.resolve(undefined);
      await flush();
      expect(h.statuses).toEqual([CLEARED, CLEARED]);

      const again = h.defer();
      h.tick();
      await flush();
      again.reject(new Error("git broke"));
      await flush();
      expect(h.notices).toHaveLength(2);
      expect(h.statuses).toHaveLength(2);

      const late = h.defer();
      h.handlers.get("agent_settled")!({ type: "agent_settled" }, h.ctx);
      await flush();
      await h.handlers.get("session_shutdown")!({ type: "session_shutdown" }, {});
      expect(h.cleared).toBe(1);
      h.stale = true;
      late.reject(new Error("stale ctx"));
      await flush();
      expect(h.notices).toHaveLength(2);
      expect(h.statuses).toHaveLength(2);
    } finally {
      h.restore();
    }
  });
});
