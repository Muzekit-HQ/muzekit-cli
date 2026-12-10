import { test } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeApi, sink } from "@cli/kit/testing";
import { buildCli } from "./cli.js";
import { targetPath } from "./commands/integrate.js";

const TEST_KEY = `mk_test_${"a".repeat(32)}`;
const LIVE_KEY = `mk_live_${"b".repeat(32)}`;

async function run(argv, { env = {}, routes = {}, tty = false } = {}) {
  const api = fakeApi(routes);
  const stdout = sink(tty);
  const stderr = sink(tty);
  const dir = env.MUZEKIT_CONFIG_DIR ?? mkdtempSync(join(tmpdir(), "mz-cfg-"));
  const fullEnv = { MUZEKIT_API_URL: "https://api.test", MUZEKIT_SITE_URL: "https://site.test", MUZEKIT_MCP_URL: "https://mcp.test/mcp", MUZEKIT_CONFIG_DIR: dir, ...env };
  const code = await buildCli(fullEnv).run(argv, { stdout, stderr, env: fullEnv, fetch: api.fetch });
  const parse = (s) => {
    try {
      return JSON.parse(s);
    } catch {
      return s;
    }
  };
  return { code, out: parse(stdout.text()), err: parse(stderr.text()), calls: api.calls };
}

test("whoami with a Test key calls /v1/workspace with the key", async () => {
  const r = await run(["whoami"], { env: { MUZEKIT_API_KEY: TEST_KEY }, routes: { "GET /v1/workspace": { object: "workspace", name: "Acme", slug: "acme", environment: "test", plan: { name: "Build", live: true }, dashboard_url: "https://site.test/dashboard/acme" } } });
  assert.equal(r.code, 0);
  assert.equal(r.out.editor, "acme");
  assert.equal(r.out.key_source, "MUZEKIT_API_KEY");
  assert.equal(r.calls[0].headers.authorization, `Bearer ${TEST_KEY}`);
  assert.match(r.calls[0].headers["user-agent"], /^muzekit-cli\//);
});

test("MUZEKIT_SECRET_KEY (the name the setup guide uses) works too", async () => {
  const r = await run(["templates", "list"], { env: { MUZEKIT_SECRET_KEY: TEST_KEY }, routes: { "GET /v1/templates": { object: "list", data: [], has_more: false } } });
  assert.equal(r.code, 0);
});

test("Live needs --live with a Live key, a Live key with --live, and --yes for changes", async () => {
  const live = await run(["templates", "list"], { env: { MUZEKIT_API_KEY: LIVE_KEY } });
  assert.equal(live.code, 2);
  assert.equal(live.err.error.code, "live_flag_required");

  const testKeyLive = await run(["templates", "list", "--live"], { env: { MUZEKIT_API_KEY: TEST_KEY } });
  assert.equal(testKeyLive.code, 4);
  assert.equal(testKeyLive.err.error.code, "live_key_required");

  const routes = { "POST /v1/templates": { object: "template", id: "tpl_1" }, "GET /v1/templates": { object: "list", data: [] } };
  const noYes = await run(["templates", "create", "--name", "X", "--live"], { env: { MUZEKIT_API_KEY: LIVE_KEY }, routes });
  assert.equal(noYes.code, 2);
  assert.equal(noYes.err.error.code, "confirmation_required");
  assert.equal(noYes.calls.length, 0);

  assert.equal((await run(["templates", "list", "--live"], { env: { MUZEKIT_API_KEY: LIVE_KEY }, routes })).code, 0);
  assert.equal((await run(["templates", "create", "--name", "X", "--live", "--yes"], { env: { MUZEKIT_API_KEY: LIVE_KEY }, routes })).code, 0);
});

test("API errors keep their code, docs link and exit code", async () => {
  const r = await run(["render", "card"], {
    env: { MUZEKIT_API_KEY: TEST_KEY },
    routes: { "POST /v1/renders": { status: 429, body: { error: { type: "rate_limit_error", code: "test_renders_exhausted", message: "Today's Test renders are used up", docs_url: "https://site.test/docs/errors#test_renders_exhausted" } } } },
  });
  assert.equal(r.code, 5);
  assert.equal(r.err.error.code, "test_renders_exhausted");
  assert.equal(r.err.error.docs_url, "https://site.test/docs/errors#test_renders_exhausted");
});

test("render: typed values, Prefer: wait, and --out saves every output", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mz-out-"));
  const routes = {
    "POST /v1/renders": (c) => {
      assert.deepEqual(c.body, { template: "card", modifications: { title: "Sale", price: 29, "page2@title": "Two" }, format: "png", pages: [1, 2] });
      assert.equal(c.headers.prefer, "wait=60");
      return { status: 201, body: { object: "render", id: "rnd_1", status: "succeeded", outputs: [{ page: 1, url: "https://files.test/1.png" }, { page: 2, url: "https://files.test/2.png" }] } };
    },
    "GET /1.png": new Response(new Uint8Array([1, 2, 3])),
    "GET /2.png": new Response(new Uint8Array([4, 5])),
  };
  const r = await run(["render", "card", "-m", "title=Sale", "-m", "price=29", "-m", "page2@title=Two", "--format", "png", "--pages", "1,2", "--out", join(dir, "card.png")], { env: { MUZEKIT_API_KEY: TEST_KEY }, routes });
  assert.equal(r.code, 0, JSON.stringify(r.err));
  assert.deepEqual(r.out.saved.map((s) => s.bytes), [3, 2]);
  assert.ok(existsSync(join(dir, "card-1.png")) && existsSync(join(dir, "card-2.png")));
});

