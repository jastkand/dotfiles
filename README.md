## Install

```sh
make bootstrap      # fresh machine: brew packages, then configs
make                # configs only (vim + claude + pi + git + zsh + herdr)
make install-claude
make install-pi     # ~/.pi/agent: the same rules and skills, plus the footer, memory
                    # and /xreview extension -- all symlinks into this repo
make install-git    # ~/.gitignore_global, plus an include.path entry so this repo's
                    # .gitconfig applies. ~/.gitconfig itself is never overwritten:
                    # identity, gpg and lfs settings are machine-local
make install-zsh    # a ~/.zshrc that sources this repo's .zshrc. Same idea: ~/.zshrc
                    # itself is never overwritten, tool installers keep appending to it
make install-herdr  # ~/.config/herdr/config.toml, overwritten wholesale
make install-tuios  # ~/Library/Application Support/tuios/config.toml, overwritten wholesale
make install-iterm2 # iTerm2 "Herdr" and "Tuios" profiles as dynamic profiles, hot-reloaded
make check-brew     # what the Brewfile wants that is not installed yet
make install-brew   # installs only what is missing, never upgrades
make test
```

`Brewfile` lists the tools these configs assume — nothing is version-pinned there, and
there is no `.tool-versions`: asdf keeps runtime versions in each project. GUI apps are
listed but commented out, since brew will not take over an app installed by hand; see the
notes in the file.

## Claude Code

```sh
make install-claude
```

Copies into `~/.claude/`:

- `rules/dotfiles.md` — standing preferences, loaded into every session in every project
- `statusline.sh` — `<model> (<effort>) | <dir> | <branch> | <ticket> | <usage>`
- `usage-refresh.sh` — background helper caching `/usage` into `~/.claude/usage-cache.json`
  (or the Z.ai quota endpoint, when `ANTHROPIC_BASE_URL` points at Z.ai)
- `commands/my-usage.md` — `/my-usage`, reads that cache and reports subscription limits
- `commands/xreview.md` — `/xreview`, the combined review recipe, the same command
  the pi extension registers; named `xreview` rather than `/code-review` because
  Claude Code ships its own `/code-review` skill
