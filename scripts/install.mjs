#!/usr/bin/env node
import { execFile } from "node:child_process";
import { constants as fsConstants, realpathSync } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const ALL_TARGETS = ["opencode", "omp", "pi", "dsh", "orca"];
const NATIVE_HARNESSES = ["opencode", "omp", "pi", "dsh"];
const ORCA_MIN_VERSION = "1.4.276";
const DEFAULT_ORCA_SOURCE = "sincerity711/keyless-google-search";
const PACKAGE_NAME = "keyless-google-search";

function parseSemver(raw) {
  const match = String(raw || "").match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareSemver(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function parseList(value, flagName) {
  if (!value) throw new Error(`${flagName} requires a comma-separated list`);
  const items = value
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  for (const item of items) {
    if (!ALL_TARGETS.includes(item)) {
      throw new Error(`Unknown target "${item}" in ${flagName}. Expected one of: ${ALL_TARGETS.join(", ")}`);
    }
  }
  return items;
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    json: false,
    nonInteractive: false,
    help: false,
    only: null,
    skip: new Set(),
    dshProfile: "web",
    orcaSource: DEFAULT_ORCA_SOURCE,
    approveOrca: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--non-interactive") options.nonInteractive = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--only") options.only = parseList(argv[++i], "--only");
    else if (arg.startsWith("--only=")) options.only = parseList(arg.slice("--only=".length), "--only");
    else if (arg === "--skip") {
      for (const item of parseList(argv[++i], "--skip")) options.skip.add(item);
    } else if (arg.startsWith("--skip=")) {
      for (const item of parseList(arg.slice("--skip=".length), "--skip")) options.skip.add(item);
    } else if (arg === "--dsh-profile") {
      options.dshProfile = argv[++i] || "";
      if (!options.dshProfile) throw new Error("--dsh-profile requires a value");
    } else if (arg.startsWith("--dsh-profile=")) {
      options.dshProfile = arg.slice("--dsh-profile=".length);
      if (!options.dshProfile) throw new Error("--dsh-profile requires a value");
    } else if (arg === "--orca-source") {
      options.orcaSource = argv[++i] || "";
      if (!options.orcaSource) throw new Error("--orca-source requires a value");
    } else if (arg.startsWith("--orca-source=")) {
      options.orcaSource = arg.slice("--orca-source=".length);
      if (!options.orcaSource) throw new Error("--orca-source requires a value");
    } else if (arg === "--approve-orca") {
      options.approveOrca = argv[++i] || "";
      if (!options.approveOrca) throw new Error("--approve-orca requires a fingerprint");
    } else if (arg.startsWith("--approve-orca=")) {
      options.approveOrca = arg.slice("--approve-orca=".length);
      if (!options.approveOrca) throw new Error("--approve-orca requires a fingerprint");
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return options;
}

function printHelp() {
  process.stdout.write(`keyless-google-search one-shot installer

Usage:
  npx -y keyless-google-search install [options]
  node scripts/install.mjs [options]

Options:
  --dry-run                  Detect tools and print the plan without installing anything
  --json                     Emit machine-readable JSON report
  --only <targets>           Comma-separated targets: ${ALL_TARGETS.join(",")}
  --skip <targets>           Comma-separated targets to skip
  --dsh-profile <name>       dsh profile to install into (default: web)
  --orca-source <src>        Orca plugin source (default: ${DEFAULT_ORCA_SOURCE})
  --approve-orca <fp>        Pass explicit user-approved Orca fingerprint (--approve <fp>)
  --non-interactive          Never prompt on stdin; report approval_required for agents
  --help, -h                 Show this help
`);
}

function quoteWinArg(arg) {
  const value = String(arg);
  if (value === "" || /[\s"&|<>^()%!]/.test(value)) {
    return `"${value.replaceAll('"', '\\"')}"`;
  }
  return value;
}

async function execQuiet(cmd, args, timeout = 120000) {
  try {
    const execOptions = {
      timeout,
      maxBuffer: 8 * 1024 * 1024,
    };
    const { stdout, stderr } =
      process.platform === "win32" && /\.(cmd|bat)$/i.test(cmd)
        ? await execFileAsync(
            process.env.ComSpec || "cmd.exe",
            ["/d", "/s", "/c", `"${[quoteWinArg(cmd), ...args.map(quoteWinArg)].join(" ")}"`],
            { ...execOptions, windowsVerbatimArguments: true },
          )
        : await execFileAsync(cmd, args, execOptions);
    return { ok: true, code: 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (error) {
    return {
      ok: false,
      code: typeof error.code === "number" ? error.code : 1,
      stdout: String(error.stdout || "").trim(),
      stderr: String(error.stderr || "").trim(),
      message: error.message,
    };
  }
}

async function isExecutable(filePath) {
  try {
    const st = await stat(filePath);
    if (!st.isFile()) return false;
    await access(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findInPath(binary) {
  const pathEnv = process.env.PATH || "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${binary}${ext}`);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

async function resolveCommandOverride(command) {
  const trimmed = String(command || "").trim();
  if (!trimmed) return null;
  if (trimmed.includes("/") || trimmed.includes("\\") || path.isAbsolute(trimmed)) {
    const exts =
      process.platform === "win32" && !/\.(exe|cmd|bat)$/i.test(trimmed)
        ? [".exe", ".cmd", ".bat", ""]
        : [""];
    for (const ext of exts) {
      const candidate = `${trimmed}${ext}`;
      if (await isExecutable(candidate)) return candidate;
    }
    return null;
  }
  return await findInPath(trimmed);
}

async function findOrcaBinary() {
  if (process.env.ORCA_CLI_COMMAND) {
    const overridden = await resolveCommandOverride(process.env.ORCA_CLI_COMMAND);
    if (overridden) return overridden;
  }

  const inPath = await findInPath("orca");
  if (inPath) return inPath;

  if (process.platform === "darwin") {
    const candidates = [
      path.join(os.homedir(), "Applications", "Orca.app", "Contents", "Resources", "bin", "orca"),
      "/Applications/Orca.app/Contents/Resources/bin/orca",
    ];
    for (const candidate of candidates) {
      if (await isExecutable(candidate)) return candidate;
    }
    try {
      const users = await readdir("/Users");
      for (const user of users) {
        const candidate = path.join("/Users", user, "Applications", "Orca.app", "Contents", "Resources", "bin", "orca");
        if (await isExecutable(candidate)) return candidate;
      }
    } catch {
      // ignore unreadable /Users
    }
  }
  return null;
}

async function detectVersion(bin) {
  const res = await execQuiet(bin, ["--version"], 10000);
  const text = res.stdout || res.stderr;
  if (!text) return null;
  return text.split(/\r?\n/)[0].trim();
}

function tryParseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function extractFingerprint(payload) {
  const data = payload?.error?.data || {};
  if (typeof data.approvalFingerprint === "string" && data.approvalFingerprint) {
    return data.approvalFingerprint;
  }
  if (typeof data.approveFingerprint === "string" && data.approveFingerprint) {
    return data.approveFingerprint;
  }
  if (typeof data.fingerprint === "string" && data.fingerprint) {
    return data.fingerprint;
  }
  const cmd = Array.isArray(data.nextSteps) ? data.nextSteps.join(" ") : "";
  const message = `${payload?.error?.message || ""} ${cmd}`;
  const match = message.match(/--approve\s+([A-Za-z0-9._-]+)/);
  return match ? match[1] : null;
}

function buildOrcaRetryCommand(options, fingerprint) {
  const parts = ["npx", "-y", PACKAGE_NAME, "install", "--only", "orca"];
  if (options.orcaSource !== DEFAULT_ORCA_SOURCE) {
    parts.push("--orca-source", JSON.stringify(options.orcaSource));
  }
  parts.push("--approve-orca", fingerprint);
  return parts.join(" ");
}

async function promptOrcaApproval(payload, fingerprint) {
  const grants = payload?.error?.data?.grants || payload?.error?.data?.plugin?.grants;
  process.stderr.write("\nOrca plugin approval required before installing:\n");
  if (grants) {
    process.stderr.write(`${JSON.stringify(grants, null, 2)}\n`);
  } else if (payload?.error?.message) {
    process.stderr.write(`${payload.error.message}\n`);
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question(`Approve fingerprint ${fingerprint} and continue? [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

function shouldRunTarget(target, options) {
  if (options.skip.has(target)) return false;
  if (options.only) return options.only.includes(target);
  return true;
}

async function installNativeTarget(target, bin, options) {
  let args;
  if (target === "opencode") args = ["plugin", "add", PACKAGE_NAME];
  else if (target === "omp") args = ["plugin", "install", PACKAGE_NAME];
  else if (target === "pi") args = ["install", `npm:${PACKAGE_NAME}`];
  else if (target === "dsh") args = ["plugin", "--profile", options.dshProfile, "add", PACKAGE_NAME];
  else return { target, status: "failed", message: `Unsupported native target: ${target}` };

  const commandPreview = `${path.basename(bin)} ${args.join(" ")}`;
  if (options.dryRun) {
    return { target, status: "planned", command: commandPreview };
  }

  const res = await execQuiet(bin, args);
  if (res.ok) {
    const out = `${res.stdout}\n${res.stderr}`.toLowerCase();
    const status = /already installed|already added|up to date/.test(out)
      ? "already_configured"
      : "installed";
    return { target, status, command: commandPreview, output: res.stdout || undefined };
  }

  return {
    target,
    status: "failed",
    command: commandPreview,
    exitCode: res.code,
    error: res.stderr || res.stdout || res.message,
  };
}

async function installOrca(bin, version, options) {
  const parsed = parseSemver(version);
  const minParsed = parseSemver(ORCA_MIN_VERSION);
  if (!parsed) {
    return {
      target: "orca",
      status: "failed",
      error: `Could not parse Orca version (${JSON.stringify(version)}); requires >=${ORCA_MIN_VERSION}`,
    };
  }
  if (minParsed && compareSemver(parsed, minParsed) < 0) {
    return {
      target: "orca",
      status: "failed",
      error: `Orca ${version} is older than required >=${ORCA_MIN_VERSION}`,
    };
  }

  const args = ["plugin", "install", options.orcaSource, "--json"];
  if (options.approveOrca) {
    args.push("--approve", options.approveOrca);
  }
  const commandPreview = `orca ${args.join(" ")}`;
  if (options.dryRun) {
    return { target: "orca", status: "planned", command: commandPreview };
  }

  let res = await execQuiet(bin, args);
  let payload = tryParseJson(res.stdout) || tryParseJson(res.stderr);

  if (!res.ok && (res.code === 3 || payload?.error?.code === "approval_required" || payload?.error?.code === "approval_stale")) {
    const fingerprint = extractFingerprint(payload);
    const grants = payload?.error?.data?.grants || payload?.error?.data?.plugin?.grants || null;

    if (!options.nonInteractive && process.stdin.isTTY && fingerprint && !options.approveOrca) {
      const approved = await promptOrcaApproval(payload, fingerprint);
      if (approved) {
        const approvedArgs = ["plugin", "install", options.orcaSource, "--approve", fingerprint, "--json"];
        res = await execQuiet(bin, approvedArgs);
        payload = tryParseJson(res.stdout) || tryParseJson(res.stderr);
      } else {
        return {
          target: "orca",
          status: "needs_approval",
          command: commandPreview,
          approveFingerprint: fingerprint,
          grants,
          retryCommand: buildOrcaRetryCommand(options, fingerprint),
          error: "Approval declined by user",
        };
      }
    } else {
      return {
        target: "orca",
        status: "needs_approval",
        command: commandPreview,
        approveFingerprint: fingerprint,
        grants,
        retryCommand: fingerprint ? buildOrcaRetryCommand(options, fingerprint) : undefined,
        error: payload?.error?.message || "Orca plugin approval required",
      };
    }
  }

  if (!res.ok) {
    return {
      target: "orca",
      status: "failed",
      command: commandPreview,
      exitCode: res.code,
      error: payload?.error?.message || res.stderr || res.stdout || res.message,
    };
  }

  const mcpCheck = await execQuiet(bin, ["mcp", "list", "--json"], 15000);
  const mcpList = tryParseJson(mcpCheck.stdout);
  const servers = mcpList?.result?.servers;
  const mcpRegistered = Array.isArray(servers)
    ? servers.some((srv) => srv && srv.name === PACKAGE_NAME && srv.enabled !== false)
    : Array.isArray(mcpList)
      ? mcpList.some((srv) => srv && srv.name === PACKAGE_NAME && srv.enabled !== false)
      : false;

  const approval = payload?.result?.approval;
  const status =
    approval === "already-approved" || approval === "kept"
      ? "already_configured"
      : "installed";

  return {
    target: "orca",
    status,
    command: commandPreview,
    pluginKey: payload?.result?.pluginKey || undefined,
    mcpRegistered,
  };
}

function formatTextReport(report) {
  const lines = [];
  lines.push(`keyless-google-search installer${report.dryRun ? " (dry-run)" : ""}`);
  lines.push(`Node: ${report.prerequisites.nodeVersion} (${report.prerequisites.nodeOk ? "ok" : "requires >=22"})`);
  lines.push(
    `OpenCLI: ${report.prerequisites.opencli ? `${report.prerequisites.opencli.version || "found"} (${report.prerequisites.opencli.doctorOk ? "doctor ok" : "warning: check opencli doctor"})` : "not found in PATH"}`,
  );
  lines.push("");
  lines.push("Detected tools:");
  for (const [name, info] of Object.entries(report.detected)) {
    lines.push(`  - ${name}: ${info.path ? `${info.version || "found"} (${info.path})` : "not found"}`);
  }
  lines.push("");
  lines.push("Results:");
  for (const item of report.results) {
    let line = `  - ${item.target}: ${item.status}`;
    if (item.command) line += ` (${item.command})`;
    if (item.error) line += ` — ${item.error}`;
    lines.push(line);
    if (item.retryCommand) lines.push(`      retry: ${item.retryCommand}`);
  }
  if (report.manualSteps.length) {
    lines.push("");
    lines.push("Next steps:");
    for (const step of report.manualSteps) {
      lines.push(`  - ${step}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export async function runInstall(argv = []) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`Error: ${error.message}\n`);
    return 1;
  }

  if (options.help) {
    printHelp();
    return 0;
  }

  const nodeMajor = Number.parseInt(process.versions.node.split(".")[0], 10);
  const opencliBin = await findInPath("opencli");
  let opencliInfo = null;
  if (opencliBin) {
    const version = await detectVersion(opencliBin);
    const doctor = await execQuiet(opencliBin, ["doctor"], 15000);
    opencliInfo = {
      path: opencliBin,
      version,
      doctorOk: doctor.ok,
      doctorSummary: doctor.ok ? undefined : doctor.stderr || doctor.stdout || doctor.message,
    };
  }

  const detected = {};
  for (const name of ["opencode", "omp", "pi", "dsh", "claude", "codex"]) {
    const bin = await findInPath(name);
    detected[name] = { path: bin, version: bin ? await detectVersion(bin) : null };
  }
  const orcaBin = await findOrcaBinary();
  detected.orca = { path: orcaBin, version: orcaBin ? await detectVersion(orcaBin) : null };

  const results = [];
  for (const target of ALL_TARGETS) {
    if (!shouldRunTarget(target, options)) {
      results.push({ target, status: "skipped_user" });
      continue;
    }
    const info = detected[target];
    if (!info?.path) {
      results.push({ target, status: "skipped_missing" });
      continue;
    }
    if (target === "orca") {
      results.push(await installOrca(info.path, info.version, options));
    } else {
      results.push(await installNativeTarget(target, info.path, options));
    }
  }

  const manualSteps = [];
  if (!opencliInfo) {
    manualSteps.push("Install OpenCLI and connect the Chrome Browser Bridge extension, then run `opencli doctor`.");
  } else if (!opencliInfo.doctorOk) {
    manualSteps.push("Run `opencli doctor` to verify Chrome and the OpenCLI Browser Bridge extension are connected.");
  }

  const orcaResult = results.find((r) => r.target === "orca");
  if (orcaResult?.status === "needs_approval" && orcaResult.retryCommand) {
    manualSteps.push(`Review the Orca plugin permissions above, then run: ${orcaResult.retryCommand}`);
  }

  const nativeInstalled = results.filter(
    (r) => NATIVE_HARNESSES.includes(r.target) && (r.status === "installed" || r.status === "already_configured" || r.status === "planned"),
  );
  if (detected.orca.path && nativeInstalled.length) {
    const names = nativeInstalled.map((r) => r.target).join(", ");
    manualSteps.push(
      `In Orca -> Settings -> MCP servers -> From plugins -> keyless-google-search, add agent exclusions for native harnesses (${names}) to avoid duplicate tools.`,
    );
  }

  const hasOpenCode = results.some((r) => r.target === "opencode" && (r.status === "installed" || r.status === "already_configured"));
  if (hasOpenCode) {
    manualSteps.push('If OpenCode has another websearch provider configured, set `"websearch": { "provider": "opencli-google" }` in opencode.json.');
  }

  const report = {
    dryRun: options.dryRun,
    prerequisites: {
      nodeVersion: process.versions.node,
      nodeOk: nodeMajor >= 22,
      opencli: opencliInfo,
    },
    detected,
    results,
    manualSteps,
  };

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(formatTextReport(report));
  }

  if (results.some((r) => r.status === "failed")) return 1;
  if (results.some((r) => r.status === "needs_approval")) return 3;
  return 0;
}

const isDirectExecution = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isDirectExecution) {
  runInstall(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`Installer failed: ${error instanceof Error ? error.stack || error.message : error}\n`);
      process.exit(1);
    });
}
