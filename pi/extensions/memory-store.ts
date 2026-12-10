// Durable notes live as Markdown files under <agent dir>/memory/, one file per topic and
// feedback.md by default. Every file is injected into the system prompt on each run, so a
// note saved in one session is known in the next. Pure file operations, no pi imports.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export const DEFAULT_MEMORY_FILE = "feedback";

export interface MemoryFile {
  path: string;
  content: string;
}

/** `file` names a topic, not a path: anything but lowercase letters, digits and hyphens becomes a hyphen, and an empty result falls back to the default. */
export function memoryFileName(name: string | undefined): string {
  const cleaned = (name ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${cleaned || DEFAULT_MEMORY_FILE}.md`;
}

export function listMemoryFiles(dir: string): MemoryFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) => {
      const path = join(dir, name);
      return { path, content: readFileSync(path, "utf8") };
    });
}

export function formatNote(text: string, now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  // One note is one line, so it can be found and replaced as a line.
  return `- (${date}) ${text.trim().replace(/\s*\n\s*/g, " ")}`;
}

function write(path: string, lines: string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${lines.join("\n").replace(/\n*$/, "")}\n`);
}

/** Append a dated note. A new file starts with a heading so the injected text reads as a document. */
export function appendNote(path: string, text: string, now: Date = new Date()): void {
  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (!existing.trim()) {
    write(path, [`# ${basename(path, ".md")}`, "", formatNote(text, now)]);
    return;
  }
  const separator = existing.endsWith("\n") ? "" : "\n";
  appendFileSync(path, `${separator}${formatNote(text, now)}\n`);
}

/** Replace the first note containing `needle` with a fresh dated note. Only `- ` note lines are candidates, never the heading. Throws when no note matches, so a typo cannot silently add a duplicate. */
export function replaceNote(path: string, needle: string, text: string, now: Date = new Date()): void {
  const lines = readNoteLines(path);
  const index = lines.findIndex((line) => isNote(line) && line.includes(needle));
  if (index === -1) throw new Error(`no note in ${basename(path)} contains ${JSON.stringify(needle)}`);
  lines[index] = formatNote(text, now);
  write(path, lines);
}

/** Delete the first note line containing `needle`. Throws when no note matches. */
export function forgetNote(path: string, needle: string): void {
  const lines = readNoteLines(path);
  const index = lines.findIndex((line) => isNote(line) && line.includes(needle));
  if (index === -1) throw new Error(`no note in ${basename(path)} contains ${JSON.stringify(needle)}`);
  lines.splice(index, 1);
  write(path, lines);
}

function isNote(line: string): boolean {
  return line.startsWith("- ");
}

function readNoteLines(path: string): string[] {
  if (!existsSync(path)) throw new Error(`${basename(path)} does not exist yet`);
  return readFileSync(path, "utf8").split("\n");
}

/** The system prompt section: every non-empty memory file in turn, each already carrying its own heading. Undefined when there is nothing to inject. */
export function buildMemorySection(files: MemoryFile[]): string | undefined {
  const contents = files.map((file) => file.content.trim()).filter(Boolean);
  if (contents.length === 0) return undefined;
  return [
    "Notes the user asked to keep across sessions. Each one is a standing instruction or a durable fact; follow it without waiting to be told again.",
    "",
    contents.join("\n\n"),
  ].join("\n");
}
