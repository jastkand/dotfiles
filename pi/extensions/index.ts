// dotfiles' pi extension: the footer ticket and quota segments, /my-usage, the remember
// tool with /memory, /xreview, /exit, and session titles. Installed as ~/.pi/agent/extensions/dotfiles, a
// symlink to this directory; `/reload` picks up an edit.

import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import registerXreview from "./xreview.ts";
import registerExit from "./exit.ts";
import registerMemory from "./memory.ts";
import registerMyUsage from "./my-usage.ts";
import { createQuotaSource } from "./quota-source.ts";
import registerSessionTitle from "./session-title.ts";
import registerStatusline from "./statusline.ts";

export default function (pi: ExtensionAPI) {
  const quota = createQuotaSource();
  registerStatusline(pi, quota);
  registerMyUsage(pi, quota);
  registerMemory(pi);
  registerXreview(pi);
  registerExit(pi);
  registerSessionTitle(pi);
}
