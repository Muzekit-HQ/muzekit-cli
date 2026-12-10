// One file for npm: the CLI and the shared kit bundled together, no
// dependencies to install, so `npx muzekit` starts fast.
import { build } from "esbuild";
import { chmodSync, readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const outfile = new URL("../dist/muzekit.js", import.meta.url).pathname;

await build({
  entryPoints: [new URL("../src/main.js", import.meta.url).pathname],
  outfile,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  minify: false,
  legalComments: "none",
  define: { "process.env.MUZEKIT_CLI_VERSION": JSON.stringify(pkg.version) },
});
chmodSync(outfile, 0o755);
console.log(`built ${outfile}`);
