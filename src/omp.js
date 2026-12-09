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
}
