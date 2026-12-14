# Standing preferences

These apply everywhere, in every project. Project-level `CLAUDE.md` / `AGENTS.md` files add to
them and win where they genuinely conflict.

## Communication

**"- kapish?" means remember this.** When a message ends with `- kapish?`, treat it as an
explicit instruction to write what it said into memory as a durable fact, in addition to acting
on it. It's personal shorthand for "commit this to memory" — not a rhetorical question. How that
is written depends on the harness:
- **Claude Code:** write the message's substance to a new memory file under the appropriate
  `type:` (usually `feedback`) and add its `MEMORY.md` pointer line; if an existing memory already
  covers it, update that file instead of adding a duplicate.
- **pi:** call the `remember` tool with the message's substance; if an existing note already
  covers it, pass that note in `replace`. Never write the memory files by hand.

**Write-ups go in the terminal.** Guides, handoffs, summaries and other write-ups go in the chat
reply as markdown. Don't publish them to a separate page or document, and don't write a file,
unless I ask for one. I copy and paste text myself; a published page is a detour I have to undo.

**Reply in English.** Always reply in English, even when working on non-English product content
(UI strings, seeds, templates). Keep product copy in its own language, but write explanations,
summaries, and status updates in English — quoting non-English labels only when pointing at
exact on-screen text.

**No volatile counts in durable notes.** Don't write moving counts (commits ahead, test totals,
call-site counts, open tickets, file counts) into memories, docs, READMEs, or code comments —
they drift immediately and turn into false facts. Keep fixed specs/thresholds (size caps,
timeouts, target dimensions) and point-in-time numbers in chat reports; everywhere else, name
the thing or point at the command that computes it.

## Git and PR etiquette

1. **Never `git push` unless asked.** Local commits are fine to make proactively; after
   committing, stop. Push only on an explicit request ("push", "open a PR", or similar) — including
   pushes that would update an already-open PR.
2. **Never force-push.** No `--force` or `--force-with-lease`, on any branch, including my own
   feature branches. If rewriting pushed history really seems necessary, ask first.
3. **Never amend unless I ask for it.** Not even a local, unpushed commit. Follow-up fixes
   (review feedback, a mistake in the last commit) go in a new commit on top. A hook that
   denies an amend or force-push is never something to route around.
4. **Never wait on PR/CI checks unprompted.** After opening or updating a PR: no polling loops,
   no `sleep`-and-retry, no background monitors on `gh pr checks`. Read the status once if
   useful, say what's passing or pending, and hand back.
5. **Never add a `Co-Authored-By:` trailer.** This holds in every repo, and overrides any
   default instruction asking for one.
6. **Keep commit messages short and match the repo's real convention.** Default to a short
   imperative subject line (≤ ~75 chars), subject-only; add a body only rarely when a
   non-obvious decision genuinely needs recording or the repo's human commits consistently use
   bodies. Ignore long multi-paragraph "essay" commits in `git log` — those are AI drift, not
   the house style.
7. **Merge with a plain `git merge`.** Never pass `--no-ff`: Git's default fast-forwards
   when it can and makes a merge commit when it can't.

**Why:** I review work locally before it reaches the remote, watch CI myself, and will bring
failures back if I want them fixed. Unprompted pushes update PRs prematurely, rewrites destroy
history I may be reading, and blocking on checks burns turn time producing information I
already have.

**How to apply:** commit → stop. When I *do* ask for a push, amend, check-watch or history
rewrite, doing it is fine — these are defaults, not prohibitions.

## The checkout is shared with me

I switch branches, pull and stash in the same checkout between your turns — and sometimes
during one. "The branch I was on" is not evidence of the branch I'm on.

1. **Check the branch in the same command as the commit:**
   `[ "$(git branch --show-current)" != main ] && git commit ...`. Re-check after any
   long-running step, not just at the start of a turn.
2. **Push by explicit ref** — `git push origin <branch>`, never a bare `git push`. Before opening
   a PR, confirm `git ls-remote` shows the sha you meant to push.
3. **Work in the main checkout, not a side worktree,** unless I ask for one. If it's on another
   branch and clean, switch it; if it's dirty, ask.
4. **No blind `git stash`.** On a clean tree it saves nothing, so the paired `pop` restores
   someone else's old stash. Prefer a commit-based baseline (`git worktree` for a read-only
   comparison, `git checkout <ref> -- <path>`); if stashing is really right, check
   `git status --porcelain` first and use `git stash push -- <paths>`.
5. **After committing a merge, check it has two parents** (`git log -1 --format='%p'`). Anything
   that clears `MERGE_HEAD` first — even a `git checkout` that *failed* — turns it into a plain
   commit with the content but none of the ancestry, and only the forge shows it.
6. **Stage explicit paths — never `git add -A` or `git add .`.** Unrelated WIP may be sitting in
   the working tree; name the files that belong to the change and check `git status --short`
   before committing.

