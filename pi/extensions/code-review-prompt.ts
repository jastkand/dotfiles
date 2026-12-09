// The /code-review prompt: Claude Code's built-in review at its xhigh effort level, the one
// level kept here. A leading level word is still accepted, so the Claude Code habit of
// `/code-review xhigh <branch>` keeps working. No pi imports, so `make test-pi` covers it.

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

\`xhigh effort → 10 inline angles → dedup (no verify) → sweep → ≤15 findings\`

You are reviewing for **recall** at extra-high effort: catch every real bug. At
this level, catching real bugs matters more than avoiding false positives — a
missed bug ships. Err on the side of surfacing.

## Phase 0 — Gather the diff

Run \`git diff @{upstream}...HEAD\` (or \`git diff main...HEAD\` / \`git diff HEAD~1\`
if there's no upstream) to get the unified diff under review. If there are
uncommitted changes, or the range diff is empty, also run \`git diff HEAD\` and
include the working-tree changes in scope — the review often runs before the
commit. If a PR number, branch name, or file path was passed as an argument,
review that target instead. Treat this diff as the review scope.

## Phase 1 — Find candidates (5 correctness angles + 3 cleanup angles + 1 altitude angle + 1 conventions angle, up to 8 each)

Run **10 independent finder angles** in sequence yourself, in THIS context — do NOT spawn subagents for them. Each
surfaces **up to 8 candidate findings**. Do NOT let one angle's conclusions
suppress another's — if two angles flag the same line for different reasons,
record both.

### Angle A — line-by-line diff scan

Read every hunk in the diff, line by line. Then read the enclosing function for
each hunk — bugs in unchanged lines of a touched function are in scope (the PR
re-exposes or fails to fix them). For every line ask: what input, state, timing,
or platform makes this line wrong? Look for inverted/wrong conditions,
off-by-one, null/undefined deref, missing \`await\`, falsy-zero checks,
wrong-variable copy-paste, error swallowed in catch, unescaped regex metachars.

### Angle B — removed-behavior auditor

For every line the diff DELETES or replaces, name the invariant or behavior it
enforced, then search the new code for where that invariant is re-established.
If you can't find it, that's a candidate: a removed guard, a dropped error
path, a narrowed validation, a deleted test that was covering a real case.

### Angle C — cross-file tracer

For each function the diff changes, find its callers (grep for the symbol) and
check whether the change breaks any call site: a new precondition, a changed
return shape, a new exception, a timing/ordering dependency. Also check callees:
does a parallel change in the same PR make a call unsafe?

### Angle D — language-pitfall specialist

Scan for the classic pitfalls of the diff's language/framework — for example:
JS falsy-zero, \`==\` coercion, closure-captured loop var; Python mutable default
args, late-binding closures; Go nil-map write, range-var capture; SQL injection;
timezone/DST drift; float equality. Flag any instance the diff introduces.

### Angle E — wrapper/proxy correctness

When the PR adds or modifies a type that wraps another (cache, proxy, decorator,
adapter): check that every method routes to the wrapped instance and not back
through a registry/session/global — e.g. a caching provider holding a
\`delegate\` field that resolves IDs via \`session.get(...)\` instead of
\`delegate.get(...)\` will re-enter the cache or recurse. Also check that the
wrapper forwards all the methods the callers actually use.

### Reuse

The angles above hunt for bugs; this one and the next two hunt for cleanup in
the changed code. Flag new code that re-implements something the codebase
already has — grep shared/utility modules and files adjacent to the change,
and name the existing helper to call instead.

### Simplification

Flag unnecessary complexity the diff adds: redundant or derivable state,
copy-paste with slight variation, deep nesting, dead code left behind. Name
the simpler form that does the same job.

### Efficiency

Flag wasted work the diff introduces: redundant computation or repeated I/O,
independent operations run sequentially, blocking work added to startup or
hot paths. Also flag long-lived objects built from closures or captured
environments — they keep the entire enclosing scope alive for the object's
lifetime (a memory leak when that scope holds large values); prefer a
class/struct that copies only the fields it needs. Name the cheaper
alternative.

### Altitude

Check that each change fixes the root cause at the right depth rather than
patching a symptom with a fragile bandaid. Special cases layered on shared
infrastructure are a sign the fix isn't deep enough — prefer the simpler, more
general change to the underlying mechanism over adding special cases, and name
that change.

### Conventions (AGENTS.md / CLAUDE.md)

Find the instruction files that govern the changed code: the user-level
~/.pi/agent/AGENTS.md, the repo-root AGENTS.md or CLAUDE.md, plus any AGENTS.md,
CLAUDE.md or CLAUDE.local.md in a directory that is an ancestor of a changed
file (a directory's file only applies to files at or below it). Read each one
that exists, then check the diff for clear violations of the rules they state.

Only flag a violation when you can quote the exact rule and the exact line
that breaks it — no style preferences, no vague "spirit of the doc"
inferences. In the finding, name the file and quote the rule so the report
can cite it. If none applies, return nothing for this angle.

Cleanup, altitude, and conventions candidates use the same
\`file\`/\`line\`/\`summary\` shape; in \`failure_scenario\`, state the concrete
cost (what is duplicated, wasted, harder to maintain, or which rule file
is broken) instead of a crash. Correctness bugs always outrank cleanup,
altitude, and conventions findings when the output cap forces a cut.

## Phase 2 — Dedup only (no verify)

Pool all candidates. Dedup near-duplicates only (same defect, same location, same reason → keep one). Do NOT run verifiers; do NOT re-judge. Sort by severity. Do NOT drop on uncertainty.

## Phase 3 — Sweep for gaps

Take one more pass (same context — no subagent) as a fresh reviewer who has the deduplicated list. Re-read
the diff and enclosing functions looking ONLY for defects not already listed.
Do not re-derive or re-confirm anything already there — the job is gaps. Focus
on what the first pass tends to miss: moved/extracted code that dropped a guard
or anchor; second-tier footguns (dataclass default evaluated once, \`hash()\`
non-determinism, lock-scope shrink, predicate methods with side effects);
setup/teardown asymmetry in tests; config defaults flipped.

Surface **up to 8 additional candidates**, each naming a defect not already on
the list. If nothing new, return nothing from this phase — do not pad.

## Output

Target **at least 7 findings**. If fewer genuine findings exist, emit what you have — do not invent to hit the floor.

Report **at most 15 findings**, most-severe first, as a numbered list. Each
finding is two lines:

N. \`path/to/file.ext:123\` — one-sentence statement of the bug
   Fails when: concrete inputs/state → wrong output/crash

If more than 15 survive, keep the 15 most severe. If nothing survives, output
exactly \`(none)\`.`;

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
directly — correctness bugs and reuse/simplification/efficiency cleanups alike.
Skip any finding whose fix would change intended behavior, require changes well
outside the reviewed diff, or that you judge to be a false positive — note the
skip rather than arguing with it. Finish with a brief summary of what was fixed
and what was skipped.`;

export function buildReviewPrompt({ target, fix, comment }: ReviewArgs): string {
  return [target && `Review target: \`${target}\``, RECIPE, comment && POST_TO_GITHUB, fix && APPLY_FIXES]
    .filter(Boolean)
    .join("\n\n");
}
