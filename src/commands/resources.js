// Templates, renders, users, sessions, webhooks, usage, brand, team.
// Each command names its /v1 route (API key) and its MCP tool (browser
// sign-in); both answer the same JSON.

import { readFileSync, writeFileSync } from "node:fs";
import { CliError, EXIT, keyValues, parseJson, saveFiles, table } from "@cli/kit";
import { SCOPE_FLAGS } from "../client.js";

const enc = encodeURIComponent;
const LIST = { limit: { type: "number", summary: "How many (1-100)", placeholder: "n" }, after: { type: "string", summary: "The cursor from the last page's next_cursor", placeholder: "cursor" } };
const rowsOf = (r) => (Array.isArray(r?.data) ? r.data : Array.isArray(r) ? r : []);
const listView = (cols) => (r, c) => `${table(rowsOf(r), cols)}${r?.has_more ? c.dim(`\nMore: --after ${r.next_cursor}`) : ""}`;

const read = (path, label) => {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    throw new CliError(`Can't read ${label} ${path} (${e.code ?? e.message})`, { code: "usage", exit: EXIT.usage });
  }
};

/** Saves a render's files to --out: a file path, or a folder. */
const saveOutputs = (render, out, fetch) => saveFiles((render?.outputs ?? []).map((o) => ({ url: o.url, page: o.page })), out, { fetch, name: render?.template ?? render?.id });

