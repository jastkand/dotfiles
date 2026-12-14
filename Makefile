CLAUDE_DIR ?= $(HOME)/.claude
PI_DIR ?= $(HOME)/.pi/agent
PI_SKILL_LINKS = $(addprefix $(PI_DIR)/skills/,$(notdir $(wildcard ./skills/*)))

# Without this a bare `make` would run whatever target happens to come first, which is
# bootstrap -- and bootstrap reaches for brew. Plain `make` stays the harmless one: it
# only lays down configs, and installing packages stays a deliberate `make bootstrap`.
.DEFAULT_GOAL := install

TUIOS_DIR ?= $(HOME)/Library/Application Support/tuios

# Symlinks each path in $(1) into directory $(2). An installed real copy is replaced only when
# it matches the repo; one that differs stops the install so edits made there aren't lost.
define link_into
	@for src in $(1); do \
		src=$${src%/}; dst="$(2)/$$(basename "$$src")"; \
		if [ -e "$$dst" ] && [ ! -L "$$dst" ]; then \
			diff -rq "$$src" "$$dst" >/dev/null || { echo "$$dst differs from $$src: merge it into the repo first" >&2; exit 1; }; \
			rm -rf "$$dst"; \
		fi; \
		ln -sfn "$(CURDIR)/$${src#./}" "$$dst"; \
	done
endef

.PHONY: bootstrap install install-vim install-claude install-pi install-git install-zsh install-herdr install-tuios install-iterm2 install-brew check-brew test test-claude test-pi

# Fresh machine: packages first, then the configs that depend on them.
bootstrap: install-brew install

install: install-vim install-claude install-pi install-git install-zsh install-herdr install-tuios install-iterm2

test: test-claude test-pi

test-claude:
	@sh ./claude/statusline_test.sh

# The pi extension's tests: the pure modules, and the footer and the commands against a
# stubbed pi. bun is what pi itself runs on here.
test-pi:
	@command -v bun >/dev/null 2>&1 || { echo "test-pi: bun is required (https://bun.sh)"; exit 2; }
	@bun test ./pi/test

# --no-upgrade: install what is missing, never touch what is already there. Without it
# brew bundle treats "installed but outdated" as unsatisfied and upgrades it, which turns
# this into an unrelated system upgrade. Upgrading stays a deliberate `brew upgrade`.
install-brew:
	@command -v brew >/dev/null 2>&1 || { echo "brew not found: https://brew.sh"; exit 1; }
	@brew bundle install --no-upgrade --file=./Brewfile

# Non-destructive: lists what the Brewfile wants that is not installed yet.
check-brew:
	@command -v brew >/dev/null 2>&1 || { echo "brew not found: https://brew.sh"; exit 1; }
	@brew bundle check --no-upgrade --file=./Brewfile --verbose

# ~/.gitconfig is never overwritten: identity, gpg and lfs settings live there and exist
# only on the machine. Instead this repo's .gitconfig is pulled in via include.path, so
# the settings here actually apply while the machine-local ones stay put. The include is
# appended, so values here win over anything set earlier in ~/.gitconfig.
install-git:
	@cp ./.gitignore_global ~/.gitignore_global
	@git config --global core.excludesfile ~/.gitignore_global
	@git config --global --get-all include.path 2>/dev/null | grep -qxF "$(CURDIR)/.gitconfig" \
		|| git config --global --add include.path "$(CURDIR)/.gitconfig"

# ~/.vim is deliberately left alone: vim-plug installs itself to ~/.vim/autoload and its
# plugins to ~/.vim/bundle, and the old `rm -rf ~/.vim` deleted both on every run. .vimrc
# bootstraps plug.vim by itself when it is missing.
install-vim:
	@cp ./.vimrc ~/.vimrc

# ~/.zshrc is never overwritten, for the same reason ~/.gitconfig is not: tool installers
# (asdf, bun, LM Studio, ...) append their own blocks to it, and those are machine-local by
# nature. Instead ~/.zshrc becomes a stub that sources this repo's .zshrc, and since
# installers always append, whatever they add lands after it and still applies.
#
# A ~/.zshrc that is still a full config would source oh-my-zsh twice and re-run the prompt
# setup, so that case stops here with instructions rather than quietly breaking the shell.
install-zsh:
	@if [ ! -e $(HOME)/.zshrc ]; then \
		printf 'source %s/.zshrc\n' "$(CURDIR)" > $(HOME)/.zshrc; \
		echo "created ~/.zshrc sourcing $(CURDIR)/.zshrc"; \
	elif ! grep -qF '$(CURDIR)/.zshrc' $(HOME)/.zshrc; then \
		echo "~/.zshrc exists and does not source $(CURDIR)/.zshrc."; \
		echo "Keep only the machine-local lines in it -- PATH entries and blocks written by"; \
		echo "tool installers -- and put this line above them:"; \
		echo ""; \
		echo "    source $(CURDIR)/.zshrc"; \
		echo ""; \
		echo "Anything in ~/.zshrc worth having on every machine belongs in this repo's"; \
		echo ".zshrc instead. See the ZSH section of README.md."; \
		exit 1; \
	fi

# herdr keeps everything in one config.toml -- keybindings, theme, sidebar layout -- so
# like .vimrc this file is overwritten wholesale: the repo's copy is the source of truth.
# If you change settings from inside herdr, copy the file back into this repo. The reload
# at the end is best-effort: with no herdr installed or no server running there is simply
# nothing to reload.
install-herdr:
	@mkdir -p $(HOME)/.config/herdr
	@cp ./herdr/config.toml $(HOME)/.config/herdr/config.toml
	@herdr server reload-config >/dev/null 2>&1 || true

# tuios keeps its settings in one config.toml as well -- appearance, keybindings, dock -- and
# on macOS reads it from Application Support, not ~/.config. Same rule as herdr: the repo's
# copy is the source of truth and the installed one is overwritten wholesale. Note that
# `tuios set-config` and the in-app settings page write to the installed file, so copy it
# back here after changing settings that way. tuios watches the file and picks a save up by
# itself; the apply is a best-effort nudge for a running daemon.
#
# Machine-local settings -- [hosts], which name this machine's ssh aliases -- go in
# config.d/local.toml next to it instead. tuios reads every config.d/*.toml under config.toml,
# and this target never touches that folder.
install-tuios:
	@mkdir -p "$(TUIOS_DIR)"
	@cp ./tuios/config.toml "$(TUIOS_DIR)/config.toml"
	@tuios config apply >/dev/null 2>&1 || true

# iTerm2 dynamic profiles: iTerm2 watches the DynamicProfiles folder and hot-reloads it,
# so the profiles appear (or update) without a restart. Every iterm2/*.json is one profile
# (Herdr, Tuios). Editing a profile in iTerm2's GUI does NOT write back to the file -- edit
# the json in iterm2/ instead.
#
# PassOnControlClick is a global preference, not a profile setting: it lets ctrl-click
# reach apps that report the mouse (herdr opens links on ctrl-click) instead of opening
# iTerm2's context menu. Takes effect after an iTerm2 restart.
install-iterm2:
	@mkdir -p "$(HOME)/Library/Application Support/iTerm2/DynamicProfiles"
	@cp ./iterm2/*.json "$(HOME)/Library/Application Support/iTerm2/DynamicProfiles/"
	@defaults write com.googlecode.iterm2 PassOnControlClick -bool true

# Statusline + /my-usage + /xreview + standing preferences + skills. Leaves ~/.claude/statusline.conf
# alone (opt-in, see claude/statusline.conf.example) and patches only the statusLine key
# in settings.json.
#
# Preferences install as a user-level rule, not as ~/.claude/CLAUDE.md: rules in
# ~/.claude/rules/*.md load unconditionally in every project, exactly like the user
# CLAUDE.md does, so this repo can own its file outright while ~/.claude/CLAUDE.md stays
# free for hand-written notes that no `make` will ever clobber. rules/dotfiles.md is the
# same file pi loads as ~/.pi/agent/AGENTS.md, symlinked so an edit made from either
# harness's side lands directly in git.
#
# Each skills/<name>/ is a vendored upstream skill (see README). Skills installed from
# elsewhere (tatr) are left alone.
install-claude:
	@mkdir -p $(CLAUDE_DIR)/commands $(CLAUDE_DIR)/rules $(CLAUDE_DIR)/skills
	$(call link_into,./rules/*.md,$(CLAUDE_DIR)/rules)
	@cp ./claude/statusline.sh $(CLAUDE_DIR)/statusline.sh
	@cp ./claude/usage-refresh.sh $(CLAUDE_DIR)/usage-refresh.sh
	@chmod +x $(CLAUDE_DIR)/statusline.sh $(CLAUDE_DIR)/usage-refresh.sh
	$(call link_into,./claude/commands/*.md,$(CLAUDE_DIR)/commands)
	$(call link_into,./skills/*/,$(CLAUDE_DIR)/skills)
	@sh ./claude/patch-settings.sh $(CLAUDE_DIR)/settings.json

# pi: the same standing preferences and skills, plus the extension behind the footer's
# ticket and quota segments, /my-usage, the remember tool, /code-review, /exit and session
# titles. Everything is a symlink into this repo, so an edit in either place is the same edit
# and nothing here copies over a machine-local file.
#
# ~/.pi/agent/AGENTS.md is the rules file under pi's conventional name: pi loads exactly one
# context file per directory (AGENTS.override.md, then AGENTS.md, then CLAUDE.md) in every
# project, trust or not, so it plays the role ~/.claude/rules/dotfiles.md plays for Claude.
# Machine-local notes go in ~/.pi/agent/APPEND_SYSTEM.md, which pi loads alongside -- except
# that a project's .pi/APPEND_SYSTEM.md replaces it for that project. An existing real
# AGENTS.md stops the target rather than being replaced: it holds instructions by hand.
#
# ln -sfn cannot replace a real file or directory where a link goes: it exits 0 and, for a
# directory, nests the link inside it, so pi would go on loading the old copy. Those are
# refused as well, before anything is touched.
#
# The extension loads as ~/.pi/agent/extensions/dotfiles, a symlink to pi/extensions: pi
# discovers <dir>/index.ts one level deep and follows symlinks. `/reload` picks up an edit.
# Nothing else in ~/.pi/agent (settings.json, mcp.json, auth.json, herdr's extension) is
# touched.
install-pi:
	@if [ -e "$(PI_DIR)/AGENTS.md" ] && [ ! -L "$(PI_DIR)/AGENTS.md" ]; then \
		echo "$(PI_DIR)/AGENTS.md is a real file, not this repo's symlink."; \
		echo "Move what should hold on every machine into rules/dotfiles.md and the rest into"; \
		echo "$(PI_DIR)/APPEND_SYSTEM.md, remove the file, and rerun."; \
		exit 1; \
	fi
	@for link in "$(PI_DIR)/extensions/dotfiles" $(PI_SKILL_LINKS); do \
		if [ -e "$$link" ] && [ ! -L "$$link" ]; then \
			echo "$$link is a real file or directory, not this repo's symlink; move it away and rerun."; \
			exit 1; \
		fi; \
	done
	@mkdir -p "$(PI_DIR)/extensions" "$(PI_DIR)/skills"
	@ln -sfn "$(CURDIR)/rules/dotfiles.md" "$(PI_DIR)/AGENTS.md"
	@for d in ./skills/*; do ln -sfn "$(CURDIR)/skills/$$(basename "$$d")" "$(PI_DIR)/skills/$$(basename "$$d")"; done
	@ln -sfn "$(CURDIR)/pi/extensions" "$(PI_DIR)/extensions/dotfiles"
