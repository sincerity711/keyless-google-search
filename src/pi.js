import { Type } from "typebox";
import { formatSearch, searchGoogle } from "./search.js";

export default function googleSearchExtension(pi) {
  pi.registerTool({
    name: "web_search",
    label: "Google Search",
    description: "Search Google for current information using OpenCLI. Returns a Google AI Mode answer and top search results with URLs.",
    parameters: Type.Object({
      query: Type.String({ minLength: 1, description: "Search query" }),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, description: "Maximum number of organic results (default 5)" })),
    }),
    async execute(_toolCallId, { query, limit }, signal) {
      const result = await searchGoogle(query, { limit, signal });
      return { content: [{ type: "text", text: formatSearch(result) }], details: result };
    },
  });
}
