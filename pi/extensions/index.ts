// dotfiles' pi extension: the footer ticket and quota segments, /my-usage, the remember
// tool with /memory, and /code-review. Installed as ~/.pi/agent/extensions/dotfiles, a
// symlink to this directory; `/reload` picks up an edit.

import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";
import { join } from "node:path";
import registerCodeReview from "./code-review.ts";
import registerMemory from "./memory.ts";
import registerMyUsage from "./my-usage.ts";
import { createQuotaSource } from "./quota-source.ts";
import registerStatusline from "./statusline.ts";

export default function (pi: ExtensionAPI) {
  const quota = createQuotaSource(join(getAgentDir(), "usage-cache.json"));
  registerStatusline(pi, quota);
  registerMyUsage(pi, quota);
  registerMemory(pi);
  registerCodeReview(pi);
}
