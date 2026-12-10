// Putting the editor in the user's own app: `init` writes the files from the
// setup guide (served live by Muzekit, the same guide as the dashboard's
// Embed page and the MCP server's get_setup_guide), `status` confirms the
// editor opened, `context` briefs an agent.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CliError, EXIT, detectStack } from "@cli/kit";
import { SCOPE_FLAGS, VERSION } from "../client.js";

const G = "Integrate";

// detectStack's stacks that Muzekit's guide names differently.
const STACK_OF = { node: "express", ruby: "other", python: "flask" };

/** The guide and status, from /v1/setup or the get_setup_guide tool. */
async function readSetup(mz, { stack, page, mode } = {}) {
  const a = mz.need();
  if (a.type === "key") {
    const r = (await mz.v1("GET", "/setup", { query: { stack, page, mode } })).data;
    return { guide: r.guide, status: r.status, counts: r.counts, stacks: r.stacks, editor: r.editor, next: null };
  }
  if (!stack) {
    const r = await mz.tool("get_setup_status", {}, { environmentless: true });
    return { guide: null, status: r.status, counts: r, next: r.next ?? null };
  }
  const r = await mz.tool("get_setup_guide", { stack, page, mode }, { environmentless: true });
  return { guide: { stack: r.stack, label: r.label, env: r.env, files: r.files, notes: r.notes }, status: r.status, next: r.next ?? null };
}

