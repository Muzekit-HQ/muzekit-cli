// Who this call is and where it goes. Two ways in:
// - an API key (MUZEKIT_API_KEY, MUZEKIT_SECRET_KEY or --api-key): calls the
//   REST API (/v1) directly. Agents, CI and servers use this.
// - `muzekit login` (OAuth in the browser): calls the hosted MCP server's
//   tools, which reach everything a member may do, webhooks and team too.
// Test is the default. Live needs --live on the call, and changes in Live
// need --yes as well.

import { CliError, EXIT, confirm, createMcpClient, openConfig, refreshTokens, request, tokenExpired } from "@cli/kit";

export const CLIENT_ID = "muzekit-cli";
export const VERSION = process.env.MUZEKIT_CLI_VERSION || "0.1.0-dev";

/** The service addresses; MUZEKIT_*_URL point the CLI at a local stack. */
export function urls(env) {
  const api = (env.MUZEKIT_API_URL || "https://api.muzekit.com").replace(/\/$/, "");
  return {
    api,
    mcp: (env.MUZEKIT_MCP_URL || "https://mcp.muzekit.com/mcp").replace(/\/$/, ""),
    site: (env.MUZEKIT_SITE_URL || "https://muzekit.com").replace(/\/$/, ""),
    app: (env.MUZEKIT_APP_URL || env.MUZEKIT_SITE_URL || "https://muzekit.com").replace(/\/$/, ""),
  };
}

// mk_test_ and mk_live_, plus the older mk_dev_, mk_staging_ and mk_sandbox_
// Test keys the API still accepts.
const KEY_RE = /^mk_(test|live|dev|staging|sandbox)_[0-9A-Za-z]{32}$/;
export const keyEnvironment = (key) => {
  const prefix = KEY_RE.exec(key)?.[1];
  return prefix ? (prefix === "live" ? "live" : "test") : null;
};

/** Added to every command that reaches an editor. */
export const SCOPE_FLAGS = {
  live: { type: "boolean", summary: "Use Live instead of Test (changes in Live also need --yes)" },
  editor: { type: "string", summary: "The editor's slug (signed in with several editors)", placeholder: "slug" },
};

