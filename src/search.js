import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const ANSWER_SELECTOR = "#aim-chrome-initial-inline-async-container";
const POLL_SCRIPT = `(() => {
  const answer = document.querySelector(${JSON.stringify(ANSWER_SELECTOR)});
  const stop = [...document.querySelectorAll('button')].some(button =>
    button.getClientRects().length && /^(stop|stop generating)$/i.test(button.getAttribute('aria-label') || ''));
  const copy = [...document.querySelectorAll('button')].some(button =>
    button.getClientRects().length && button.getAttribute('aria-label') === 'Copy text');
  return { text: answer?.innerText?.trim() || '', stop, copy };
})()`;

async function opencli(args, signal, timeout = 20000) {
  try {
    const { stdout } = await execFileAsync("opencli", args, {
      signal, timeout, maxBuffer: 4 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error;
    const detail = error.stderr?.trim() || error.message;
    throw new Error(`OpenCLI ${args.slice(0, 2).join(" ")} failed: ${detail}`, { cause: error });
  }
}

function normalizeGoogleLinks(markdown) {
  return markdown.replace(/\]\((\/[^\s)]*)\)/g, (_match, path) => {
    const redirect = new URL(path, "https://www.google.com");
    const target = redirect.pathname === "/url" ? redirect.searchParams.get("url") : null;
    const url = target && /^https?:\/\//i.test(target) ? target : redirect.href;
    return `](${url.replaceAll("(", "%28").replaceAll(")", "%29")})`;
  });
}

async function organicSearch(query, limit, signal) {
  const output = await opencli(["google", "search", query, "--limit", String(limit), "-f", "json"], signal);
  const data = JSON.parse(output);
  if (!Array.isArray(data)) throw new Error("OpenCLI Google search returned an unexpected response");
  return data.filter(item => item.type === "result" && item.url && item.title)
    .slice(0, limit)
    .map(item => ({ title: item.title, url: item.url, content: item.snippet || "", time: {} }));
}

async function aiSearch(query, signal) {
  const session = `google-search-${randomUUID()}`;
  const url = new URL("https://www.google.com/search");
  url.searchParams.set("q", query);
  url.searchParams.set("udm", "50");
  url.searchParams.set("hl", "en");
  const args = ["browser", session];
  try {
    await opencli([...args, "open", url.href], signal, 30000);
    const deadline = Date.now() + 60000;
    let ready = false;
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      const state = JSON.parse(await opencli([...args, "eval", POLL_SCRIPT], signal));
      if (state.text && state.copy && !state.stop) {
        ready = true;
        break;
      }
      await new Promise((resolve, reject) => {
        const timer = setTimeout(done, 1000);
        function done() { signal?.removeEventListener("abort", abort); resolve(); }
        function abort() { clearTimeout(timer); reject(signal.reason); }
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) abort();
      });
    }
    if (!ready) throw new Error("Google AI Mode did not finish within 60 seconds; check browser sign-in, availability, or CAPTCHA");

    const chunks = [];
    let start = 0;
    do {
      const output = await opencli([...args, "extract", "--selector", ANSWER_SELECTOR, "--chunk-size", "20000", "--start", String(start)], signal);
      const page = JSON.parse(output);
      chunks.push(page.content);
      start = page.next_start_char;
    } while (start !== null);
    const answer = normalizeGoogleLinks(chunks.join("\n\n").trim());
    if (!answer) throw new Error("Google AI Mode returned an empty answer");
    return { url: url.href, content: answer };
  } finally {
    // Closing a lease must still run when the caller cancels.
    await opencli([...args, "close"], undefined, 10000).catch(() => {});
  }
}

export async function searchGoogle(query, { limit = 5, signal } = {}) {
  if (typeof query !== "string" || !query.trim()) throw new Error("Search query must not be empty");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Result limit must be an integer between 1 and 100");
  signal?.throwIfAborted();
  const [ai, organic] = await Promise.allSettled([
    aiSearch(query, signal), organicSearch(query, limit, signal),
  ]);
  signal?.throwIfAborted();
  if (ai.status === "rejected" && organic.status === "rejected") {
    throw new AggregateError([ai.reason, organic.reason], `Google search failed: AI Mode: ${ai.reason.message}; results: ${organic.reason.message}`);
  }
  return {
    ai: ai.status === "fulfilled" ? ai.value : null,
    results: organic.status === "fulfilled" ? organic.value : [],
    warnings: [
      ...(ai.status === "rejected" ? [`AI Mode unavailable: ${ai.reason.message}`] : []),
      ...(organic.status === "rejected" ? [`Google results unavailable: ${organic.reason.message}`] : []),
    ],
  };
}

export function formatSearch({ ai, results, warnings }) {
  const sections = [];
  if (warnings.length) sections.push(warnings.map(warning => `Warning: ${warning}`).join("\n"));
  if (ai) sections.push(`## Google AI Mode (generated; verify against sources)\n${ai.content}`);
  sections.push(`## Google search results\n${results.length ? results.map(result => `- [${result.title}](${result.url})\n  ${result.content}`).join("\n") : "No organic results returned."}`);
  return sections.join("\n\n");
}
