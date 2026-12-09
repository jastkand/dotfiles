// /my-usage: the GLM plan quota as a table, in the transcript and outside the model's
// context, so it costs no tokens.

import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { QuotaSource } from "./quota-source.ts";
import { usageTable } from "./zai-quota.ts";

const ENTRY = "my-usage";

export default function registerMyUsage(pi: ExtensionAPI, quotaSource: QuotaSource): void {
  pi.registerCommand("my-usage", {
    description: "Show GLM plan quota: percent used per window and time until reset",
    handler: async (_args, ctx) => {
      const quota = await quotaSource.get(ctx, { force: true });
      if (!quota) {
        ctx.ui.notify("No quota data: no Z.ai credential is usable, or the quota request failed", "warning");
        return;
      }
      const lines = usageTable(quota, Math.floor(Date.now() / 1000));
      pi.appendEntry(ENTRY, { lines });
      if (ctx.mode !== "tui") ctx.ui.notify(lines.join(" | "), "info");
    },
  });

  pi.registerEntryRenderer(ENTRY, (entry, _options, theme) => {
    const { lines } = entry.data as { lines: string[] };
    return new Text(lines.map((line) => theme.fg("dim", line)).join("\n"), 0, 0);
  });
}
