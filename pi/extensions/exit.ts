// /exit: quits pi the way /quit does, for fingers that leave a shell with exit.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function registerExit(pi: ExtensionAPI): void {
  pi.registerCommand("exit", {
    description: "Quit pi",
    handler: async (_args, ctx) => {
      // pi honours a shutdown an extension asks for only once the agent is idle, so stop it first.
      if (!ctx.isIdle()) ctx.abort();
      ctx.shutdown();
    },
  });
}