- `skills/ponytail-audit/`, `skills/ponytail-review/` — `/ponytail-audit` and
  `/ponytail-review`, vendored from upstream; see [Vendored skills](#vendored-skills)

`settings.json` is not overwritten: only its `statusLine` key is patched in with `jq`, so
`model`, `theme`, `effortLevel` and `enabledPlugins` stay machine-local. Requires `jq`.

### Standing preferences

`rules/dotfiles.md` holds the rules that should hold everywhere — git/PR etiquette, `gh`
over the GitHub MCP tools, never reading or inlining secrets, and what `- kapish?` means.
Both harnesses load it, and its wording is harness-neutral except for the one bullet that
cannot be: how `- kapish?` is written to memory.

For Claude Code it installs to `~/.claude/rules/dotfiles.md` as a **symlink** to `rules/dotfiles.md` in
this repo, so the two are always the same file: an edit made in either place shows up in both,
and `make install-claude` can never clobber one with the other. User-level rules load
unconditionally in every project, the same as `~/.claude/CLAUDE.md` would, but keep the two
concerns apart: this repo owns `rules/dotfiles.md`, while `~/.claude/CLAUDE.md` is never
written by this repo and stays free for machine-local notes. Rules that only apply to one
codebase belong in that repo's own `CLAUDE.md`.

Not to be confused with `~/.claude/projects/<project>/memory/`: those files are per-project,
written by Claude as it works, and not managed by this repo.

### Vendored skills

`skills/` holds skills copied in from elsewhere instead of written here, installed as
user-level skills so `/ponytail-audit` and `/ponytail-review` work in every project without
the ponytail plugin. Both are report-only: ranked findings, no code changes.

Each `SKILL.md` is a byte-for-byte copy of the same path under `skills/` in
[DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) at commit `ebd8654`
(2026-11-22). Fix things upstream and re-vendor rather than patching here; to see what changed:

```sh
for s in ponytail-audit ponytail-review; do
  curl -fsSL "https://raw.githubusercontent.com/DietrichGebert/ponytail/main/skills/$s/SKILL.md" \
    | diff - "skills/$s/SKILL.md"
done
```

`make install-claude` copies each skill directory into the existing `~/.claude/skills/`, so a
skill that came from elsewhere (`tatr`) is left alone. `make install-pi` symlinks the same
directories into `~/.pi/agent/skills/`: pi implements the same Agent Skills spec, so the files
need no changes.

### Ticket extension (opt-in)

The ticket segment renders nothing until configured, so the statusline is safe to install
anywhere. To turn it on, copy `claude/statusline.conf.example` to either scope:

| Path | Scope |
| --- | --- |
| `<repo>/.claude/statusline.conf` | per project — wins over everything below |
| `<main checkout>/.claude/statusline.conf` | reached from inside a linked worktree |
| `~/.claude/statusline.conf` | machine-wide fallback |

The middle row matters because `git worktree add` only populates tracked files, and this
config is usually gitignored — so a worktree starts without one and would otherwise show no
ticket at all. The lookup falls back to the main checkout via `git rev-parse --git-common-dir`,
while a conf placed inside the worktree still wins if you want to override it there.

```sh
TICKET_PREFIX=PROJ
TICKET_URL=https://linear.app/your-workspace/issue/{ticket}
```

The prefix is matched case-insensitively against the session name first, then the git branch —
`feature/proj-1234-add-thing` becomes a clickable `PROJ-1234`. Drop `TICKET_URL` to show the bare
id. `CLAUDE_STATUSLINE_TICKET_PREFIX` / `CLAUDE_STATUSLINE_TICKET_URL` override both files
(`PI_STATUSLINE_TICKET_PREFIX` / `PI_STATUSLINE_TICKET_URL` for pi, which reads the same
files).

`TICKET_PREFIX` also takes a comma-separated list — `TICKET_PREFIX=PROJ,ENG` — for a repo whose
branches carry keys from more than one project. All of them share the single `TICKET_URL`, which
is what trackers like Linear and Jira want anyway, since only the project key differs. When a
branch mentions two of them, the one appearing first in the branch wins, not the one listed
first in the conf.
Conf files are parsed as `KEY=VALUE`, never sourced, so an untrusted repo's config cannot
execute anything.

Anything missing degrades quietly, never into a broken link: no config, no prefix, or a prefix
that doesn't match the branch hides the segment entirely; a prefix with no usable `TICKET_URL`
shows the plain id.

### Tests

```sh
make test   # == make test-claude + make test-pi
```

`claude/statusline_test.sh` renders the statusline against a fake `$HOME` and a throwaway git
repo, covering the config precedence chain, every incomplete-config case, and `patch-settings.sh`.
It touches nothing outside its temp dir.

`pi/test/dotfiles.test.ts` (`bun test`) covers the extension — the same conf, ticket, quota
and memory cases, plus the footer and the commands against a stubbed pi — so the two
statuslines are held to one behaviour. `pi/test/session-title.test.ts` covers the titler the
same way, against a stubbed model registry.

## Pi

```sh
make install-pi
```

Symlinks into `~/.pi/agent/`, nothing copied and nothing else touched (`settings.json`,
`mcp.json`, `auth.json` and herdr's own extension stay as they are):

- `AGENTS.md` → `rules/dotfiles.md`. pi loads exactly one context file per directory —
  `AGENTS.override.md`, then `AGENTS.md`, then `CLAUDE.md` — from the agent directory in every
  project, trust or not, so this is the user-level rules file under pi's conventional name.
  An existing real `AGENTS.md`, extension directory or skill directory stops the target
  instead of being replaced. Machine-local notes go in `~/.pi/agent/APPEND_SYSTEM.md`, which
  pi loads alongside; note that a project's `.pi/APPEND_SYSTEM.md` *replaces* it for that project.
- `skills/<name>` → `skills/<name>` for each vendored skill.
- `extensions/dotfiles` → `pi/extensions/`, whose `index.ts` loads:

  - **Footer segments.** pi's built-in footer already shows the folder, branch, model and
    thinking level. The extension adds the ticket id (same `statusline.conf`, same lookup
    order and detection rules as the Claude statusline, as an OSC 8 link when `TICKET_URL` is
    set) and the GLM plan quota (`S:<pct>% (<countdown>) · W:<pct>%`, yellow from 70% and red
    above 90%) through
    `ctx.ui.setStatus`, so they land on the footer's status row and keep working across pi
    upgrades. The quota comes from the same Z.ai endpoint `usage-refresh.sh` reads, at most
    once a minute per session.
  - **`/my-usage`** prints the quota table into the transcript without entering the model's
    context, so it costs no tokens. There is no `/usage` fallback: it is Z.ai-only.
  - **`remember`** and **`/memory`.** pi has no built-in memory, so `- kapish?` relies on a tool
    the model calls: `remember` appends a dated note to `~/.pi/agent/memory/<topic>.md`
    (`feedback.md` by default; `replace` updates an existing note, `forget` deletes one), and
    every later session gets all notes injected into its system prompt as a `<memory>`
    section. `/memory` shows what is loaded. The files are plain Markdown, editable by hand.
  - **`/xreview`** runs a combined xhigh review in the current session, merging Claude
    Code's multi-angle review with `ponytail-review`'s risk, scale, test, lean and
    verification checks: `/xreview xhigh <branch>` (the leading level word is optional)
    hunts
    across bugs, removed invariants, data flow, pitfalls, wrappers, security/data loss,
    load-calibrated scale, missing tests, lean/reuse, efficiency, altitude and repo
    conventions, sweeps for gaps, verifies every candidate against the code, and reports at
    most 15 numbered findings grouped into Must fix / Should fix / Nice to have — with
    `--fix` to apply them and `--comment` to post them to a GitHub PR through `gh`. The run
    gets the xhigh thinking level; the session's own level returns once it settles.
    Claude Code's `/xreview` (`claude/commands/xreview.md`) is the same recipe, so the
    name matches in both harnesses.
  - **Session titles.** An unnamed session gets a title from its first real request, written
    by the session's model in a side call beside the agent, usually before the first run
    ends. A name set by hand always wins, before and during the call, and a `/name`
    or a clear ends the naming for that session. Greetings and follow-ups ("ok", "go on")
    name nothing, a `/skill` invocation is titled by its arguments, and a resumed session is
    named after what it started with. It runs in interactive sessions only; a failed call is
    reported once and the next request tries again. pi puts the name into its terminal title
    itself, which is what the tuios pane shows, and the title keeps ticket ids as written, so
    the footer's ticket segment can come from it. **`/title`** writes a new title from the
    first and latest requests, replacing any name, and takes over from an automatic call still
    in flight.
  - **`/exit`** quits pi like `/quit`, for fingers that leave a shell with `exit`. pi honours
    a shutdown an extension asks for only once the agent is idle, so a running agent is
    stopped first, as `/quit` does.

  The plan key is resolved from pi's own credentials and goes straight into a request header;
  it is never read from a file or printed. `/reload` picks up an edit to any of the above.

Not migrated, because pi needs none of them: the `gopls-lsp` plugin, `CLAUDE_CODE_AUTO_MODE_SERVER`
and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` (`enableAnalytics` is off by default). Model,
thinking level and theme are already set in `~/.pi/agent/settings.json`; the Claude
`API_TIMEOUT_MS` and `CLAUDE_CODE_AUTO_COMPACT_WINDOW` correspond to `retry.provider.timeoutMs`
and `compaction.reserveTokens` if you want the same values. herdr's agent-state integration
for pi is the extension it installs itself in `~/.pi/agent/extensions/`.

## Herdr

```sh
make install-herdr
```

Copies `herdr/config.toml` into `~/.config/herdr/config.toml`. herdr keeps everything in that
one file — keybindings, theme, sidebar layout — so, like `.vimrc`, it is overwritten
wholesale: edit the copy in this repo, not the installed one. If you change settings from
inside herdr, copy the file back here:

```sh
cp ~/.config/herdr/config.toml ./herdr/config.toml
```

The target then reloads the running server's config (best-effort: no herdr, nothing to
reload). herdr itself comes from the Brewfile — a plain homebrew-core formula.

## Tuios

```sh
make install-tuios
```

Copies `tuios/config.toml` into `~/Library/Application Support/tuios/config.toml` (on macOS
tuios reads it from there, not `~/.config`). Same rule as herdr: overwritten wholesale, the
repo's copy is the source of truth. `tuios set-config` and the in-app settings page (`,` in
window mode) write to the installed file, so after changing settings that way copy it back:

```sh
cp ~/Library/Application\ Support/tuios/config.toml ./tuios/config.toml
```

tuios watches the file, so an install takes effect without a restart.

What it sets beyond the gruvbox theme, tiled startup and the daemon: which mode you are in
is visible at a glance. The dock's mode pill shows `WINDOW` / `TERM` even while tiling is
on, and the focused pane's border is yellow in window mode (keys manage panes) and green in
terminal mode (keys go to the program). ⌥[ / ⌥] step to the previous / next workspace that
has panes, in both modes, next to the stock ⌥1–⌥9. ⌘K clears the focused pane — scrollback
and the rows above the prompt — through `tuios clear-history --screen`, bound as a `shell`
command key on super+k; ctrl+k stays the shell's kill-line.

Machine-local settings stay out of this file. `[hosts]` — the machines tuios links to over ssh,
by their `~/.ssh/config` alias — goes in `config.d/local.toml` next to the installed
`config.toml`. tuios reads every `config.d/*.toml` underneath `config.toml`, and
`make install-tuios` never touches that folder. `tuios hosts add` writes a new host to the
file that already holds `[hosts]`. On a machine with no `local.toml` yet, it may write the host
into `config.toml` instead; move it over before copying `config.toml` back into the repo.

The Claude Code hooks that report agent state to tuios are not part of this config: they
live in `~/.claude/settings.json`, written by `tuios integration install claude-code`.

## ZSH

```sh
make install-zsh
```

`~/.zshrc` is never overwritten -- for the same reason `~/.gitconfig` is not. Tool
installers (asdf, bun, LM Studio, the odd `curl | sh`) append their own blocks to it, and
those are machine-local by nature: they hardcode paths that exist on one machine. Fighting
that with a copied file means losing those blocks on every `make`.

So `~/.zshrc` becomes a stub whose real job is to pull in this repo's `.zshrc`:

```zsh
source /path/to/dotfiles/.zshrc

# machine-local below: PATH entries, tool installer blocks, one-off aliases
export PATH="$PATH:$HOME/.lmstudio/bin"
```

Because installers always *append*, whatever they add lands after the sourced config and
still applies. Drift collects in the stub instead of diverging from the repo copy.

The target only creates the stub when `~/.zshrc` is missing, and otherwise checks that the
`source` line is there. An existing full `~/.zshrc` -- one that sources oh-my-zsh itself --
stops the target with instructions rather than being appended to, since sourcing oh-my-zsh
twice re-runs the prompt setup. Migrating is a one-time manual edit: keep the machine-local
lines, move anything worth having everywhere into this repo's `.zshrc`, and put the
`source` line above the rest.

### Git branch and worktree helpers

`gwbd [-f|-ff] <branch>...` deletes branches that are checked out in a worktree, which
plain `git branch -D` refuses to do -- it removes each branch's worktree first, then deletes
them all in one `git branch -D`. A worktree whose directory was deleted by hand is pruned.
The branch of the main worktree, and any worktree you are currently standing in, are never
touched.

Force comes in the same two levels `git worktree remove` uses: `-f` removes a worktree
holding uncommitted or untracked files, and `-ff` also overrides a lock. Claude Code locks
every worktree it opens for a session, so `-ff` is what a branch left behind by a finished
session needs.

Install guide: https://github.com/robbyrussell/oh-my-zsh

List of themes: https://github.com/robbyrussell/oh-my-zsh/wiki/themes

Plugin for highlighting command: https://github.com/zsh-users/zsh-syntax-highlighting/blob/master/INSTALL.md#oh-my-zsh

## Agnoster theme

Font — **JetBrainsMonoNL Nerd Font Mono**: JetBrains Mono patched with Nerd Font icons
(https://www.nerdfonts.com/), without ligatures, icons one cell wide. Installed by the
Brewfile, or on its own:

```sh
brew install --cask font-jetbrains-mono-nerd-font
```

The dynamic profiles below already use it (`JetBrainsMonoNLNFM-Regular 12`); for any other
profile pick it in iTerm: CMD+i -> Text -> Font.

Alternatives: Powerline fonts (https://github.com/powerline/fonts), of which
FiraMono (https://github.com/powerline/fonts/tree/master/FiraMono).

Gruvbox: https://github.com/morhetz/gruvbox

## iTerm 2 Preferences

### Herdr and Tuios profiles

```sh
make install-iterm2
```

Every `iterm2/*.json` is installed as a dynamic profile. Both share the same colors and
font; they differ in key handling.

Installs `iterm2/Herdr.json` as an iTerm2 **dynamic profile**: iTerm2 watches
`~/Library/Application Support/iTerm2/DynamicProfiles/` and hot-reloads it, so the
profile appears and updates without a restart. The file carries the keyboard mappings
that make herdr's chords work in iTerm2 (⌘K → ctrl+k, ⌥⇧[/] → kitty-encoded alt+shift
brackets, ⌘←/⌘→ → Home/End) — without them iTerm2 composes `”`/`’` or sends `^A` and
herdr never sees the keys.

`iterm2/Tuios.json` is for tuios (https://tuios.dev/), whose chords are mostly Option-based
(`opt+1`–`9` workspaces, `opt+h/j/k/l` preselect, `opt+esc` out of terminal mode). So the
left Option key sends Esc+ (right Option stays normal, for typing composed characters).
⌥←/→/↑/↓ send the xterm alt+arrow sequences (`ESC [1;3D` and so on) that tuios reads as
`alt+left` etc. — its pane-focus keys in terminal mode — instead of the Herdr profile's
`Esc b`/`Esc f` word jumps. ⌥[ and ⌥] send kitty-encoded alt+[ / alt+] (`ESC [91;3u`,
`ESC [93;3u`) for tuios's workspace cycling: with Esc+ they would otherwise go out as a bare
`ESC [` / `ESC ]`, the start of an escape sequence. ⌘K sends kitty-encoded super+k
(`ESC [107;9u`) instead of running iTerm2's own Clear Buffer, which tuios would never see.
The other herdr-specific chords are left out. The
remaining mappings are plain text editing: ⌘←/⌘→ → Home/End, ⌘⌫ → ctrl+u, ⌥⌫ and
forward-delete. Keymaps are still provisional.

A tab that is already open does not always pick up a changed profile: once a tab's own
settings were touched (Edit Session, ⌘+/⌘− font size) it keeps the copy it had. If a new key
mapping does nothing, re-apply the profile to the tab or open a new one.

Editing a profile in iTerm2's GUI does **not** write back to the file. Change settings
by editing the json in `iterm2/` (the repo's copy is the source of truth), or re-export the
profile from iTerm2 and re-apply the two hand edits the file needs: regenerate the `Guid`
(it must not duplicate a regular profile's, or iTerm2 silently ignores the dynamic one)
and keep the JSON wrapped in `{"Profiles": [...]}`.

The target also turns on iTerm2's global "Ctrl-click reported to apps" preference
(`PassOnControlClick`). herdr captures the mouse and opens links — such as the statusline's
ticket link — on **ctrl-click**, not ⌘-click; without this, iTerm2 turns ctrl-click into a
context-menu click and herdr never sees it. Restart iTerm2 once after the first install.

### Set up theme

Gruvbox theme for iterm2 and others: https://github.com/morhetz/gruvbox-contrib

- Download preset from link above
- CMD+i -> Colors -> Import...
- Make sure to override the default profile on General tab

![](https://monosnap.com/file/TfT2Al997aNhU8YvCZMIjWoDq9CCgX.png)

### "Cmd-Left/Right doesn't work"

- CMD+i -> Keys tab with its sub-tab Key Mappings
- Click Presets...
- Choose Natural Text Editing
