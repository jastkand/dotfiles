// /code-review: the code-review skill's review, run at the xhigh thinking level. The skill is
// the single source of the instructions; the command only raises the level for its own run,
// passes the arguments through, and puts the session's level back once that run settles.

import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";

type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;

const SKILL = "code-review";

/** The instructions of a SKILL.md, without its frontmatter. */
export function skillBody(markdown: string): string {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, "");
}

export default function registerCodeReview(pi: ExtensionAPI): void {
  let restore: { review: ThinkingLevel; session: ThinkingLevel } | undefined;

  pi.registerCommand("code-review", {
    description: "Review the current diff or a branch for bugs and cleanups at xhigh effort",
    handler: async (args, ctx) => {
      if (!ctx.isIdle()) {
        ctx.ui.notify("The agent is busy; /code-review starts a run of its own", "warning");
        return;
      }
      const skill = ctx.getSystemPromptOptions().skills?.find((candidate) => candidate.name === SKILL);
      if (!skill) {
        ctx.ui.notify(`The ${SKILL} skill is not installed; run make install-pi`, "warning");
        return;
      }
      const body = skillBody(readFileSync(skill.filePath, "utf8"));
      const session = pi.getThinkingLevel();
      pi.setThinkingLevel("xhigh");
      const review = pi.getThinkingLevel();
      restore = review === session ? undefined : { review, session };
      // The request goes through unread, as it does for /skill:code-review: the skill's own
      // text says how to read it.
      pi.sendUserMessage(`${body.trim()}\n\n${args.trim() || "xhigh"}`);
    },
  });

  pi.on("agent_settled", () => {
    const pending = restore;
    restore = undefined;
    // A level changed by hand during the review is left alone.
    if (pending && pi.getThinkingLevel() === pending.review) pi.setThinkingLevel(pending.session);
  });
  pi.on("session_shutdown", () => {
    restore = undefined;
  });
}