/** The CLI's context for one run: config, sign-in, and the ways to call Muzekit. */
export function muzekitContext(base) {
  const { env, flags, fetch } = base;
  const u = urls(env);
  const config = openConfig("muzekit", { env });
  const profileName = config.profileName(flags.profile);
  const profile = config.profile(profileName);
  const environment = flags.live ? "live" : "test";

  /** The sign-in this call uses, or null. */
  function auth() {
    const key = flags.apiKey || env.MUZEKIT_API_KEY || env.MUZEKIT_SECRET_KEY || profile.key;
    if (key) {
      const keyEnv = keyEnvironment(key);
      if (!keyEnv) throw new CliError("That isn't a Muzekit API key (mk_test_… or mk_live_…)", { code: "invalid_api_key", exit: EXIT.auth, next: "Copy a key from API keys in the dashboard." });
      const source = flags.apiKey ? "--api-key" : env.MUZEKIT_API_KEY ? "MUZEKIT_API_KEY" : env.MUZEKIT_SECRET_KEY ? "MUZEKIT_SECRET_KEY" : "saved key";
      return { type: "key", key, environment: keyEnv, source };
    }
    if (profile.oauth?.access_token) return { type: "oauth", ...profile.oauth };
    return null;
  }

  function need() {
    const a = auth();
    if (!a) {
      throw new CliError("Not signed in to Muzekit", {
        code: "not_signed_in",
        exit: EXIT.auth,
        next: "Set MUZEKIT_API_KEY to a Test key (mk_test_…) from API keys in the dashboard, or run `muzekit login` to sign in with your browser.",
      });
    }
    if (a.type === "key") {
      if (environment === "live" && a.environment !== "live") throw new CliError("--live needs a Live key (mk_live_…); this is a Test key", { code: "live_key_required", exit: EXIT.plan });
      if (a.environment === "live" && environment !== "live") {
        throw new CliError("This is a Live key: add --live to use it", { code: "live_flag_required", exit: EXIT.usage, next: "Live changes real users' data. Use a Test key (mk_test_…) while building." });
      }
    }
    return a;
  }

  async function guardLive(write) {
    if (environment !== "live" || !write || flags.yes) return;
    if (base.out.tty && !base.out.json && (await confirm("This changes Live. Go on? [y/N] "))) return;
    throw new CliError("This changes Live", { code: "confirmation_required", exit: EXIT.usage, next: "Add --yes to change Live." });
  }

  const headers = () => ({ "user-agent": `muzekit-cli/${VERSION} node/${process.versions.node}` });

  /** /v1 with the API key. */
  async function v1(method, path, { query, body, prefer, idempotencyKey, raw, headers: extra } = {}) {
    const a = need();
    if (a.type !== "key") throw new CliError("This command calls the REST API, which needs an API key", { code: "api_key_required", exit: EXIT.auth, next: "Set MUZEKIT_API_KEY (mk_test_…), or use `muzekit tools run` with your browser sign-in." });
    await guardLive(method !== "GET");
    const res = await request(
      {
        method,
        url: `${u.api}/v1${path}`,
        query,
        body,
        raw,
        timeoutMs: prefer ? 120_000 : 60_000,
        headers: { authorization: `Bearer ${a.key}`, ...headers(), ...(prefer ? { prefer } : {}), ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}), ...(extra ?? {}) },
      },
      { fetch },
    );
    return res;
  }

  /** A fresh OAuth access token (refreshed and saved when it ran out). */
  async function accessToken() {
    const a = need();
    if (a.type !== "oauth") throw new CliError("This needs `muzekit login`", { code: "login_required", exit: EXIT.auth });
    if (!tokenExpired(a)) return a.access_token;
    if (!a.refresh_token) throw new CliError("Your sign-in ran out", { code: "token_expired", exit: EXIT.auth, next: "Run `muzekit login` again." });
    try {
      const next = await refreshTokens({ tokenUrl: `${u.api}/oauth/token`, clientId: CLIENT_ID, refreshToken: a.refresh_token, fetch });
      config.update(profileName, { oauth: { ...a, ...next, type: undefined } });
      profile.oauth = config.profile(profileName).oauth;
      return next.access_token;
    } catch (e) {
      throw new CliError("Your sign-in ran out", { code: "token_expired", exit: EXIT.auth, next: "Run `muzekit login` again.", details: { cause: e.code } });
    }
  }

  let mcpClient;
  const mcp = async () =>
    (mcpClient ??= createMcpClient({ url: u.mcp, token: accessToken, headers: headers(), fetch, clientName: "muzekit-cli", clientVersion: VERSION }));

  /** Runs an MCP tool with the editor and environment of this call. */
  async function tool(name, args = {}, { write = false, environmentless = false } = {}) {
    await guardLive(write);
    const client = await mcp();
    const editor = flags.editor || profile.editor;
    const r = await client.callTool(name, { ...(editor ? { editor } : {}), ...(environmentless ? {} : { environment }), ...args });
    if (!r.ok) {
      const e = r.data?.error ?? {};
      throw new CliError(e.message ?? (r.text || "Muzekit refused"), { code: e.code ?? "tool_error", next: r.data?.next, exit: /forbidden|scope|not_granted/.test(e.code ?? "") ? EXIT.plan : EXIT.error });
    }
    return r.data;
  }

  /**
   * One operation, by whichever sign-in this call has.
   * @param {{ v1?: { method: string, path: string, query?: any, body?: any, prefer?: string }, tool?: { name: string, args?: any, environmentless?: boolean }, write?: boolean }} o
   */
  async function op(o) {
    const a = need();
    if (a.type === "key") {
      if (!o.v1) throw new CliError("This needs `muzekit login`: an API key can't reach it", { code: "login_required", exit: EXIT.auth, next: "Run `muzekit login` (browser sign-in as a team member), then try again." });
      return (await v1(o.v1.method, o.v1.path, o.v1)).data;
    }
    if (!o.tool) throw new CliError("This needs an API key", { code: "api_key_required", exit: EXIT.auth, next: "Set MUZEKIT_API_KEY to a key from API keys in the dashboard." });
    return tool(o.tool.name, o.tool.args, { write: o.write ?? (o.v1 ? o.v1.method !== "GET" : false), environmentless: o.tool.environmentless });
  }

  return { mz: { urls: u, config, profileName, profile, environment, auth, need, v1, tool, op, mcp, accessToken } };
}
