// /code-review: Claude Code's built-in review at xhigh effort, run in the current session.
// The review needs the xhigh thinking level, so the command raises the level for its own run
// and puts the session's level back once that run settles.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { buildReviewPrompt, parseReviewArgs } from "./code-review-prompt.ts";

type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;

export default function registerCodeReview(pi: ExtensionAPI): void {
  let restore: { review: ThinkingLevel; session: ThinkingLevel } | undefined;

  pi.registerCommand("code-review", {
    description: "Review the current diff or a branch for bugs and cleanups at xhigh effort",
    handler: async (args, ctx) => {
      if (!ctx.isIdle()) {
        ctx.ui.notify("The agent is busy; /code-review starts a run of its own", "warning");
        return;
      }
      const session = pi.getThinkingLevel();
      pi.setThinkingLevel("xhigh");
      const review = pi.getThinkingLevel();
      restore = review === session ? undefined : { review, session };
      pi.sendUserMessage(buildReviewPrompt(parseReviewArgs(args)));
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
