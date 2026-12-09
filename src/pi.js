import { Type } from "typebox";
import { fetchUrl } from "./fetch.js";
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

  pi.registerTool({
    name: "web_fetch",
    label: "Web Fetch",
    description: "Fetch a web page as Markdown using OpenCLI and the connected Chrome browser.",
    parameters: Type.Object({
      url: Type.String({ minLength: 1, description: "HTTP(S) URL to fetch" }),
    }),
    async execute(_toolCallId, { url }, signal) {
      const result = await fetchUrl(url, { signal });
      return { content: [{ type: "text", text: result.content }], details: result };
    },
  });
}
