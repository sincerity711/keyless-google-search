import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INSTALL_SCRIPT = path.join(ROOT_DIR, "scripts", "install.mjs");

function makeFakeBin(dir, name, jsBody) {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/usr/bin/env node\n${jsBody}\n`);
  chmodSync(file, 0o755);
  return file;
}

function runInstaller(args, { binDir, homeDir, extraEnv = {} }) {
  const nodeBinDir = path.dirname(process.execPath);
  return spawnSync(process.execPath, [INSTALL_SCRIPT, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: homeDir,
      PATH: `${binDir}${path.delimiter}${nodeBinDir}${path.delimiter}/usr/bin${path.delimiter}/bin`,
      ...extraEnv,
    },
  });
}

function findResult(report, target) {
  return report.results.find((r) => r.target === target);
}

describe("install.mjs", () => {
  it("respects ORCA_CLI_COMMAND, rejects unknown targets, and fails on unparseable or outdated Orca version", () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "kgs-install-test-"));
    try {
      const binDir = path.join(tmp, "bin");
      const homeDir = path.join(tmp, "home");
      mkdirSync(binDir);
      mkdirSync(homeDir);

      const unknownTarget = runInstaller(["--only", "antigravity"], { binDir, homeDir });
      assert.equal(unknownTarget.status, 1);
      assert.match(unknownTarget.stderr, /Unknown target "antigravity"/);

      const customOrca = makeFakeBin(
        binDir,
        "custom-orca",
        `const args = process.argv.slice(2);
         if (args[0] === "--version") { console.log("unparseable-version"); process.exit(0); }`,
      );

      const badVer = runInstaller(["--only", "orca", "--json"], {
        binDir,
        homeDir,
        extraEnv: { ORCA_CLI_COMMAND: customOrca },
      });
      assert.equal(badVer.status, 1);
      const report1 = JSON.parse(badVer.stdout);
      assert.equal(report1.detected.orca.path, customOrca);
      const orca1 = findResult(report1, "orca");
      assert.equal(orca1.status, "failed");
      assert.match(orca1.error, /parse Orca version/i);

      makeFakeBin(
        binDir,
        "custom-orca",
        `const args = process.argv.slice(2);
         if (args[0] === "--version") { console.log("1.4.200"); process.exit(0); }`,
      );
      const oldVer = runInstaller(["--only", "orca", "--json"], {
        binDir,
        homeDir,
        extraEnv: { ORCA_CLI_COMMAND: "custom-orca" },
      });
      assert.equal(oldVer.status, 1);
      const report2 = JSON.parse(oldVer.stdout);
      const orca2 = findResult(report2, "orca");
      assert.equal(orca2.status, "failed");
      assert.match(orca2.error, />=1\.4\.276/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("extracts approvalFingerprint, distinguishes already_configured vs installed, and checks mcpRegistered", () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "kgs-install-orca-"));
    try {
      const binDir = path.join(tmp, "bin");
      const homeDir = path.join(tmp, "home");
      mkdirSync(binDir);
      mkdirSync(homeDir);

      const orcaBin = makeFakeBin(
        binDir,
        "orca-mock",
        `const args = process.argv.slice(2);
         if (args[0] === "--version") { console.log("1.4.316"); process.exit(0); }
         if (args[0] === "plugin" && args[1] === "install") {
           if (process.env.MOCK_MODE === "needs_approval") {
             console.log(JSON.stringify({
               ok: false,
               error: { code: "approval_required", message: "Approval needed", data: { approvalFingerprint: "fp-xyz" } }
             }));
             process.exit(3);
           }
           if (process.env.MOCK_MODE === "already") {
             console.log(JSON.stringify({ ok: true, result: { pluginKey: "sincerity711.keyless-google-search", approval: "already-approved" } }));
             process.exit(0);
           }
           if (process.env.MOCK_MODE === "kept") {
             console.log(JSON.stringify({ ok: true, result: { pluginKey: "sincerity711.keyless-google-search", approval: "kept" } }));
             process.exit(0);
           }
           console.log(JSON.stringify({ ok: true, result: { pluginKey: "sincerity711.keyless-google-search", approval: "approve-flag" } }));
           process.exit(0);
         }
         if (args[0] === "mcp" && args[1] === "list") {
           const enabled = process.env.MOCK_MCP_ENABLED !== "false";
           console.log(JSON.stringify({ ok: true, result: { servers: [{ name: "keyless-google-search", enabled }] } }));
           process.exit(0);
         }`,
      );

      const approval = runInstaller(["--only", "orca", "--non-interactive", "--json"], {
        binDir,
        homeDir,
        extraEnv: { ORCA_CLI_COMMAND: orcaBin, MOCK_MODE: "needs_approval" },
      });
      assert.equal(approval.status, 3);
      const repApproval = JSON.parse(approval.stdout);
      const orcaApproval = findResult(repApproval, "orca");
      assert.equal(orcaApproval.status, "needs_approval");
      assert.equal(orcaApproval.approveFingerprint, "fp-xyz");

      const already = runInstaller(["--only", "orca", "--json"], {
        binDir,
        homeDir,
        extraEnv: { ORCA_CLI_COMMAND: orcaBin, MOCK_MODE: "already", MOCK_MCP_ENABLED: "true" },
      });
      assert.equal(already.status, 0);
      const repAlready = JSON.parse(already.stdout);
      const orcaAlready = findResult(repAlready, "orca");
      assert.equal(orcaAlready.status, "already_configured");
      assert.equal(orcaAlready.mcpRegistered, true);

      const kept = runInstaller(["--only", "orca", "--json"], {
        binDir,
        homeDir,
        extraEnv: { ORCA_CLI_COMMAND: orcaBin, MOCK_MODE: "kept", MOCK_MCP_ENABLED: "true" },
      });
      assert.equal(kept.status, 0);
      const repKept = JSON.parse(kept.stdout);
      const orcaKept = findResult(repKept, "orca");
      assert.equal(orcaKept.status, "already_configured");
      assert.equal(orcaKept.mcpRegistered, true);

      const installedDisabledMcp = runInstaller(["--only", "orca", "--approve-orca", "fp-xyz", "--json"], {
        binDir,
        homeDir,
        extraEnv: { ORCA_CLI_COMMAND: orcaBin, MOCK_MODE: "installed", MOCK_MCP_ENABLED: "false" },
      });
      assert.equal(installedDisabledMcp.status, 0);
      const repDisabled = JSON.parse(installedDisabledMcp.stdout);
      const orcaDisabled = findResult(repDisabled, "orca");
      assert.equal(orcaDisabled.status, "installed");
      assert.equal(orcaDisabled.mcpRegistered, false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports dry-run exclusions, approval_stale, and native harnesses across all 5 targets", () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "kgs-install-full-"));
    try {
      const binDir = path.join(tmp, "bin");
      const homeDir = path.join(tmp, "home");
      mkdirSync(binDir);
      mkdirSync(homeDir);

      makeFakeBin(
        binDir,
        "opencli",
        `const args = process.argv.slice(2);
         if (args[0] === "--version") console.log("2.0.0");`,
      );
      for (const [name, exitCode, out] of [
        ["opencode", 0, "Added plugin"],
        ["omp", 0, "Installed"],
        ["pi", 0, "Already installed"],
        ["dsh", 1, "profile not found"],
      ]) {
        makeFakeBin(
          binDir,
          name,
          `const args = process.argv.slice(2);
           if (args[0] === "--version") { console.log("1.0.0"); process.exit(0); }
           console.log(${JSON.stringify(out)});
           process.exit(${exitCode});`,
        );
      }
      const orcaBin = makeFakeBin(
        binDir,
        "orca",
        `const args = process.argv.slice(2);
         if (args[0] === "--version") { console.log("1.4.316"); process.exit(0); }
         if (args[0] === "plugin" && args[1] === "install") {
           const code = process.env.ORCA_ERR_CODE || "approval_required";
           console.log(JSON.stringify({
             ok: false,
             error: { code, message: "Approval needed", data: { approvalFingerprint: "fp-stale-99" } }
           }));
           process.exit(3);
         }`,
      );

      // Dry-run across all 5 targets includes agent exclusions guidance
      const dryRun = runInstaller(["--dry-run", "--json"], {
        binDir,
        homeDir,
        extraEnv: { ORCA_CLI_COMMAND: orcaBin },
      });
      assert.equal(dryRun.status, 0);
      const repDry = JSON.parse(dryRun.stdout);
      assert.deepEqual(
        repDry.results.map((r) => [r.target, r.status]),
        [
          ["opencode", "planned"],
          ["omp", "planned"],
          ["pi", "planned"],
          ["dsh", "planned"],
          ["orca", "planned"],
        ],
      );
      assert.equal("agy" in repDry.detected, false);
      assert.ok(repDry.manualSteps.some((s) => s.includes("agent exclusions") && s.includes("opencode, omp, pi, dsh")));

      // Real run with approval_stale captures native results and Orca retry command
      const stale = runInstaller(["--non-interactive", "--json"], {
        binDir,
        homeDir,
        extraEnv: { ORCA_CLI_COMMAND: orcaBin, ORCA_ERR_CODE: "approval_stale" },
      });
      assert.equal(stale.status, 1); // dsh failed
      const repStale = JSON.parse(stale.stdout);
      const byTarget = Object.fromEntries(repStale.results.map((r) => [r.target, r]));
      assert.equal(byTarget.opencode.status, "installed");
      assert.equal(byTarget.omp.status, "installed");
      assert.equal(byTarget.pi.status, "already_configured");
      assert.equal(byTarget.dsh.status, "failed");
      assert.equal(byTarget.orca.status, "needs_approval");
      assert.equal(byTarget.orca.approveFingerprint, "fp-stale-99");
      assert.match(byTarget.orca.retryCommand, /--approve-orca fp-stale-99/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