test("templates pull then push sends the saved revision; a conflict comes back as an error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mz-doc-"));
  const file = join(dir, "card.json");
  const routes = {
    "GET /v1/templates/card/document": { document: { pages: [] }, revision: 4 },
    "PUT /v1/templates/card/document": (c) => (c.body.revision === 4 ? { revision: 5 } : { status: 409, body: { error: { type: "conflict_error", code: "revision_conflict", message: "Someone saved first" } } }),
  };
  const env = { MUZEKIT_API_KEY: TEST_KEY };
  assert.equal((await run(["templates", "pull", "card", "--out", file], { env, routes })).code, 0);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).revision, 4);
  const pushed = await run(["templates", "push", "card", "--file", file], { env, routes });
  assert.equal(pushed.code, 0);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).revision, 5);
  const conflict = await run(["templates", "push", "card", "--file", file], { env, routes });
  assert.equal(conflict.err.error.code, "revision_conflict");
});

test("init writes the guide's new files for the detected stack, never existing files or the key", async () => {
  const app = mkdtempSync(join(tmpdir(), "mz-app-"));
  writeFileSync(join(app, "package.json"), JSON.stringify({ dependencies: { next: "16" } }));
  mkdirSync(join(app, "src", "app"), { recursive: true });
  mkdirSync(join(app, "src", "components"), { recursive: true });
  writeFileSync(join(app, "src", "components", "muzekit-editor.jsx"), "// mine\n");
  const routes = {
    "GET /v1/setup": (c) => {
      assert.equal(c.url.searchParams.get("stack"), "nextjs-app");
      return {
        object: "setup",
        guide: {
          stack: "nextjs-app",
          label: "Next.js (App Router)",
          env: { name: "MUZEKIT_SECRET_KEY", file: ".env.local" },
          files: [
            { path: "app/api/muzekit-session/route.js", purpose: "Opens a session", code: "export async function POST() {}" },
            { path: "components/muzekit-editor.jsx", purpose: "The editor", code: "export default function E() {}" },
            { path: "app/editor/page.jsx", purpose: "The page", code: "export default function P() {}" },
          ],
          notes: ["Never commit the key."],
        },
        status: { testKey: true, embedded: false },
      };
    },
  };
  const r = await run(["init", "--dir", app], { env: { MUZEKIT_API_KEY: TEST_KEY }, routes });
  assert.equal(r.code, 0, JSON.stringify(r.err));
  assert.deepEqual(
    r.out.files.map((f) => [f.path, f.status]),
    [
      ["src/app/api/muzekit-session/route.js", "written"],
      ["src/components/muzekit-editor.jsx", "exists"],
      ["src/app/editor/page.jsx", "written"],
    ],
  );
  assert.equal(readFileSync(join(app, "src", "components", "muzekit-editor.jsx"), "utf8"), "// mine\n");
  assert.ok(!existsSync(join(app, ".env.local")));
  assert.match(r.out.next.join(" "), /MUZEKIT_SECRET_KEY in \.env\.local/);
});

