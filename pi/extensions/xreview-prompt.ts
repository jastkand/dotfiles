// The /xreview prompt, the same recipe as Claude Code's claude/commands/xreview.md: multi-angle
// xhigh review combining Claude Code's /code-review angles with ponytail-review's risk, scale,
// test, lean, and verification rules. A leading level word is still dropped, so
// `/code-review xhigh <branch>` muscle memory keeps working. No pi imports, so `make test-pi`
// covers it.

const LEVEL = /^(?:low|medium|high|xhigh|max)$/i;
const FLAGS = ["comment", "fix"] as const;

export interface ReviewArgs {
  /** Branch, PR, path or free-text instructions; empty reviews the current diff. */
  target: string;
  fix: boolean;
  comment: boolean;
}

export function parseReviewArgs(args: string): ReviewArgs {
  let rest = args.trim();
  const flags = new Set<string>();
  for (const flag of FLAGS) {
    const without = rest.replace(new RegExp(`(?:^|\\s)--${flag}(?=\\s|$)`, "g"), "");
    if (without !== rest) flags.add(flag);
    rest = without.trim();
  }
  const words = rest.split(/\s+/).filter(Boolean);
  if (LEVEL.test(words[0] ?? "")) words.shift();
  const [first = "", ...more] = words;
  const target = [first.replaceAll("`", "").replace(/^#/, ""), ...more].filter(Boolean).join(" ");
  return { target, fix: flags.has("fix"), comment: flags.has("comment") };
}

const RECIPE = `# Code review (xhigh effort)

\`xhigh effort → 12 inline angles → gap sweep → verify & dedup → ≤15 findings\`

Review this change like the senior developer who will be paged when it breaks.
Order of importance: correct, safe, holds under load, tested, fast, lean.
Hunt broadly across all angles, then verify every candidate against the actual
code before reporting — a finding must hold up on re-reading.

## Phase 0 — Gather diff and context

Run \`git diff @{upstream}...HEAD\` (or \`git diff main...HEAD\` / \`git diff HEAD~1\`
if there's no upstream) to get the unified diff under review. If there are
uncommitted changes, or the range diff is empty, also run \`git diff HEAD\` and
include the working-tree changes in scope — the review often runs before the
commit. If a PR number, branch name, or file path was passed as an argument,
review that target instead. Treat this diff as the review scope.

Read the connected context before hunting: the enclosing functions, relevant
tests, and the README or deploy config to establish the expected load (one
person running a script vs. many users and processes at once). Judge scale
findings against that load and state what you assumed in the report.

## Phase 1 — Find candidates (7 correctness/safety/scale angles + 5 test/lean/fit angles, up to 8 each)

Run **12 independent finder angles** in sequence yourself, in THIS context — do
NOT spawn subagents for them. Each surfaces **up to 8 candidate findings**. Do
NOT let one angle's conclusions suppress another's — if two angles flag the
same line for different reasons, record both. Do not filter heavily here;
verification happens in Phase 3.

### Angle A — Line-by-line diff scan

Read every hunk in the diff, line by line, then read the enclosing function for
each hunk — bugs in unchanged lines of a touched function are in scope (the
change re-exposes or fails to fix them). For every line ask: what input, state,
timing, or platform makes this line wrong? Look for inverted/wrong conditions,
off-by-one, missed edge cases (empty, zero, last item, rounding, time zones),
null/undefined deref, missing \`await\`, falsy-zero checks, wrong-variable
copy-paste, error swallowed in catch, unescaped regex metachars.

### Angle B — Removed-behavior auditor

For every line the diff DELETES or replaces, name the invariant or behavior it
enforced, then search the new code for where that invariant is re-established.
If you can't find it, that's a candidate: a removed guard, a dropped error
path, a narrowed validation, a deleted test that was covering a real case.

### Angle C — Cross-file & data-flow tracer

Trace the real flow through the changed code: where data comes in, what is
stored, what goes out. For each function the diff changes, grep for its callers
and check whether the change breaks any call site: a new precondition, a
changed return shape or behavior, a new exception, a timing/ordering
dependency. Also check callees: does a parallel change in the same diff make a
call unsafe?

### Angle D — Language & framework pitfalls

Scan for the classic pitfalls of the diff's language/framework — for example:
JS falsy-zero, \`==\` coercion, closure-captured loop var; Python mutable default
args, late-binding closures; Go nil-map write, range-var capture; timezone/DST
drift; float equality. Flag any instance the diff introduces.

### Angle E — Wrapper/proxy correctness

When the change adds or modifies a type that wraps another (cache, proxy,
decorator, adapter): check that every method routes to the wrapped instance and
not back through a registry/session/global — e.g. a caching provider holding a
\`delegate\` field that resolves IDs via \`session.get(...)\` instead of
\`delegate.get(...)\` will re-enter the cache or recurse. Also check that the
wrapper forwards all the methods the callers actually use.

### Angle F — Security & data loss

Check the changed paths for security holes — injection (SQL, shell, template,
path traversal), weak randomness, secrets in code or logs, missing validation
or auth checks on untrusted input — and for data-loss risks: errors swallowed,
writes in the wrong order, missing transactions or atomic persistence.

### Angle G — Scale & concurrency

Judge against the expected load established in Phase 0. Look for code that
works for one user or one process but breaks for many: check-then-write races,
the same work duplicated by every process, memory or collections that only
grow, a query or RPC per item (N+1), O(n^2) on large input, per-process state
that must be shared across instances.

### Tests

Check whether risky new or changed logic — a non-trivial branch, a parser,
money, security, data writes, or a bug fix — lacks a test that fails when it
breaks. Look for one good test per risky behavior, not blanket coverage.

### Lean & reuse

Flag code in the diff that should not exist or should be smaller:
- **delete:** dead code, unused options/flags, speculative features
- **reuse:** re-implements something the repo already has — grep shared/utility
  modules and adjacent files and name the existing helper path
- **stdlib / native:** the standard library or platform already does it, or a
  new dependency was added for a few lines
- **yagni / simplify:** abstraction with one implementation, config nobody sets,
  redundant or derivable state, unnecessary complexity or deep nesting
- **merge:** near-copies with slight variation that must change together
- **split:** one function doing several unrelated jobs, making it hard to read
  or test — split by job, never by line count, and never into helpers that
  exist only to shorten a function

### Efficiency & speed

Flag wasted work the diff introduces: big slowdowns, redundant computation or
repeated I/O, independent operations run sequentially, blocking work added to
startup or hot paths, and repeated work in hot loops. Also flag long-lived
objects built from closures or captured environments — they keep the entire
enclosing scope alive for the object's lifetime (a memory leak when that scope
holds large values); prefer a class/struct that copies only the fields it needs.
Name the cheaper alternative.

### Altitude

Check that each change fixes the root cause at the right depth rather than
patching a symptom with a fragile bandaid — including a fix applied in one
caller while the shared function stays broken, or special cases layered on
shared infrastructure. Prefer the simpler, more general change to the
underlying mechanism, and name that change.

### Conventions (AGENTS.md / CLAUDE.md)

Find the instruction files that govern the changed code: the user-level
instructions that exist — \`~/.claude/CLAUDE.md\`, everything in
\`~/.claude/rules/\`, \`~/.pi/agent/AGENTS.md\` — the repo-root \`AGENTS.md\` or
\`CLAUDE.md\`, plus any \`AGENTS.md\`, \`CLAUDE.md\` or \`CLAUDE.local.md\` in a
directory that is an ancestor of a changed file (a directory's file only applies
to files at or below it). Read each one that exists, then check the diff for
clear violations of the rules they state.

Only flag a violation when you can quote the exact rule and the exact line that
breaks it — no style preferences, no vague "spirit of the doc" inferences. In
the finding, name the file and quote the rule. If none applies, return nothing
for this angle.

## Phase 2 — Sweep for gaps

Pool the Phase 1 candidates and collapse exact duplicates. Then take one more
pass (same context — no subagent) as a fresh reviewer looking at the diff and
enclosing functions ONLY for defects not already listed. Do not re-derive or
re-confirm anything already there — the job is gaps. Focus on what the first
pass tends to miss: moved/extracted code that dropped a guard or anchor;
second-tier footguns (dataclass default evaluated once, \`hash()\`
non-determinism, lock-scope shrink, predicate methods with side effects);
setup/teardown asymmetry in tests; config defaults flipped.

Surface **up to 8 additional candidates**, each naming a defect not already on
the list. If nothing new, return nothing from this phase — do not pad.

## Phase 3 — Verify and deduplicate

Before reporting, verify **every** candidate from Phases 1 and 2 against the
actual code and drop anything that does not survive:

- **Concrete case required:** Every finding needs a concrete trigger or cost
  ("this input/state leads to this wrong result", or for test/lean/convention
  findings, the exact untested risky path, duplication, waste, or quoted rule
  broken). No concrete case, no finding.
- **Re-read and confirm:** Re-read the surrounding lines, callers, guards, and
  types. Confirm the caller actually exists, the value can really be empty or
  null on that path, the race or load scenario is reachable, and "unused" code
  really has no callers (including tests, fixtures, config, or dynamic
  references). Drop any candidate already prevented elsewhere.
- **Respect intentional shortcuts:** A shortcut marked with a \`shortcut:\` (or
  older \`ponytail:\`) comment that names its limit is a decision, not a
  finding, unless the expected load already crosses that limit.
- **No filler:** Drop style taste, "consider" suggestions, and vague worries.
- **Deduplicate and rank:** Collapse near-duplicates (same defect, same
  location, same reason → keep one). Rank most-severe first; correctness,
  security, data loss, and scale bugs always outrank tests, lean, efficiency,
  altitude, and conventions when the output cap forces a cut.

## Output

Write in plain, direct English. Propose the smallest fix that works — prefer
fixes that delete code, and never suggest adding layers, frameworks, or config
the problem does not need.

Start with \`What this change does:\` in two or three sentences, including the
load you assumed.

Then list the surviving findings in three groups (skip empty groups):
- **Must fix:** bug, security hole, data loss, breaks at the expected load.
- **Should fix:** risky code without a test, real slowness, duplication, a
  function mixing unrelated jobs, code that should not exist, wrong altitude,
  convention violation.
- **Nice to have:** small speed-ups, shorter forms, minor lean cleanups.

Number findings sequentially across all groups (\`1\`, \`2\`, \`3\`, …) so the user
can say "fix 2 and 5". Report **at most 15 findings**; if more than 15 survive,
keep the 15 most severe and note how many smaller ones were omitted.

Each finding uses three lines:

N. \`path/to/file.ext:123\` — short statement of the issue
   Fails when: concrete inputs/state → wrong outcome (or concrete cost / rule broken)
   Fix: smallest concrete fix

End with:
- \`Verdict: Ship.\` or \`Verdict: Fix 1 and 3 first.\` (naming the Must-fix items)
- \`Lean: -<N> lines possible.\` when lean findings exist
- \`Not checked:\` one line, only if something mattered and you could not check it

If nothing survives verification: output \`What this change does:\` (with assumed
load), then \`Looks good. Ship.\` and one line on what you checked.`;

const REPORT_ONLY = `Report findings only; change no code.`;

const POST_TO_GITHUB = `## Posting to GitHub (--comment)

The \`--comment\` flag was passed. After producing the findings list, if the
review target is a GitHub PR, post each finding as an inline PR comment with
\`gh api repos/{owner}/{repo}/pulls/{pr}/comments\` (one call per finding;
include a suggestion block only when it fully fixes the issue). If \`gh\` is
not available or not authenticated, print the findings instead. If the target
is not a PR, print the findings to the terminal and note that \`--comment\` was
ignored.`;

const APPLY_FIXES = `## Applying fixes (--fix)

The \`--fix\` flag was passed. After producing the findings list, apply the
findings to the working tree instead of stopping at the report: fix each one
directly — correctness/safety bugs, missing tests, and lean/efficiency cleanups
alike. Skip any finding whose fix would change intended behavior, require
changes well outside the reviewed diff, or turn out not to hold once editing —
note the skip rather than arguing with it. Finish with a brief summary of what
was fixed and what was skipped.`;

export function buildReviewPrompt({ target, fix, comment }: ReviewArgs): string {
  return [target && `Review target: \`${target}\``, RECIPE, !fix && REPORT_ONLY, comment && POST_TO_GITHUB, fix && APPLY_FIXES]
    .filter(Boolean)
    .join("\n\n");
}
