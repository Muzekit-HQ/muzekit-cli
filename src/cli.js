// The Muzekit CLI: its commands on the shared kit (@cli/kit).

import { CliError, EXIT, agentSetupCommand, apiCommands, createCli, docsCommands, request, toolsCommands } from "@cli/kit";
import { VERSION, muzekitContext, urls } from "./client.js";
import { accountCommands } from "./commands/account.js";
import { integrateCommands } from "./commands/integrate.js";
import { resourceCommands } from "./commands/resources.js";

/**
 * Muzekit's docs search: the site's own index (built with each deploy,
 * fetched now), ranked here by title, then headings, then text.
 */
export async function searchMuzekitDocs(site, query, { fetch } = {}) {
  const { data } = await request({ url: `${site}/docs/search-index.json`, timeoutMs: 20_000 }, { fetch });
  // "Next.js" and "nextjs" match; "sessions" finds "Create a session".
  const norm = (t) => String(t ?? "").toLowerCase().replace(/[.\-_/]/g, "");
  const words = norm(query)
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
  const hits = [];
  for (const page of Array.isArray(data) ? data : []) {
    const title = norm(page.title);
    const desc = norm(page.description);
    const slug = norm(page.slug);
    const sections = page.sections?.length ? page.sections : [{}];
    const all = `${title} ${desc} ${slug} ${sections.map((x) => `${norm(x.heading)} ${norm(x.text)}`).join(" ")}`;
    if (!words.every((w) => all.includes(w))) continue;
    let best = null;
    for (const sec of sections) {
      const heading = norm(sec.heading);
      const text = norm(sec.text);
      const score = words.reduce((n, w) => n + (title.includes(w) ? 6 : 0) + (slug.includes(w) ? 4 : 0) + (heading.includes(w) ? 3 : 0) + (desc.includes(w) ? 2 : 0) + (text.includes(w) ? 1 : 0), 0);
      if (!best || score > best.score) best = { score, section: sec };
    }
    hits.push({
      score: best.score,
      title: page.title,
      url: `/docs/${page.slug}${best.section.id ? `#${best.section.id}` : ""}`,
      section: best.section.heading ?? undefined,
      description: page.description,
      api: Boolean(page.method) || String(page.slug).startsWith("api-reference"),
    });
  }
  return hits.sort((a, b) => b.score - a.score);
}

export function buildCli(env = process.env) {
  const u = urls(env);
  const commands = [
    ...integrateCommands,
    ...accountCommands,
    ...resourceCommands,
    ...toolsCommands({ product: "Muzekit", mcp: async (ctx) => {
      if (ctx.mz.need().type !== "oauth") throw new CliError("`tools` runs Muzekit's MCP operations, which need a browser sign-in", { code: "login_required", exit: EXIT.auth, next: "Run `muzekit login`. With an API key, use the named commands or `muzekit api get /v1/...`." });
      return ctx.mz.mcp();
    } }),
    ...apiCommands({
      product: "Muzekit",
      example: "api {method} /v1/templates",
      call: async (ctx, method, path, o) => {
        const p = path.replace(/^\/v1(?=\/|$)/, "");
        const res = await ctx.mz.v1(method, p || "/", { query: o.query, body: o.body, headers: o.headers });
        return { status: res.status, data: res.data };
      },
    }),
    ...docsCommands({ site: u.site, product: "Muzekit", search: (q, o) => searchMuzekitDocs(u.site, q, o) }),
    agentSetupCommand({ product: "Muzekit", server: "muzekit", mcpUrl: u.mcp, skillsRepo: "muzekit-hq/muzekit-agent-skills" }),
  ];
  return createCli({
    bin: "muzekit",
    product: "Muzekit",
    version: VERSION,
    tagline: "add the white-label image and video editor to your app, from the terminal",
    docsUrl: `${u.site}/docs/cli`,
    footer: "Sign in: set MUZEKIT_API_KEY (agents, CI) or run `muzekit login` (browser). Test is the default; --live for Live.",
    commands,
    context: (base) => muzekitContext(base),
  });
}
