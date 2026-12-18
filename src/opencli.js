import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const DEFAULT_WINDOW_MODE = "background";

export function getWindowMode() {
  return process.env.OPENCLI_WINDOW?.trim() || DEFAULT_WINDOW_MODE;
}

export async function opencli(args, signal, timeout = 20000) {
  try {
    const { stdout } = await execFileAsync("opencli", args, {
      signal,
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, OPENCLI_WINDOW: getWindowMode() },
    });
    return stdout;
  } catch (error) {
    const detail = error.stderr?.trim() || error.stdout?.trim() || error.message;
    const wrapped = new Error(`OpenCLI ${args.slice(0, 2).join(" ")} failed: ${detail}`, { cause: error });
    if (error.timedOut) wrapped.timedOut = true;
    throw wrapped;
  }
}

export function parseOutput(output) {
  const value = JSON.parse(output);
  return value && typeof value === "object" && value.ok === true ? value.data : value;
}

export async function getOpenCliMajorVersion(signal) {
  return Number.parseInt(await opencli(["--version"], signal), 10);
}

export function browserArgs(majorVersion, session, command, ...args) {
  return majorVersion >= 2
    ? ["browser", command, ...args, "--session", session, "--window", getWindowMode()]
    : ["browser", session, command, ...args];
}