const T = "Templates";
const templateCommands = [
  {
    name: "templates list",
    group: T,
    summary: "List the editor's templates",
    flags: { search: { type: "string", short: "s", summary: "Search names", placeholder: "text" }, tag: { type: "string", summary: "Only this tag", placeholder: "tag" }, user: { type: "string", summary: "An end user's designs instead (your user id)", placeholder: "id" }, ...LIST, ...SCOPE_FLAGS },
    examples: ["templates list", "templates list --search banner --json"],
    run: async ({ flags, out, mz }) => {
      const query = { q: flags.search, tag: flags.tag, user: flags.user, limit: flags.limit, after: flags.after };
      out.result(await mz.op({ v1: { method: "GET", path: "/templates", query }, tool: { name: "list_templates", args: query } }), listView(["id", "key", "name", "tags", "updated_at"]));
    },
  },
  {
    name: "templates get",
    group: T,
    summary: "Show one template",
    args: [{ name: "template", summary: "tpl_… id or your key", required: true }],
    flags: SCOPE_FLAGS,
    run: async ({ args, out, mz }) => out.result(await mz.op({ v1: { method: "GET", path: `/templates/${enc(args.template)}` }, tool: { name: "get_template", args: { template: args.template } } })),
  },
  {
    name: "templates params",
    group: T,
    summary: "The values a render can change (the keys for -m key=value)",
    args: [{ name: "template", summary: "tpl_… id or your key", required: true }],
    flags: SCOPE_FLAGS,
    examples: ["templates params product-card"],
    run: async ({ args, out, mz }) => out.result(await mz.op({ v1: { method: "GET", path: `/templates/${enc(args.template)}/parameters` }, tool: { name: "get_template_parameters", args: { template: args.template } } }), listView(["key", "type", "page", "default"])),
  },
  {
    name: "templates create",
    group: T,
    summary: "Create a template (blank, or from a document file)",
    flags: {
      name: { type: "string", summary: "Its name", placeholder: "name" },
      key: { type: "string", summary: "Your own key for it (to render by key)", placeholder: "key" },
      tag: { type: "string", multiple: true, summary: "A tag (repeatable)", placeholder: "tag" },
      file: { type: "string", summary: "A document JSON file (from templates pull)", placeholder: "path" },
      ...SCOPE_FLAGS,
    },
    examples: ["templates create --name 'Product card' --key product-card"],
    run: async ({ flags, out, mz }) => {
      if (!flags.name) throw new CliError("--name is required", { code: "usage", exit: EXIT.usage });
      let document;
      if (flags.file) {
        const parsed = parseJson(read(flags.file, "the file"), flags.file);
        document = parsed.document ?? parsed;
      }
      const body = { name: flags.name, ...(flags.key ? { external_id: flags.key } : {}), ...(flags.tag ? { tags: flags.tag } : {}), ...(document ? { document } : {}) };
      out.result(await mz.op({ v1: { method: "POST", path: "/templates", body }, tool: { name: "create_template", args: { name: flags.name, key: flags.key, tags: flags.tag, document } } }));
    },
  },
  {
    name: "templates duplicate",
    group: T,
    summary: "Copy a template",
    args: [{ name: "template", summary: "tpl_… id or your key", required: true }],
    flags: { name: { type: "string", summary: "The copy's name", placeholder: "name" }, key: { type: "string", summary: "The copy's key", placeholder: "key" }, ...SCOPE_FLAGS },
    run: async ({ args, flags, out, mz }) =>
      out.result(
        await mz.op({
          v1: { method: "POST", path: `/templates/${enc(args.template)}/duplicate`, body: { name: flags.name, external_id: flags.key } },
          tool: { name: "duplicate_template", args: { template: args.template, name: flags.name, key: flags.key } },
        }),
      ),
  },
  {
    name: "templates pull",
    group: T,
    summary: "Save a template's design document to a file (edit it, then push)",
    args: [{ name: "template", summary: "tpl_… id or your key", required: true }],
    flags: { out: { type: "string", summary: "The file (default <template>.json)", placeholder: "path" }, ...SCOPE_FLAGS },
    examples: ["templates pull product-card", "templates pull tpl_123 --out card.json"],
    run: async ({ args, flags, out, mz }) => {
      const r = await mz.op({ v1: { method: "GET", path: `/templates/${enc(args.template)}/document` }, tool: { name: "get_template_document", args: { template: args.template } } });
      const file = flags.out ?? `${args.template.replace(/[^A-Za-z0-9_-]/g, "_")}.json`;
      writeFileSync(file, `${JSON.stringify({ template: args.template, revision: r.revision, document: r.document }, null, 2)}\n`);
      out.result({ file, template: args.template, revision: r.revision }, (x) => `Saved ${x.file} (revision ${x.revision}). Edit it, then: muzekit templates push ${x.template} --file ${x.file}`);
    },
  },
  {
    name: "templates push",
    group: T,
    summary: "Save a design document file as the template's new version",
    description: "Sends the document in --file back to the template. The file's revision must still be the latest; when someone saved in between you get revision_conflict: pull again, reapply your change, push again.",
    args: [{ name: "template", summary: "tpl_… id or your key", required: true }],
    flags: { file: { type: "string", summary: "The file from templates pull", placeholder: "path" }, ...SCOPE_FLAGS },
    examples: ["templates push product-card --file product-card.json"],
    run: async ({ args, flags, out, mz }) => {
      const file = flags.file ?? `${args.template.replace(/[^A-Za-z0-9_-]/g, "_")}.json`;
      const saved = parseJson(read(file, "the file"), file);
      if (!saved.document || saved.revision == null) throw new CliError(`${file} needs { revision, document } (from templates pull)`, { code: "usage", exit: EXIT.usage });
      const r = await mz.op({
        v1: { method: "PUT", path: `/templates/${enc(args.template)}/document`, body: { revision: saved.revision, document: saved.document } },
        tool: { name: "update_template_document", args: { template: args.template, revision: saved.revision, document: saved.document } },
      });
      if (r?.revision != null) writeFileSync(file, `${JSON.stringify({ ...saved, revision: r.revision }, null, 2)}\n`);
      out.result(r ?? { saved: true }, () => `Saved ${args.template}${r?.revision != null ? ` (revision ${r.revision})` : ""}.`);
    },
  },
  {
    name: "templates delete",
    group: T,
    summary: "Delete a template",
    args: [{ name: "template", summary: "tpl_… id or your key", required: true }],
    flags: SCOPE_FLAGS,
    run: async ({ args, flags, out, mz }) => {
      if (!flags.yes) throw new CliError(`Deleting ${args.template} can't be undone from the CLI`, { code: "confirmation_required", exit: EXIT.usage, next: "Add --yes to delete it." });
      out.result(await mz.op({ v1: { method: "DELETE", path: `/templates/${enc(args.template)}` }, tool: { name: "delete_template", args: { template: args.template } }, write: true }));
    },
  },
];

