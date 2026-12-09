import { fetchUrl, isBlockedOrEmptyFetch, stripUrlSelector } from "./fetch.js";
import { formatSearch, searchGoogle } from "./search.js";

export default function googleSearchExtension(pi) {
  const z = pi.zod;
  pi.registerTool({
    name: "web_search",
    label: "Google Search",
    description: "Search Google for current information using OpenCLI. Returns a Google AI Mode answer and top search results with URLs.",
    approval: "read",
    loadMode: "essential",
    parameters: z.object({
      query: z.string().min(1).describe("Search query"),
      limit: z.number().int().min(1).max(100).optional().describe("Maximum number of organic results (default 5)"),
    }),
    async execute(_toolCallId, { query, limit }, signal) {
      const result = await searchGoogle(query, { limit, signal });
      return { content: [{ type: "text", text: formatSearch(result) }], details: result };
    },
  });

  pi.on("tool_result", async (event, ctx) => {
    if (event.toolName !== "read") return;
    const rawPath = event.input?.path;
    const { url } = stripUrlSelector(rawPath);
    if (!url) return;

    const currentText = (event.content ?? [])
      .filter(item => item?.type === "text" && typeof item.text === "string")
      .map(item => item.text)
      .join("\n");

    if (!event.isError && !isBlockedOrEmptyFetch(currentText)) return;

    try {
      const result = await fetchUrl(url, { signal: ctx?.signal });
      return {
        content: [{ type: "text", text: result.content }],
        details: { ...(event.details ?? {}), kind: "url", url: result.url, method: result.method, fallback: true },
        isError: false,
      };
    } catch {
      return;
    }
  });
}
