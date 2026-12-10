// Tests for pi/extensions/session-title.ts: the title cleanup and request selection, and the
// wiring against fakes of pi, the model registry and the context. pi's skill-block parser is
// the module's one run-time import from the package, so a stand-in is registered first. Run
// with `make test-pi`, or directly:
// bun test pi/test/session-title.test.ts

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { describe, expect, mock, test } from "bun:test";

const sessionTitle = (async () => {
  mock.module("@earendil-works/pi-coding-agent", () => ({
    parseSkillBlock: (text: string) => {
      const match = text.match(/^<skill name="([^"]+)" location="([^"]+)">\n([\s\S]*?)\n<\/skill>(?:\n\n([\s\S]+))?$/);
      return match && { name: match[1]!, location: match[2]!, content: match[3]!, userMessage: match[4] };
    },
  }));
  return import("../extensions/session-title.ts");
})();

const user = (text: string) => ({ type: "message", message: { role: "user", content: text } });

/** A fresh registration against fakes of pi, the model registry and the context. */
async function titleHarness(branch: unknown[] = []) {
  const { default: registerSessionTitle } = await sessionTitle;
  const sent: string[][] = [];
  const signals: AbortSignal[] = [];
  const notices: string[] = [];
  const usage: string[] = [];
  const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
  let name: string | undefined;
  let reply = { stopReason: "stop", text: "Fix login redirect" };
  let gate: Promise<void> = Promise.resolve();
  let maxTokens: number | undefined;
  const ctx = {
    mode: "tui",
    model: { provider: "zai", id: "glm-5.4", maxTokens: 512 },
    sessionManager: { getBranch: () => branch },
    modelRegistry: {
      streamSimple: (
        _model: unknown,
        request: { messages: { content: { text: string }[] }[] },
        options: { signal: AbortSignal; maxTokens?: number },
      ) => {
        // Each call answers with the reply as it was when the call started.
        const snapshot = reply;
        sent.push(JSON.parse(request.messages[0]!.content[0]!.text));
        signals.push(options.signal);
        maxTokens = options.maxTokens;
        return {
          result: async () => {
            await gate;
            return {
              stopReason: snapshot.stopReason,
              errorMessage: snapshot.stopReason === "error" ? "provider down" : undefined,
              content: [{ type: "text", text: snapshot.text }],
              provider: "zai",
              model: "glm-5.4",
              usage: { input: 20, output: 5 },
            };
          },
        };
      },
    },
    ui: { notify: (message: string) => void notices.push(message) },
  } as unknown as ExtensionContext;
  const pi = {
    on: (event: string, handler: (event: unknown, ctx: unknown) => void) => void handlers.set(event, handler),
    registerCommand: (command: string, options: { handler: (args: string, ctx: unknown) => Promise<void> }) => void commands.set(command, options),
    getSessionName: () => name,
    setSessionName: (next: string) => {
      name = next || undefined;
      handlers.get("session_info_changed")?.({ name }, ctx);
    },
    appendUsage: (record: { kind: string }) => void usage.push(record.kind),
  } as unknown as ExtensionAPI;
  return {
    sent,
    signals,
    notices,
    usage,
    get name() {
      return name;
    },
    get maxTokens() {
      return maxTokens;
    },
    start: () => {
      name = undefined;
      registerSessionTitle(pi);
    },
    replyWith: (stopReason: string, text: string) => {
      reply = { stopReason, text };
    },
    hold: () => {
      let release!: () => void;
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
    prompt: (text: string, mode = "tui") => {
      ctx.mode = mode;
      handlers.get("before_agent_start")!({ messageType: "user", prompt: text }, ctx);
    },
    retitle: () => commands.get("title")!.handler("", ctx),
    // pi emits this for /name, for a clear, and from setSessionName above.
    rename: (next: string | undefined) => {
      name = next;
      handlers.get("session_info_changed")!({ name }, ctx);
    },
    shutdown: () => handlers.get("session_shutdown")!({}, ctx),
    // A side call settles in microtasks, so one turn of the event loop lets it finish.
    flush: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  };
}

describe("cleanTitle", () => {
  test("keeps the first line, unwraps marks and quotes, drops control characters, and caps the length", async () => {
    const { cleanTitle } = await sessionTitle;
    expect(cleanTitle("**Fix login redirect**.\n\nThe redirect drops the session cookie.")).toBe("Fix login redirect");
    expect(cleanTitle("# “PROJ-123: retry the upload”")).toBe("PROJ-123: retry the upload");
    expect(cleanTitle("- `Add retries to the upload`")).toBe("Add retries to the upload");
    expect(cleanTitle("修复登录页面的错误。")).toBe("修复登录页面的错误");
    expect(cleanTitle("Fix\u001b]0;pwned\u0007 login")).toBe("Fix ]0;pwned login");
    expect(cleanTitle("...")).toBeUndefined();
    expect(cleanTitle("  \n  ")).toBeUndefined();
    expect(cleanTitle("字".repeat(70))).toBe(`${"字".repeat(59)}…`);
  });
});

describe("requestText", () => {
  test("waits for a real request, counts unspaced scripts per character, and sees past an expanded skill", async () => {
    const { requestText } = await sessionTitle;
    expect(requestText("ok")).toBeUndefined();
    expect(requestText("go on")).toBeUndefined();
    expect(requestText("谢谢")).toBeUndefined();
    expect(requestText("fix login bug")).toBe("fix login bug");
    expect(requestText("修复登录页面的错误")).toBe("修复登录页面的错误");

    const skill = '<skill name="ponytail-review" location="/skills/ponytail-review/SKILL.md">\nReferences are relative to /skills/ponytail-review.\n\n# Ponytail review\nLong body.\n</skill>';
    expect(requestText(`${skill}\n\nreview the quota parser end to end`)).toBe("review the quota parser end to end");
    expect(requestText(`${skill}\n\nxhigh cache-and-status`)).toBe("ponytail-review");
    expect(requestText(skill)).toBe("ponytail-review");
  });
});

describe("automatic title", () => {
  test("an unnamed session is titled once from its first request, beside the run, within the model's output cap", async () => {
    const h = await titleHarness();
    h.start();
    h.prompt("ok");
    await h.flush();
    expect(h.sent).toEqual([]);

    h.prompt("fix login redirect");
    expect(h.name).toBeUndefined();
    await h.flush();
    expect(h.sent).toEqual([["fix login redirect"]]);
    expect(h.name).toBe("Fix login redirect");
    expect(h.maxTokens).toBe(512);
    expect(h.usage).toEqual(["session-title"]);

    h.prompt("and the logout too");
    await h.flush();
    expect(h.sent).toHaveLength(1);
  });

  test("a long request reaches the model by its opening only", async () => {
    const h = await titleHarness();
    h.start();
    h.prompt("fix ".repeat(1000));
    await h.flush();
    expect(h.sent[0]![0]).toHaveLength(600);
  });

  test("a name set by hand wins before the call and during it, and a clear ends the naming; a shutdown drops a late reply", async () => {
    const h = await titleHarness();
    h.start();
    h.rename("Manual name");
    h.prompt("fix login redirect");
    await h.flush();
    expect(h.sent).toEqual([]);

    h.start();
    const release = h.hold();
    h.prompt("fix login redirect");
    h.rename("Manual name");
    release();
    await h.flush();
    expect(h.name).toBe("Manual name");
    h.prompt("another request");
    await h.flush();
    expect(h.sent).toHaveLength(1);

    h.start();
    h.prompt("fix login redirect");
    await h.flush();
    expect(h.name).toBe("Fix login redirect");
    h.rename(undefined);
    h.prompt("and the logout too");
    await h.flush();
    expect(h.name).toBeUndefined();
    expect(h.sent).toHaveLength(2);

    h.start();
    const late = h.hold();
    h.prompt("fix login redirect");
    h.shutdown();
    expect(h.signals.at(-1)!.aborted).toBeTrue();
    late();
    await h.flush();
    expect(h.name).toBeUndefined();
  });

  test("a failed call warns once and the next prompt tries again; print runs are left alone; a resumed session is named after its first request", async () => {
    const h = await titleHarness();
    h.start();
    h.replyWith("error", "");
    h.prompt("fix login redirect");
    await h.flush();
    expect(h.name).toBeUndefined();
    expect(h.notices).toEqual(["No session title: provider down"]);

    h.replyWith("stop", "Fix login redirect");
    h.prompt("and it still loops");
    await h.flush();
    expect(h.name).toBe("Fix login redirect");
    expect(h.sent).toEqual([["fix login redirect"], ["and it still loops"]]);
    expect(h.notices).toHaveLength(1);

    h.start();
    h.prompt("fix login redirect", "print");
    await h.flush();
    expect(h.sent).toHaveLength(2);

    const resumed = await titleHarness([user("hello"), user("fix the upload retry"), { type: "message", message: { role: "assistant", content: "Done.", stopReason: "stop" } }]);
    resumed.start();
    resumed.prompt("still failing on line 12");
    await resumed.flush();
    expect(resumed.sent).toEqual([["fix the upload retry"]]);
    expect(resumed.name).toBe("Fix login redirect");
  });
});

describe("/title", () => {
  test("names the session from its first and latest requests, replacing any name, and has nothing to do in an empty session", async () => {
    const empty = await titleHarness();
    empty.start();
    await empty.retitle();
    expect(empty.sent).toEqual([]);
    expect(empty.notices).toEqual(["Nothing to title yet: send a request first"]);

    const filler = ["and the logout", "then the upload", "then the retry", "then the quota", "then the footer"];
    const h = await titleHarness([user("fix login redirect"), ...filler.map(user), user("seventh request here")]);
    h.start();
    h.rename("Old name");
    h.replyWith("stop", "Logout and login");
    await h.retitle();
    expect(h.sent).toEqual([["fix login redirect", "then the upload", "then the retry", "then the quota", "then the footer", "seventh request here"]]);
    expect(h.name).toBe("Logout and login");
    expect(h.notices).toEqual(["Session titled: Logout and login"]);

    // A session named by hand afterwards is still left to the automatic attempt.
    h.rename("Manual name");
    h.prompt("and the logout too");
    await h.flush();
    expect(h.name).toBe("Manual name");
    expect(h.sent).toHaveLength(1);
  });

  test("reports every failure, and replaces an automatic call that is still in flight", async () => {
    const h = await titleHarness([user("fix login redirect")]);
    h.start();
    h.replyWith("error", "");
    await h.retitle();
    await h.retitle();
    expect(h.name).toBeUndefined();
    expect(h.notices).toEqual(["No session title: provider down", "No session title: provider down"]);

    h.start();
    const release = h.hold();
    h.prompt("fix login redirect");
    h.replyWith("stop", "From the command");
    const retitling = h.retitle();
    expect(h.signals.at(-2)!.aborted).toBeTrue();
    expect(h.signals.at(-1)!.aborted).toBeFalse();
    release();
    await retitling;
    await h.flush();
    expect(h.name).toBe("From the command");
  });
});