const R = "Render";
const renderFlags = {
  modify: { type: "string", short: "m", multiple: true, summary: "A value to change: key=value (repeatable; page2@key for page 2; @file reads a file)", placeholder: "key=value" },
  format: { type: "string", summary: "png, jpg, webp, pdf, mp4, webm, gif...", placeholder: "format" },
  size: { type: "string", summary: "Another size, e.g. 1080x1920", placeholder: "WxH" },
  pages: { type: "string", summary: "Pages to render, e.g. 1,3", placeholder: "list" },
  scale: { type: "number", summary: "Scale, e.g. 2 for retina", placeholder: "n" },
  quality: { type: "number", summary: "Quality 1-100 (jpg, webp)", placeholder: "n" },
  out: { type: "string", short: "o", summary: "Save the file to this path or folder (waits for it)", placeholder: "path" },
  wait: { type: "number", summary: "Seconds to wait for the render (0 answers at once with the queued render)", default: 60, placeholder: "s" },
};

const renderCommands = [
  {
    name: "render",
    group: R,
    summary: "Render a template to an image, PDF or video",
    description: "Renders a template with your values. Find the keys with `muzekit templates params <template>`. Waits up to --wait seconds and prints the render (url, status); --out saves the file. Test renders are free and watermarked.",
    args: [{ name: "template", summary: "tpl_… id or your key", required: true }],
    flags: { ...renderFlags, ...SCOPE_FLAGS },
    examples: ["render product-card -m title='Summer sale' -m price=29 --format png --out card.png", "render tpl_123 --format mp4 --wait 300 --json"],
    run: async ({ args, flags, out, mz, fetch, readFile }) => {
      const modifications = keyValues(flags.modify, readFile);
      const pages = flags.pages ? flags.pages.split(",").map((p) => Number(p.trim())) : undefined;
      const body = { template: args.template, modifications, format: flags.format, size: flags.size, pages, scale: flags.scale, quality: flags.quality };
      for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
      const wait = Math.max(0, Math.min(300, flags.wait ?? 60));
      let r = await mz.op({ v1: { method: "POST", path: "/renders", body, prefer: wait ? `wait=${Math.min(wait, 60)}` : undefined }, tool: { name: "render", args: body }, write: true });
      const started = Date.now();
      while (r && r.status && !["succeeded", "failed", "canceled"].includes(r.status) && (Date.now() - started) / 1000 < wait) {
        await new Promise((res) => setTimeout(res, 2000));
        r = await mz.op({ v1: { method: "GET", path: `/renders/${enc(r.id)}` }, tool: { name: "get_render", args: { render: r.id } } });
      }
      if (r?.status === "failed") throw new CliError(r.error?.message ?? "The render failed", { code: r.error?.code ?? "render_failed", details: r });
      const urls = (r?.outputs ?? []).map((o) => o.url);
      if (flags.out) {
        if (!urls.length) throw new CliError(`The render isn't done yet (${r?.status ?? "queued"})`, { code: "render_pending", next: `Check later: muzekit renders get ${r?.id} --out ${flags.out}` });
        const saved = await saveOutputs(r, flags.out, fetch);
        return out.result({ ...r, saved }, (x, c) => x.saved.map((f) => `${c.green("✓")} Saved ${f.file} (${Math.round(f.bytes / 1024)} KB)`).join("\n"));
      }
      out.result(r, (x) => `${x.status}${urls.length ? `: ${urls.join("\n")}` : ` (render ${x.id})`}`);
    },
  },
  {
    name: "renders list",
    group: R,
    summary: "List recent renders",
    flags: { template: { type: "string", summary: "Only this template", placeholder: "template" }, batch: { type: "string", summary: "Only this batch", placeholder: "bat_…" }, ...LIST, ...SCOPE_FLAGS },
    run: async ({ flags, out, mz }) => {
      const query = { template: flags.template, batch: flags.batch, limit: flags.limit, after: flags.after };
      out.result(await mz.op({ v1: { method: "GET", path: "/renders", query }, tool: { name: "list_renders", args: query } }), listView(["id", "status", "format", "template", "created_at"]));
    },
  },
  {
    name: "renders get",
    group: R,
    summary: "Show one render (and save its file with --out)",
    args: [{ name: "render", summary: "The render's id", required: true }],
    flags: { out: { type: "string", short: "o", summary: "Save the file to this path or folder", placeholder: "path" }, ...SCOPE_FLAGS },
    run: async ({ args, flags, out, mz, fetch }) => {
      const r = await mz.op({ v1: { method: "GET", path: `/renders/${enc(args.render)}` }, tool: { name: "get_render", args: { render: args.render } } });
      if (flags.out && r?.outputs?.length) return out.result({ ...r, saved: await saveOutputs(r, flags.out, fetch) }, (x) => x.saved.map((f) => `Saved ${f.file}`).join("\n"));
      out.result(r);
    },
  },
  {
    name: "batch",
    group: R,
    summary: "Render many at once from a JSON file (up to 100 items)",
    description: 'The file holds { "items": [ { "template": "...", "modifications": { ... } }, ... ] } or just the array. Answers the batch; follow it with `muzekit renders list --batch <id>`.',
    args: [{ name: "file", summary: "The JSON file", required: true }],
    flags: SCOPE_FLAGS,
    run: async ({ args, out, mz }) => {
      const parsed = parseJson(read(args.file, "the file"), args.file);
      const items = Array.isArray(parsed) ? parsed : parsed.items;
      if (!Array.isArray(items) || !items.length) throw new CliError("The file has no items", { code: "usage", exit: EXIT.usage });
      out.result(await mz.op({ v1: { method: "POST", path: "/renders/batch", body: { items } }, tool: { name: "render_batch", args: { items } }, write: true }));
    },
  },
];