/** Where a guide file goes in this project, or null when a person must place it. */
export function targetPath(path, project) {
  if (/\s|:|\(|\)|^your|\/your|yourapp/.test(path)) return null;
  if (project.srcDir && /^(app|pages|components)\//.test(path)) return `src/${path}`;
  return path;
}

export const integrateCommands = [
  {
    name: "init",
    group: G,
    summary: "Add the Muzekit editor to the app in this folder (writes the files for its stack)",
    description:
      "Detects the app's stack, fetches Muzekit's setup guide for it (live, for your editor) and writes the new files: a server route that opens an editor session with your secret key, and the page that shows the editor. Existing files are never changed; their code is printed for you (or your agent) to merge. The secret key is never written: put your Test key in the env file named in the output yourself. Then run the app, open the page, and check with `muzekit status`.",
    flags: {
      stack: { type: "string", summary: "The stack, when detection guesses wrong (nextjs-app, react, express, rails, django, ...)", placeholder: "stack" },
      page: { type: "string", summary: "The path of the page that shows the editor", default: "/editor", placeholder: "path" },
      mode: { type: "string", choices: ["design", "fill"], summary: "design: the full editor; fill: a form over a template", default: "design" },
      dir: { type: "string", summary: "The app's folder (default: this folder)", placeholder: "path" },
      "dry-run": { type: "boolean", summary: "Print the files without writing them" },
      force: { type: "boolean", summary: "Overwrite files that exist" },
      ...SCOPE_FLAGS,
    },
    examples: ["init", "init --dry-run --json", "init --stack nextjs-app --page /studio"],
    run: async ({ flags, out, mz }) => {
      const dir = resolve(flags.dir ?? process.cwd());
      const project = detectStack(dir);
      const stack = flags.stack ?? STACK_OF[project.stack] ?? project.stack;
      const setup = await readSetup(mz, { stack, page: flags.page, mode: flags.mode }).catch((e) => {
        if (e.code === "invalid_request" || e.status === 400) throw new CliError(`Muzekit has no guide for "${stack}"`, { code: "unknown_stack", exit: EXIT.usage, next: "Pass --stack with one of: nextjs-app, nextjs-pages, react-router, react, nuxt, vue, sveltekit, angular, astro, express, rails, laravel, php, django, flask, fastapi, go, html, other." });
        throw e;
      });
      const guide = setup.guide;
      const files = guide.files.map((f) => {
        const target = targetPath(f.path, project);
        if (!target) return { path: f.path, purpose: f.purpose, status: "manual", code: f.code };
        const abs = join(dir, target);
        const exists = existsSync(abs);
        if (flags.dryRun) return { path: target, purpose: f.purpose, status: exists && !flags.force ? "exists" : "would_write", code: f.code };
        if (exists && !flags.force) return { path: target, purpose: f.purpose, status: "exists", code: f.code };
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, f.code.endsWith("\n") ? f.code : `${f.code}\n`);
        return { path: target, purpose: f.purpose, status: "written" };
      });
      const keyStep = `Put your Test key in ${guide.env.name} in ${guide.env.file} (server only, never committed). Get one under API keys in the dashboard (Test).`;
      const manual = files.filter((f) => f.status === "manual" || f.status === "exists");
      const next = [
        manual.length ? `Add the code of ${manual.map((f) => f.path).join(", ")} by hand: those files exist or depend on your app (use your own auth for the signed-in user).` : "Swap the placeholder user in the session route for your app's signed-in user.",
        keyStep,
        `Run the app and open ${flags.page}. Test works on localhost and private network addresses, free.`,
        "Then run `muzekit status` to confirm the editor opened.",
      ];
      out.result(
        { stack: guide.stack, label: guide.label, dir, files, env: guide.env, notes: guide.notes, status: setup.status, next },
        (r, c) =>
          [
            `${c.bold(`Muzekit editor for ${r.label}`)} ${c.dim(`(${r.dir})`)}`,
            "",
            ...r.files.map((f) =>
              f.status === "written"
                ? `${c.green("✓ wrote")} ${f.path} ${c.dim(`(${f.purpose})`)}`
                : f.status === "would_write"
                  ? `${c.cyan("+ would write")} ${f.path} ${c.dim(`(${f.purpose})`)}`
                  : `${c.yellow(f.status === "exists" ? "• exists, merge by hand:" : "• add by hand:")} ${f.path} ${c.dim(`(${f.purpose})`)}\n${c.dim(f.code.split("\n").map((l) => `    ${l}`).join("\n"))}`,
            ),
            "",
            c.bold("Next:"),
            ...r.next.map((s, i) => `${i + 1}. ${s}`),
            ...(r.notes?.length ? ["", c.bold("Notes:"), ...r.notes.map((n) => `- ${n}`)] : []),
          ].join("\n"),
      );
    },
  },
  {
    name: "status",
    group: G,
    summary: "Where the editor's setup stands: Test key, first session from your app, templates, Live",
    flags: SCOPE_FLAGS,
    examples: ["status", "status --json"],
    run: async ({ out, mz }) => {
      const s = await readSetup(mz);
      const steps = [
        ["testKey", "A Test key"],
        ["embedded", "The editor opened in your app"],
        ["starterTemplate", "A starter template"],
        ["customized", "Your logo, accent and features"],
        ["copiedToLive", "Copied to Live"],
        ["live", "Live: domain, Live key and first Live session"],
      ].map(([k, label]) => ({ step: k, label, done: Boolean(s.status?.[k]) }));
      const left = steps.find((x) => !x.done);
      const next = s.next ?? (!left ? "Everything is set up, Live included." : left.step === "embedded" ? "No session from your app yet: check MUZEKIT_SECRET_KEY is set on the server (restart it after adding), the page loads the SDK, and the session route answers 200." : `Next: ${left.label.toLowerCase()}.`);
      out.result({ status: s.status, steps, next }, (r, c) => [...r.steps.map((x) => `${x.done ? c.green("✓") : c.dim("○")} ${x.label}`), "", r.next].join("\n"));
    },
  },
  {
    name: "context",
    group: G,
    summary: "A short brief for an AI agent: account, editor, setup and the commands to use",
    description: "Prints what an agent needs before working with Muzekit here: how this CLI is signed in, the editor and environment, where the setup stands, the commands to use and the live docs. Read it first.",
    flags: SCOPE_FLAGS,
    auth: false,
    run: async ({ out, mz, bin }) => {
      let who = null;
      let setup = null;
      let problem = null;
      try {
        const a = mz.need();
        if (a.type === "key") {
          const w = (await mz.v1("GET", "/workspace")).data;
          who = { method: "api_key", editor: w.slug, name: w.name, environment: w.environment };
        } else {
          const ctx = await mz.tool("list_editors", {}, { environmentless: true });
          who = { method: "oauth", member: ctx.member?.email ?? null, editor: mz.config.profile(mz.profileName).editor ?? ctx.editors?.[0]?.slug ?? null, editors: (ctx.editors ?? []).map((e) => e.slug), environment: mz.environment };
        }
        setup = (await readSetup(mz)).status;
      } catch (e) {
        problem = { code: e.code, message: e.message, next: e.next };
      }
      const docs = mz.urls.site;
      const brief = {
        product: "Muzekit: a white-label image and video editor that a SaaS embeds with one server call (POST /v1/sessions), plus an API that renders the same templates.",
        cli: { version: VERSION, signed_in: Boolean(who), ...(who ?? {}), ...(problem ? { problem } : {}) },
        setup,
        commands: {
          integrate: `${bin} init (writes the session route and editor page for this app's stack), then ${bin} status`,
          templates: `${bin} templates list | params <id> | pull <id> | push <id> --file doc.json`,
          render: `${bin} render <template> -m key=value --format png --out out.png`,
          users: `${bin} users list | sessions create --user <id> (prints an editor URL)`,
          anything: `${bin} tools search <words>, then ${bin} tools run <name> --arg value (browser sign-in)`,
          docs: `${bin} docs search <words>, ${bin} docs <path> (live from ${new URL(docs).host})`,
        },
        rules: [
          "Test is the default; use --live only when the user asks for Live, and Live changes need --yes.",
          "Never print, log or commit an API key. The secret key lives in the server env (MUZEKIT_SECRET_KEY), never in browser code.",
          "Exit codes: 0 ok, 2 usage, 3 sign-in, 4 plan or permission, 5 rate limited (wait retry_after), 6 network.",
        ],
        docs: { index: `${docs}/docs.md`, llms: `${docs}/llms.txt`, api: `${docs}/docs/api-reference.md` },
      };
      out.result(brief, (b) =>
        [
          `# Muzekit context`,
          "",
          b.product,
          "",
          `## This machine`,
          b.cli.signed_in ? `Signed in (${b.cli.method}) to editor ${b.cli.editor ?? "(none picked)"}, ${b.cli.environment}.` : `Not signed in: ${b.cli.problem?.next ?? "set MUZEKIT_API_KEY or run muzekit login"}`,
          ...(b.setup ? ["", "## Setup", ...Object.entries(b.setup).map(([k, v]) => `- ${v ? "[x]" : "[ ]"} ${k}`)] : []),
          "",
          "## Commands",
          ...Object.entries(b.commands).map(([k, v]) => `- ${k}: \`${v}\``),
          "",
          "## Rules",
          ...b.rules.map((r) => `- ${r}`),
          "",
          `Docs: ${b.docs.index} · ${b.docs.llms}`,
        ].join("\n"),
      );
    },
  },
];