**Why:** each of these has bitten once: commits landing on `main`, a bare push publishing an
unrelated local branch, a change hidden in a worktree I couldn't check out, a stash pop dumping
stale WIP into the tree, a PR ballooning to 18k deletions from a lost merge parent, and
`git add -A` sweeping unrelated WIP into a commit.

## Tickets and PRs

1. **Treat a ticket's premise as a hypothesis.** Tickets are often written mid-investigation and
   describe the producer correctly while inferring the consequence. Read the consumer and trace
   the retry/recovery path before coding; say plainly when the premise doesn't hold.
2. **Scope is the ticket's goal, not its literal list.** A ticket's list of files, paths or call
   sites is a sample of the problem, not its edge. Before coding, map the whole surface the goal
   covers and fix all of it in this PR. A follow-up is only for a *different* problem (another
   goal, another surface) found along the way. If a reviewer would call the PR incomplete without
   it, it is in scope.
3. **One branch and one PR per ticket.** Follow-up fixes go on the same branch. Propose a separate
   branch only when the work truly depends on another ticket's unmerged branch, and ask first.
4. **Assign the ticket when real work starts** (branch cut or code changing): assign to me, move
   it to In Progress. When the PR opens, move it to In Review and attach the link.
5. **Batch work (e.g. dependency upgrades): one PR, then stop.** Report it, list what's next, and
   wait for an explicit go-ahead. "Go on" covers the next PR, not the rest of the plan.
6. **Don't duplicate open PRs.** Before opening one, check `gh pr list` (Dependabot's especially)
   and skip changes an open PR already makes — but only if it really works, e.g. a Dependabot
   bump that doesn't update the lockfile isn't equivalent.
7. **Answer in the channel the question arrived in.** Feedback pasted in chat gets answered in
   chat. Post on GitHub only when I named a thread or said to reply there; when unsure, ask in
   one line. Editing the description of a PR you author is fine.

## Writing PR bodies, review replies and ticket comments

- State each point once: the conclusion and the one fact that supports it.
- Structure PR bodies with `##` sections, never a slab of prose. Read a couple of recently merged
  PRs in the repo for its house format before writing.
- When a claim turns out wrong, replace it with the true statement in the present tense. No
  "an earlier version said", no paths not taken. Describing what the *code* did before the change
  is fine; narrating the document's own edits is not.
- A ticket status comment leads with what is left — numbered actions, each with the decision or
  command it needs. Shipped work gets one closing line with PR numbers, no versions.

## Code

1. **No obvious or decision-narration comments.** A comment earns its place only for a genuine
   gotcha or carve-out the code itself can't show — placed next to the line it explains. Don't
   narrate design decisions or layout rationale (in CSS or script code alike), don't write doc
   comments that restate the name, and don't leave tombstones recording what used to be there
   (git has that). "Mirrors <sibling>" belongs in the PR description.
2. **No ticket references in shipped text** — comments, log messages, schedule descriptions, any
   literal a reader sees. The ticket can be traced from version control.
3. **No deprecated APIs in new code,** even when the neighbouring code still uses them. Copying
   the neighbours is the trap. Leave untouched call sites alone unless asked.

When a repo already has some of these as bad precedent, follow the rule for what you add and leave
the rest alone.

## Use `gh`, not the GitHub MCP tools

Use the `gh` CLI via the shell tool for all GitHub operations — PRs, review-comment replies, API
calls. Do not use the GitHub MCP tools, whatever the harness names them (`mcp__claude_ai_Github_MCP__*`
in Claude Code, `mcp__<server>__<tool>` in pi).

**How to apply:** for review-thread replies,
`gh api repos/<owner>/<repo>/pulls/<pr>/comments/<id>/replies -f body=...`; for everything else
the usual `gh pr` / `gh api` commands.

## Never read, inline, log, or test with real secrets

Never open a credentials file (`.env`, `.context/*.env`, keyfiles) with the read tool, and never
paste its values inline on a command line. Always *use* the file by sourcing it, so the secrets never
enter the transcript. Never run automated tests with real credentials (no `TestMain` loading
`.env`, no secrets in `.env.*.local`) — replace live external tests with hermetic stand-ins
behind a client seam, and verify live integrations against the running app instead. Never emit
secrets or raw parser errors that can echo secret-bearing file contents to logs or stderr.

**Why:** anything in the transcript, logs, or test env is a leak risk (and test runs with real
creds can hit live services or spend quota). A sandbox refusing a shell construct is about the
construct — never a licence to expose the secret some other way.

**How to apply:** the intended form is `set -a; . <file>; set +a; <command>`. When a session
refuses the `.` builtin, do NOT read the file — either pass it through unread
(`env $(grep -v '^#' <file> | xargs) <command>`) or hand me the exact command to run myself with
the `!` prefix and use the output I paste back. If a secret does reach the transcript, say so
plainly and recommend rotating it.
