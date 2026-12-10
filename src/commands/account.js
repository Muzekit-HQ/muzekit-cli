// Signing in, who you are, which editor.

import { CliError, EXIT, loopbackLogin, request } from "@cli/kit";
import { CLIENT_ID, SCOPE_FLAGS, keyEnvironment } from "../client.js";

const G = "Account";

export const accountCommands = [
  {
    name: "login",
    group: G,
    summary: "Sign in with your browser (or save an API key with --with-key)",
    description:
      "Opens Muzekit in your browser to sign in as a member of your editor's team; the CLI then reaches every operation you may do (templates, renders, users, webhooks, team) through Muzekit's MCP server. Agents and CI don't need this: set MUZEKIT_API_KEY instead. --with-key reads a key from stdin and saves it for this profile.",
    flags: {
      "with-key": { type: "boolean", summary: "Read an API key from stdin and save it (echo $KEY | muzekit login --with-key)" },
      "no-browser": { type: "boolean", summary: "Print the sign-in link instead of opening it" },
      timeout: { type: "number", summary: "Seconds to wait for you to approve", default: 300, placeholder: "s" },
    },
    examples: ["login", "login --no-browser", "$ echo $MUZEKIT_API_KEY | muzekit login --with-key"],
    auth: false,
    run: async ({ flags, out, mz, fetch }) => {
      if (flags.withKey) {
        const key = (await readStdin()).trim();
        if (!keyEnvironment(key)) throw new CliError("stdin had no Muzekit API key (mk_test_… or mk_live_…)", { code: "invalid_api_key", exit: EXIT.auth });
        mz.config.update(mz.profileName, { key, oauth: undefined });
        return out.result({ signed_in: true, method: "api_key", environment: keyEnvironment(key), profile: mz.profileName, config: mz.config.file }, (r) => `Saved a ${r.environment} key for profile "${r.profile}".`);
      }
      const tokens = await loopbackLogin({
        product: "Muzekit",
        authorizeUrl: `${mz.urls.api}/oauth/authorize`,
        tokenUrl: `${mz.urls.api}/oauth/token`,
        clientId: CLIENT_ID,
        open: !flags.noBrowser,
              timeoutMs: (flags.timeout ?? 300) * 1000,
        fetch,
        onUrl: (url, opened) => out.notice(opened ? `Opening your browser to sign in to Muzekit...\nIf it didn't open: ${url}` : `Open this link to sign in to Muzekit:\n${url}`),
      });
      const { refresh_token, access_token, expires_at, scope } = tokens;
      mz.config.update(mz.profileName, { oauth: { access_token, refresh_token, expires_at, scope }, key: undefined });
      mz.profile.oauth = { access_token, refresh_token, expires_at, scope };
      const ctx = await mz.tool("list_editors", {}, { environmentless: true }).catch(() => null);
      const editors = (ctx?.editors ?? []).map((e) => ({ slug: e.slug, title: e.title, role: e.role }));
      if (editors.length === 1) mz.config.update(mz.profileName, { editor: editors[0].slug });
      out.result(
        { signed_in: true, method: "oauth", member: ctx?.member?.email ?? null, editors, profile: mz.profileName, config: mz.config.file },
        (r, c) => `${c.green("✓")} Signed in${r.member ? ` as ${r.member}` : ""}.\n${r.editors.length ? `Editors: ${r.editors.map((e) => `${e.slug} (${e.role})`).join(", ")}` : ""}${r.editors.length > 1 ? `\nPick one: muzekit editors use <slug>` : ""}`,
      );
    },
  },
  {
    name: "logout",
    group: G,
    summary: "Sign out and forget the saved key or sign-in",
    auth: false,
    run: async ({ out, mz, fetch }) => {
      const p = mz.profile;
      if (p.oauth?.refresh_token) {
        await request({ method: "POST", url: `${mz.urls.api}/oauth/revoke`, form: { token: p.oauth.refresh_token, client_id: CLIENT_ID } }, { fetch }).catch(() => {});
      }
      mz.config.remove(mz.profileName);
      out.result({ signed_out: true, profile: mz.profileName }, () => `Signed out of profile "${mz.profileName}".`);
    },
  },
  {
    name: "whoami",
    group: G,
    summary: "Show the sign-in, editor and environment this CLI uses",
    flags: SCOPE_FLAGS,
    examples: ["whoami", "whoami --json"],
    run: async ({ out, mz }) => {
      const a = mz.need();
      if (a.type === "key") {
        const w = (await mz.v1("GET", "/workspace")).data;
        return out.result(
          { method: "api_key", key_source: a.source, environment: w.environment, editor: w.slug, name: w.name, plan: w.plan?.name ?? null, live_allowed: w.plan?.live ?? null, dashboard_url: w.dashboard_url },
          (r, c) => `${c.bold(r.name)} (${r.editor}), ${r.environment}\nSigned in with an API key (${r.key_source})\nDashboard: ${r.dashboard_url}`,
        );
      }
      const ctx = await mz.tool("list_editors", {}, { environmentless: true });
      out.result(
        { method: "oauth", member: ctx.member?.email ?? null, editor: mz.config.profile(mz.profileName).editor ?? null, environment: mz.environment, editors: (ctx.editors ?? []).map((e) => ({ slug: e.slug, title: e.title, role: e.role })) },
        (r, c) => `Signed in${r.member ? ` as ${c.bold(r.member)}` : ""} (browser sign-in)\nEditor: ${r.editor ?? "(none picked)"}, ${r.environment}\nEditors: ${r.editors.map((e) => `${e.slug} (${e.role})`).join(", ") || "none"}`,
      );
    },
  },
  {
    name: "editors list",
    group: G,
    summary: "List the editors this sign-in reaches",
    run: async ({ out, mz }) => {
      const a = mz.need();
      if (a.type === "key") {
        const w = (await mz.v1("GET", "/workspace")).data;
        return out.result([{ slug: w.slug, title: w.name, environment: w.environment, current: true }]);
      }
      const ctx = await mz.tool("list_editors", {}, { environmentless: true });
      const current = mz.config.profile(mz.profileName).editor;
      out.result((ctx.editors ?? []).map((e) => ({ slug: e.slug, title: e.title, role: e.role, current: e.slug === current })));
    },
  },
  {
    name: "editors use",
    group: G,
    summary: "Pick the editor later commands use (browser sign-in)",
    args: [{ name: "slug", summary: "The editor's slug (from editors list)", required: true }],
    run: async ({ args, out, mz }) => {
      const a = mz.need();
      if (a.type === "key") throw new CliError("An API key belongs to one editor already", { code: "usage", exit: EXIT.usage });
      const ctx = await mz.tool("list_editors", {}, { environmentless: true });
      if (!(ctx.editors ?? []).some((e) => e.slug === args.slug)) {
        throw new CliError(`This sign-in doesn't reach "${args.slug}"`, { code: "editor_not_connected", next: `It reaches: ${(ctx.editors ?? []).map((e) => e.slug).join(", ") || "none"}. To add one, run muzekit login again and pick it.` });
      }
      mz.config.update(mz.profileName, { editor: args.slug });
      out.result({ editor: args.slug }, () => `Using ${args.slug}.`);
    },
  },
];

async function readStdin() {
  if (process.stdin.isTTY) throw new CliError("Pipe the key in: echo $MUZEKIT_API_KEY | muzekit login --with-key", { code: "usage", exit: EXIT.usage });
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
}
