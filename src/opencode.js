import { Plugin } from "@opencode/plugin";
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
  },
});
