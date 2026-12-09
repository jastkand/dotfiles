// Durable memory for pi, which has none built in: a `remember` tool the model calls, and
// the saved notes injected into the system prompt of every later run. The notes are plain
// Markdown under <agent dir>/memory/ that can be read and edited by hand; `/memory` shows
// what is currently loaded.

import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { homedir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { appendNote, buildMemorySection, forgetNote, listMemoryFiles, memoryFileName, replaceNote, type MemoryFile } from "./memory-store.ts";

const SECTION = "memory";
const NOTES_ENTRY = "memory-notes";

export default function registerMemory(pi: ExtensionAPI): void {
  const memoryDir = join(getAgentDir(), "memory");
  const notePath = (file: string | undefined) => join(memoryDir, memoryFileName(file));
  const load = (): MemoryFile[] => listMemoryFiles(memoryDir);

  pi.on("before_agent_start", async (event) => {
    const section = buildMemorySection(load());
    // A named section, not appended prompt text: pi patches only the changed section into
    // the conversation, so a new note does not invalidate the cached prompt prefix.
    if (section) (event.systemPromptOptions.sections ??= {})[SECTION] = section;
  });

  pi.registerTool({
    name: "remember",
    label: "Remember",
    description:
      "Save a durable note that is loaded into every later session. Use it when the user states a preference, correction or fact that should hold across sessions; a message ending with \"- kapish?\" is an explicit request to. Pass `replace` with wording from an existing note to update that note instead of adding a duplicate, or `forget` to delete one.",
    promptSnippet: "Save, update or delete a durable note for all future sessions",
    promptGuidelines: [
      "Use remember for preferences and corrections that should hold in later sessions; never write the memory files by hand with edit or write.",
    ],
    parameters: Type.Object({
      text: Type.Optional(Type.String({ description: "The note: one or two sentences, phrased as an instruction" })),
      file: Type.Optional(Type.String({ description: "Topic to file it under, without .md. Default: feedback" })),
      replace: Type.Optional(Type.String({ description: "Part of the existing note to update; its line is replaced by text" })),
      forget: Type.Optional(Type.String({ description: "Part of the existing note to delete" })),
    }),
    async execute(_toolCallId, params) {
      const path = notePath(params.file);
      let action: "Saved" | "Updated" | "Forgot";
      if (params.forget) {
        forgetNote(path, params.forget);
        action = "Forgot";
      } else if (!params.text?.trim()) {
        throw new Error("remember: text is required unless forget is given");
      } else if (params.replace) {
        replaceNote(path, params.replace, params.text);
        action = "Updated";
      } else {
        appendNote(path, params.text);
        action = "Saved";
      }
      return { content: [{ type: "text", text: `${action} a note in ${path}` }], details: { path, action } };
    },
  });

  pi.registerCommand("memory", {
    description: "Show the durable notes loaded into every session",
    handler: async (_args, ctx) => {
      const files = load();
      if (files.length === 0) {
        ctx.ui.notify(`No notes yet; the remember tool writes to ${memoryDir}`, "info");
        return;
      }
      // A custom entry renders in the transcript without entering the model's context.
      pi.appendEntry(NOTES_ENTRY, { files });
      if (ctx.mode !== "tui") ctx.ui.notify(files.map((file) => file.path).join(", "), "info");
    },
  });

  pi.registerEntryRenderer(NOTES_ENTRY, (entry, _options, theme) => {
    const { files } = entry.data as { files: MemoryFile[] };
    const home = homedir();
    const text = files
      .map((file) => `${theme.fg("accent", file.path.startsWith(home) ? `~${file.path.slice(home.length)}` : file.path)}\n${theme.fg("dim", file.content.trim())}`)
      .join("\n\n");
    return new Text(text, 0, 0);
  });
}