const U = "Users and sessions";
const userCommands = [
  {
    name: "users list",
    group: U,
    summary: "List your app's users who used the editor",
    flags: { search: { type: "string", short: "s", summary: "Search id, name or email", placeholder: "text" }, ...LIST, ...SCOPE_FLAGS },
    run: async ({ flags, out, mz }) => {
      const query = { q: flags.search, limit: flags.limit, after: flags.after };
      out.result(await mz.op({ v1: { method: "GET", path: "/users", query }, tool: { name: "list_users", args: query } }), listView(["id", "external_id", "name", "email", "last_active_at"]));
    },
  },
  {
    name: "users get",
    group: U,
    summary: "Show one user (by usr_… id or your own id)",
    args: [{ name: "user", summary: "usr_… or your id for them", required: true }],
    flags: SCOPE_FLAGS,
    run: async ({ args, out, mz }) => out.result(await mz.op({ v1: { method: "GET", path: `/users/${enc(args.user)}` }, tool: { name: "get_user", args: { user: args.user } } })),
  },
  {
    name: "users usage",
    group: U,
    summary: "What one user did: sessions, saves, downloads",
    args: [{ name: "user", summary: "usr_… or your id for them", required: true }],
    flags: SCOPE_FLAGS,
    run: async ({ args, out, mz }) => out.result(await mz.op({ v1: { method: "GET", path: `/users/${enc(args.user)}/usage` }, tool: { name: "get_user_usage", args: { user: args.user } } })),
  },
  {
    name: "sessions create",
    group: U,
    summary: "Open an editor session for a user, as your server does (checks your key and template)",
    description:
      "Opens an editor session for one of your users with the call your server makes (POST /v1/sessions) and prints the session. The client_secret is left out: your server hands it to your page, which mounts the editor with Muzekit.mount. With an API key any mode works; signed in with `muzekit login`, sessions are view-only and need --template.",
    flags: {
      user: { type: "string", summary: "Your id for the user", placeholder: "id" },
      name: { type: "string", summary: "Their name", placeholder: "name" },
      email: { type: "string", summary: "Their email", placeholder: "email" },
      template: { type: "string", summary: "Open this template", placeholder: "template" },
      mode: { type: "string", choices: ["design", "fill", "view"], summary: "design, fill or view (API key only)", placeholder: "mode" },
      ...SCOPE_FLAGS,
    },
    examples: ["sessions create --user test-user-1 --name 'Test user'", "sessions create --user test-user-1 --template tpl_123 --mode fill"],
    run: async ({ flags, out, mz }) => {
      if (mz.auth().type === "oauth" && !flags.template) {
        throw new CliError("Signed in with `muzekit login`, a session is view-only and needs a template", { code: "usage", exit: EXIT.usage, next: "Add --template <tpl_…>, or set MUZEKIT_API_KEY to a Test key to open design or fill sessions." });
      }
      const user = { id: flags.user ?? "muzekit-cli-test", ...(flags.name ? { name: flags.name } : {}), ...(flags.email ? { email: flags.email } : {}) };
      const body = { user, ...(flags.template ? { template: flags.template } : {}), ...(flags.mode ? { mode: flags.mode } : {}) };
      const r = await mz.op({ v1: { method: "POST", path: "/sessions", body }, tool: { name: "open_review_session", args: { user, ...(flags.template ? { template: flags.template } : {}) } }, write: true });
      const { client_secret: _secret, ...shown } = r ?? {};
      out.result(shown, (x) => `Session ${x.id} for ${user.id} (${x.mode ?? "design"})${x.expires_at ? `, expires ${x.expires_at}` : ""}.\nThe client_secret is left out: your server passes it to your page, which mounts the editor with Muzekit.mount.`);
    },
  },
];