test("guide paths that need a person stay manual", () => {
  const p = { srcDir: false };
  assert.equal(targetPath("server: your backend", p), null);
  assert.equal(targetPath("server.js (or your routes file)", p), null);
  assert.equal(targetPath("yourapp/views.py", p), null);
  assert.equal(targetPath("routes/web.php", p), "routes/web.php");
});

test("tools and webhooks need a browser sign-in; the error says how", async () => {
  const r = await run(["webhooks", "list"], { env: { MUZEKIT_API_KEY: TEST_KEY } });
  assert.equal(r.code, 3);
  assert.equal(r.err.error.code, "login_required");
  const t = await run(["tools", "list"], { env: { MUZEKIT_API_KEY: TEST_KEY } });
  assert.equal(t.err.error.code, "login_required");
});

test("after a browser sign-in, commands run MCP tools with the editor and environment", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mz-oauth-"));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ current: "default", profiles: { default: { editor: "acme", oauth: { access_token: "mka_x", refresh_token: "mkr_x", expires_at: Date.now() + 3_600_000 } } } }));
  const routes = {
    "POST /mcp": (c) => {
      assert.equal(c.headers.authorization, "Bearer mka_x");
      assert.equal(c.body.method, "tools/call");
      assert.deepEqual(c.body.params, { name: "list_templates", arguments: { editor: "acme", environment: "test" } });
      return { jsonrpc: "2.0", id: c.body.id, result: { content: [{ type: "text", text: "{}" }], structuredContent: { object: "list", data: [{ id: "tpl_1", name: "Card" }] } } };
    },
  };
  const r = await run(["templates", "list"], { env: { MUZEKIT_CONFIG_DIR: dir }, routes });
  assert.equal(r.code, 0, JSON.stringify(r.err));
  assert.equal(r.out.data[0].id, "tpl_1");
});

test("an expired sign-in refreshes once and saves the new tokens", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mz-refresh-"));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ current: "default", profiles: { default: { oauth: { access_token: "old", refresh_token: "mkr_old", expires_at: Date.now() - 1000 } } } }));
  const routes = {
    "POST /oauth/token": { access_token: "new", refresh_token: "mkr_new", expires_in: 3600 },
    "POST /mcp": (c) => ({ jsonrpc: "2.0", id: c.body.id, result: { structuredContent: { ok: c.headers.authorization === "Bearer new" }, content: [] } }),
  };
  const r = await run(["brand"], { env: { MUZEKIT_CONFIG_DIR: dir }, routes });
  assert.equal(r.code, 0, JSON.stringify(r.err));
  assert.equal(r.out.ok, true);
  const saved = JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).profiles.default.oauth;
  assert.equal(saved.refresh_token, "mkr_new");
});

test("api get strips /v1 and sends the key", async () => {
  const r = await run(["api", "get", "/v1/usage", "-q", "days=7"], { env: { MUZEKIT_API_KEY: TEST_KEY }, routes: { "GET /v1/usage": (c) => ({ days: c.url.searchParams.get("days") }) } });
  assert.deepEqual(r.out, { days: "7" });
});

// The docs page lives in the product site, in lino only (not in the public repo).
const { PAGE: DOCS_PAGE } = await import("./reference.js");
test.skipIf(!existsSync(DOCS_PAGE))("the docs page's Commands section matches the CLI (pnpm --filter <cli> reference)", async () => {
  const { readFileSync: read } = await import("node:fs");
  const { PAGE, referencePage } = await import("./reference.js");
  const current = read(PAGE, "utf8");
  assert.equal(current, referencePage(current), "Run the CLI's reference script to update the docs page.");
});

test("older Test key prefixes still count as Test keys", async () => {
  const { keyEnvironment } = await import("./client.js");
  const body = "a".repeat(32);
  assert.deepEqual(["test", "dev", "staging", "sandbox"].map((p) => keyEnvironment(`mk_${p}_${body}`)), ["test", "test", "test", "test"]);
  assert.equal(keyEnvironment(`mk_live_${body}`), "live");
  assert.equal(keyEnvironment(`mk_prod_${body}`), null);
  assert.equal(keyEnvironment("mk_test_short"), null);
});
