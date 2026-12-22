import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MCP_PATH = path.join(ROOT_DIR, "src", "mcp.js");
const SKIP_UNDER_ORCA =
  Boolean(process.env.ORCA_PLUGIN_TEST_ROOT) &&
  "Standalone MCP server uses npm dependencies outside Orca worker sandbox";

describe("mcp validateToolArgs", { skip: SKIP_UNDER_ORCA }, () => {
  it("validates web_search arguments strictly", async () => {
    const { validateToolArgs } = await import("../src/mcp.js");
    assert.deepEqual(validateToolArgs("web_search", { query: "opencli" }), {
      query: "opencli",
      limit: 5,
    });
    assert.deepEqual(validateToolArgs("web_search", { query: "opencli", limit: 25 }), {
      query: "opencli",
      limit: 25,
    });

    assert.throws(() => validateToolArgs("web_search", null), /JSON object/);
    assert.throws(() => validateToolArgs("web_search", []), /JSON object/);
    assert.throws(() => validateToolArgs("web_search", "opencli"), /JSON object/);
    assert.throws(() => validateToolArgs("web_search", { query: "opencli", extra: 1 }), /Unknown argument/);
    assert.throws(() => validateToolArgs("web_search", { query: "   " }), /non-empty string/);
    assert.throws(() => validateToolArgs("web_search", { query: 123 }), /non-empty string/);
    assert.throws(() => validateToolArgs("web_search", { query: "a", limit: 0 }), /between 1 and 100/);
    assert.throws(() => validateToolArgs("web_search", { query: "a", limit: 101 }), /between 1 and 100/);
    assert.throws(() => validateToolArgs("web_search", { query: "a", limit: 1.5 }), /between 1 and 100/);
  });

  it("validates web_fetch arguments strictly", async () => {
    const { validateToolArgs } = await import("../src/mcp.js");
    assert.deepEqual(validateToolArgs("web_fetch", { url: "https://example.com" }), {
      url: "https://example.com",
      wait: undefined,
      waitFor: undefined,
    });
    assert.deepEqual(
      validateToolArgs("web_fetch", { url: "https://example.com", wait: 0, waitFor: " main " }),
      { url: "https://example.com", wait: 0, waitFor: "main" },
    );
    assert.deepEqual(
      validateToolArgs("web_fetch", { url: "https://example.com", wait: 1, waitFor: "" }),
      { url: "https://example.com", wait: 1, waitFor: undefined },
    );
    assert.deepEqual(
      validateToolArgs("web_fetch", { url: "https://example.com", waitFor: "   " }),
      { url: "https://example.com", wait: undefined, waitFor: undefined },
    );

    assert.throws(() => validateToolArgs("web_fetch", { url: "https://example.com", foo: 1 }), /Unknown argument/);
    assert.throws(() => validateToolArgs("web_fetch", { url: "  " }), /non-empty string/);
    assert.throws(() => validateToolArgs("web_fetch", { url: "https://example.com", wait: -1 }), /non-negative integer/);
    assert.throws(() => validateToolArgs("web_fetch", { url: "https://example.com", wait: 1.5 }), /non-negative integer/);
    assert.throws(() => validateToolArgs("web_fetch", { url: "https://example.com", waitFor: 123 }), /must be a string/);
    assert.throws(() => validateToolArgs("other_tool", {}), /Unknown tool/);
  });
});

describe("mcp CLI arguments", () => {
  it("prints version and help on valid flags and rejects unknown commands with exit 1", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"));

    const ver = spawnSync(process.execPath, [MCP_PATH, "--version"], { encoding: "utf8" });
    assert.equal(ver.status, 0);
    assert.equal(ver.stdout.trim(), pkg.version);

    const help = spawnSync(process.execPath, [MCP_PATH, "--help"], { encoding: "utf8" });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage:/);

    const bad = spawnSync(process.execPath, [MCP_PATH, "bogus-subcommand"], { encoding: "utf8" });
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
    assert.match(bad.stderr, /Unknown command or option/);
    assert.match(bad.stderr, /Usage:/);
  });
});