const A = "Account";
const accountData = [
  {
    name: "usage",
    group: A,
    summary: "Sessions, saves and downloads per day",
    flags: { days: { type: "number", summary: "How many days (1-90)", default: 30, placeholder: "n" }, ...SCOPE_FLAGS },
    run: async ({ flags, out, mz }) => out.result(await mz.op({ v1: { method: "GET", path: "/usage", query: { days: flags.days } }, tool: { name: "get_usage", args: { days: flags.days } } }), (r) => `${JSON.stringify(r.total ?? r, null, 2)}`),
  },
  {
    name: "brand",
    group: A,
    summary: "The editor's brand kit: colors, fonts, images",
    flags: SCOPE_FLAGS,
    run: async ({ out, mz }) => out.result(await mz.op({ v1: { method: "GET", path: "/brand" }, tool: { name: "get_brand", args: {} } })),
  },
  {
    name: "webhooks list",
    group: A,
    summary: "List webhook endpoints (browser sign-in)",
    flags: SCOPE_FLAGS,
    run: async ({ out, mz }) => out.result(await mz.op({ tool: { name: "list_webhooks", args: {} } })),
  },
  {
    name: "webhooks create",
    group: A,
    summary: "Add a webhook endpoint (browser sign-in; the signing secret shows in the dashboard)",
    flags: { url: { type: "string", summary: "Your endpoint's https URL", placeholder: "url" }, event: { type: "string", multiple: true, summary: "An event to send (repeatable; default all)", placeholder: "event" }, ...SCOPE_FLAGS },
    run: async ({ flags, out, mz }) => {
      if (!flags.url) throw new CliError("--url is required", { code: "usage", exit: EXIT.usage });
      out.result(await mz.op({ tool: { name: "create_webhook", args: { url: flags.url, ...(flags.event ? { events: flags.event } : {}) } }, write: true }));
    },
  },
  {
    name: "webhooks test",
    group: A,
    summary: "Send a test event to a webhook endpoint",
    args: [{ name: "webhook", summary: "The endpoint's id", required: true }],
    flags: SCOPE_FLAGS,
    run: async ({ args, out, mz }) => out.result(await mz.op({ tool: { name: "send_test_webhook", args: { webhook: args.webhook } }, write: true })),
  },
  {
    name: "team list",
    group: A,
    summary: "List the editor's team and invites (browser sign-in)",
    run: async ({ out, mz }) => out.result(await mz.op({ tool: { name: "list_team", args: {}, environmentless: true } })),
  },
  {
    name: "copy-to-live",
    group: A,
    summary: "Copy Test's templates and settings to Live (shows the plan first)",
    description: "Without --yes, prints what would be copied. With --yes, copies it. Browser sign-in, with Live changes allowed.",
    run: async ({ flags, out, mz }) => {
      const plan = await mz.op({ tool: { name: "copy_to_live_plan", args: {}, environmentless: true }, write: false });
      if (!flags.yes) return out.result({ plan, next: "Run again with --yes to copy." }, (r) => `${JSON.stringify(r.plan, null, 2)}\n\n${r.next}`);
      out.result(await mz.op({ tool: { name: "copy_to_live", args: {}, environmentless: true }, write: true }));
    },
  },
];

export const resourceCommands = [...templateCommands, ...renderCommands, ...userCommands, ...accountData];
