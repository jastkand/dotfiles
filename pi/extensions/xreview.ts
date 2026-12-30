// /xreview: the combined xhigh code review, the same command name in Claude Code and pi.
// Raises the thinking level to xhigh for the review and puts the session's level back
// once that run settles.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { buildReviewPrompt, parseReviewArgs } from "./xreview-prompt.ts";

type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;

export default function registerXreview(pi: ExtensionAPI): void {
  let restore: { review: ThinkingLevel; session: ThinkingLevel } | undefined;

  pi.registerCommand("xreview", {
    description: "Review the current diff or a branch for bugs, risk, scale, tests and lean cleanups at xhigh effort",
    handler: async (args, ctx) => {
      if (!ctx.isIdle()) {
        ctx.ui.notify("The agent is busy; /xreview starts a run of its own", "warning");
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
