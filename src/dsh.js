import { fetchUrl } from "./fetch.js";
import { searchGoogle } from "./search.js";

export const name = "opencli-web";
export const inject = ["web"];

function webError(message, code = "WEB_PROVIDER_ERROR", cause) {
  const err = new Error(message, cause ? { cause } : undefined);
  err.name = "WebError";
  err.code = code;
  return err;
}

export function apply(ctx) {
  ctx.web.registerSearchProvider({
    id: "opencli-google",
    title: "Google via OpenCLI",
    description: "Google Search and AI Mode through OpenCLI and local Chrome",
    available: () => true,
    async search(request, signal) {
      const limit = Number.isInteger(request?.maxResults) && request.maxResults >= 1
        ? Math.min(request.maxResults, 100)
        : 5;
      try {
        const { ai, results } = await searchGoogle(request.query, { limit, signal });
        return {
          ...(ai?.content ? { content: ai.content } : {}),
          sources: results.map(item => ({
            url: item.url,
            title: item.title,
            ...(item.content ? { snippet: item.content } : {}),
          })),
          truncated: false,
        };
      } catch (error) {
        if (signal?.aborted) throw webError(error.message || "Web search aborted", "WEB_ABORTED", error);
        throw webError(error.message || "OpenCLI Google search failed", "WEB_PROVIDER_ERROR", error);
      }
    },
  });

  ctx.web.registerFetchProvider({
    id: "opencli-browser",
    title: "Browser via OpenCLI",
    description: "Fetch web pages as Markdown through OpenCLI and local Chrome",
    available: () => true,
    async fetch(request, signal) {
      try {
        const result = await fetchUrl(request.url, { signal });
        return {
          url: result.url,
          statusCode: 200,
          body: { kind: "text", content: result.content },
          truncated: false,
        };
      } catch (error) {
        if (signal?.aborted) throw webError(error.message || "Web fetch aborted", "WEB_ABORTED", error);
        const code = /invalid url|unsupported url/i.test(error.message)
          ? "WEB_INVALID_URL"
          : error.timedOut || /timed out/i.test(error.message)
            ? "WEB_FETCH_TIMEOUT"
            : "WEB_PROVIDER_ERROR";
        throw webError(error.message || "OpenCLI browser fetch failed", code, error);
      }
    },
  });
}