describe("mcp stdio server end-to-end", { skip: SKIP_UNDER_ORCA }, () => {
  it("lists tools, handles search/fetch/errors, and cancels hanging opencli requests", async () => {
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
    const tmp = mkdtempSync(path.join(os.tmpdir(), "kgs-mcp-e2e-"));
    const binDir = path.join(tmp, "bin");
    const stateFile = path.join(tmp, "state.json");
    const argsLog = path.join(tmp, "fetch-args.log");
    const closeLog = path.join(tmp, "close.log");
    mkdirSync(binDir);

    const setMode = (mode) => writeFileSync(stateFile, JSON.stringify({ mode }));
    setMode("ok");

    const opencliBin = path.join(binDir, "opencli");
    writeFileSync(
      opencliBin,
      `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));

if (args[0] === "--version") {
  console.log("2.0.0");
  process.exit(0);
}
if (args[0] === "google" && args[1] === "search") {
  if (args[2] === "hang") {
    setTimeout(() => {}, 30000);
    return;
  }
  if (state.mode === "organic_fail" || state.mode === "both_fail") {
    process.stderr.write("organic search failed\\n");
    process.exit(1);
  }
  console.log(JSON.stringify({
    ok: true,
    data: [{ type: "result", title: "Example Result", url: "https://example.com", snippet: "Example snippet" }],
  }));
  process.exit(0);
}
if (args[0] === "browser" && args[1] === "open") {
  if (String(args[2] || "").includes("hang")) {
    setTimeout(() => {}, 30000);
    return;
  }
  if (state.mode === "ai_fail" || state.mode === "both_fail") {
    process.stderr.write("ai search failed\\n");
    process.exit(1);
  }
  process.exit(0);
}
if (args[0] === "browser" && args[1] === "eval") {
  console.log(JSON.stringify({ ok: true, data: { text: "AI summary", stop: false, copy: true } }));
  process.exit(0);
}
if (args[0] === "browser" && args[1] === "extract") {
  console.log(JSON.stringify({
    ok: true,
    data: { content: "AI Mode Answer [link](/url?url=https://example.com)", next_start_char: null },
  }));
  process.exit(0);
}
if (args[0] === "browser" && args[1] === "close") {
  fs.appendFileSync(${JSON.stringify(closeLog)}, "closed\\n");
  process.exit(0);
}
if (args[0] === "web" && args[1] === "read") {
  fs.writeFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args));
  console.log("# Fetched Page\\n\\nBody");
  process.exit(0);
}
process.stderr.write("unexpected args: " + JSON.stringify(args) + "\\n");
process.exit(1);
`,
    );
    chmodSync(opencliBin, 0o755);

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [MCP_PATH],
      env: {
        ...process.env,
        PATH: `${binDir}${path.delimiter}${process.env.PATH || "/usr/bin:/bin"}`,
      },
      stderr: "pipe",
    });
    const client = new Client({ name: "mcp-test-client", version: "1.0.0" });

    try {
      await client.connect(transport);

      const instructions = client.getInstructions();
      assert.equal(typeof instructions, "string");
      assert.match(instructions, /web_search/);
      assert.match(instructions, /web_fetch/);
      assert.match(instructions, /built-in/);

      const listed = await client.listTools();
      assert.deepEqual(
        listed.tools.map((t) => t.name).sort(),
        ["web_fetch", "web_search"],
      );
      for (const tool of listed.tools) {
        assert.match(tool.description, /Prefer this tool/);
        assert.equal(tool.inputSchema.additionalProperties, false);
      }

      const okSearch = await client.callTool({
        name: "web_search",
        arguments: { query: "test query", limit: 3 },
      });
      assert.equal(Boolean(okSearch.isError), false);
      assert.match(okSearch.content[0].text, /AI Mode Answer/);
      assert.match(okSearch.content[0].text, /Example Result/);

      setMode("ai_fail");
      const partial = await client.callTool({
        name: "web_search",
        arguments: { query: "partial" },
      });
      assert.equal(Boolean(partial.isError), false);
      assert.match(partial.content[0].text, /^Warning:/);
      assert.match(partial.content[0].text, /ai search failed/);
      assert.match(partial.content[0].text, /Example Result/);

      setMode("both_fail");
      const bothFail = await client.callTool({
        name: "web_search",
        arguments: { query: "fail" },
      });
      assert.equal(bothFail.isError, true);
      assert.match(bothFail.content[0].text, /Google search failed/);

      setMode("ok");
      const invalidArgs = await client.callTool({
        name: "web_search",
        arguments: { query: "ok", extra: true },
      });
      assert.equal(invalidArgs.isError, true);
      assert.match(invalidArgs.content[0].text, /Unknown argument/);

      const fetched = await client.callTool({
        name: "web_fetch",
        arguments: { url: "https://example.com/article", wait: 2, waitFor: "#main" },
      });
      assert.equal(Boolean(fetched.isError), false);
      assert.match(fetched.content[0].text, /# Fetched Page/);
      const recordedArgs = JSON.parse(readFileSync(argsLog, "utf8"));
      assert.ok(recordedArgs.includes("--wait"));
      assert.ok(recordedArgs.includes("2"));
      assert.ok(recordedArgs.includes("--wait-for"));
      assert.ok(recordedArgs.includes("#main"));

      const fetchedBlankWaitFor = await client.callTool({
        name: "web_fetch",
        arguments: { url: "https://example.com", wait: 1, waitFor: "" },
      });
      assert.equal(Boolean(fetchedBlankWaitFor.isError), false);
      assert.match(fetchedBlankWaitFor.content[0].text, /# Fetched Page/);
      const recordedBlankArgs = JSON.parse(readFileSync(argsLog, "utf8"));
      assert.ok(recordedBlankArgs.includes("--wait"));
      assert.ok(recordedBlankArgs.includes("1"));
      assert.equal(recordedBlankArgs.includes("--wait-for"), false);

      const badUrl = await client.callTool({
        name: "web_fetch",
        arguments: { url: "ftp://example.com/file" },
      });
      assert.equal(badUrl.isError, true);
      assert.match(badUrl.content[0].text, /Unsupported URL protocol/);

      const ac = new AbortController();
      setTimeout(() => ac.abort(new Error("cancelled by test")), 150);
      await assert.rejects(() =>
        client.callTool(
          { name: "web_search", arguments: { query: "hang" } },
          undefined,
          { signal: ac.signal },
        ),
      );

      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.match(readFileSync(closeLog, "utf8"), /closed/);

      const afterCancel = await client.callTool({
        name: "web_search",
        arguments: { query: "recovered" },
      });
      assert.equal(Boolean(afterCancel.isError), false);
      assert.match(afterCancel.content[0].text, /AI Mode Answer/);
    } finally {
      await client.close().catch(() => {});
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
