import { randomUUID } from "node:crypto";
import { browserArgs, getOpenCliMajorVersion, getWindowMode, opencli, parseOutput } from "./opencli.js";

const BLOCKED_PATTERNS = [
  /just a moment\.\.\./i,
  /checking your browser/i,
  /enable javascript and cookies to continue/i,
  /access to this page has been denied/i,
  /cf-browser-verification/i,
  /attention required!\s*\|\s*cloudflare/i,
  /please verify you are a human/i,
];

const SELECTOR_RE = /(?::raw|:(?:L?\d+(?:[-+]\d+|\.\.\d*)?|-\d+)(?:,(?:L?\d+(?:[-+]\d+|\.\.\d*)?|-\d+))*)(?::raw)?$/i;

export function stripUrlSelector(rawPath) {
  if (typeof rawPath !== "string") return { url: "", selector: "" };
  const trimmed = rawPath.trim();
  if (!/^https?:\/\//i.test(trimmed)) return { url: "", selector: "" };
  const match = trimmed.match(SELECTOR_RE);
  if (match) {
    const candidate = trimmed.slice(0, match.index);
    const isPortOnly = /^:\d+$/.test(match[0]) && /^https?:\/\/[^/]+$/i.test(candidate);
    if (!isPortOnly) {
      try {
        new URL(candidate);
        return { url: candidate, selector: match[0] };
      } catch {}
    }
  }
  try {
    new URL(trimmed);
    return { url: trimmed, selector: "" };
  } catch {
    return { url: "", selector: "" };
  }
}

export function isBlockedOrEmptyFetch(text) {
  if (typeof text !== "string") return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (trimmed.length < 4000 && BLOCKED_PATTERNS.some(pattern => pattern.test(trimmed))) {
    return true;
  }
  return false;
}

async function fetchViaBrowserExtract(url, signal, majorVersion) {
  const session = `web-fetch-${randomUUID()}`;
  const browser = (command, ...args) => browserArgs(majorVersion, session, command, ...args);
  try {
    await opencli(browser("open", url), signal, 30000);
    await opencli(browser("wait", "time", "3"), signal, 15000).catch(() => {});
    const chunks = [];
    let start = 0;
    do {
      const output = await opencli(browser("extract", "--chunk-size", "20000", "--start", String(start)), signal, 30000);
      const page = parseOutput(output);
      if (page?.content) chunks.push(page.content);
      start = page?.next_start_char ?? null;
    } while (start !== null);
    const content = chunks.join("\n\n").trim();
    if (!content) throw new Error("OpenCLI browser extract returned empty content");
    return { url, content, method: "opencli-browser" };
  } finally {
    await opencli(browser("close"), undefined, 10000).catch(() => {});
  }
}

export async function fetchUrl(rawUrl, { signal, timeout = 45000, wait, waitFor } = {}) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error("URL must not be empty");
  }
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  signal?.throwIfAborted();
  const majorVersion = await getOpenCliMajorVersion(signal);
  if (majorVersion >= 2) {
    const args = [
      "web", "read",
      "--url", parsed.href,
      "--stdout",
      "--window", getWindowMode(),
      "--keep-tab", "false",
    ];
    if (Number.isInteger(wait) && wait >= 0) args.push("--wait", String(wait));
    if (typeof waitFor === "string" && waitFor.trim()) args.push("--wait-for", waitFor.trim());
    const output = await opencli(args, signal, timeout);
    const content = output.trim();
    if (!content) throw new Error("OpenCLI web read returned empty content");
    return { url: parsed.href, content, method: "opencli-web-read" };
  }
  return await fetchViaBrowserExtract(parsed.href, signal, majorVersion);
}
