import { Plugin } from "@opencode/plugin";
import { fetchUrl, isBlockedOrEmptyFetch } from "./fetch.js";
import { searchGoogle } from "./search.js";

export default Plugin.define({
  id: "keyless-google-search",
  async setup(ctx) {
    await ctx.websearch.transform(editor => {
      editor.add({
        id: "opencli-google",
        name: "Google via OpenCLI",
        async execute({ query }, { signal }) {
          const { ai, results, warnings } = await searchGoogle(query, { signal });
          const items = ai ? [{
            title: "Google AI Mode (generated; verify against sources)",
            url: ai.url,
            content: ai.content,
            time: {},
          }, ...results] : results;
          if (warnings.length) {
            if (items.length) items[0] = { ...items[0], content: `${warnings.join("\n")}\n\n${items[0].content}` };
            else items.push({ title: "Google search warning", url: `https://www.google.com/search?q=${encodeURIComponent(query)}`, content: warnings.join("\n"), time: {} });
          }
          return items;
        },
      });
      editor.default.set("opencli-google");
    });

    await ctx.tool.transform(editor => {
      const orig = editor.get("webfetch");
      if (!orig) return;
      const origExecute = orig.execute;
      editor.update("webfetch", tool => {
        tool.execute = async (input, context) => {
          let res;
          try {
            res = await origExecute(input, context);
            const text = typeof res?.content === "string"
              ? res.content
              : Array.isArray(res?.content)
                ? res.content.filter(c => c?.type === "text").map(c => c.text).join("\n")
                : typeof res?.output === "string"
                  ? res.output
                  : "";
            if (!isBlockedOrEmptyFetch(text)) return res;
          } catch (error) {
            if (context?.signal?.aborted) throw error;
            if (typeof input?.url !== "string" || !/^https?:\/\//i.test(input.url.trim())) throw error;
          }
          if (typeof input?.url !== "string" || !/^https?:\/\//i.test(input.url.trim())) return res;
          const fetched = await fetchUrl(input.url, { signal: context?.signal });
          return {
            content: fetched.content,
            metadata: { ...(res?.metadata ?? {}), url: fetched.url, method: fetched.method, fallback: true },
          };
        };
      });
    });
  },
});
