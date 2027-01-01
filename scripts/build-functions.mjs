// Bundles the Edge Functions for Supabase's Deno runtime. Node built-ins (bare or "node:")
// stay external and resolve to Deno's Node compatibility layer; CommonJS deps that call
// require() get a real require via createRequire.
import { build } from "esbuild";

const builtins = /^(node:)?(assert|buffer|child_process|crypto|events|fs|fs\/promises|http|https|module|net|os|path|readline|stream|string_decoder|tls|url|util|zlib)$/;
const nodeBuiltins = {
  name: "node-builtins",
  setup(b) {
    b.onResolve({ filter: builtins }, (args) => ({ path: args.path.startsWith("node:") ? args.path : `node:${args.path}`, external: true }));
  },
};

export const BANNER = [
  'import { createRequire as __cr } from "node:module";',
  'import { Buffer as __Buffer } from "node:buffer";',
  'import __process from "node:process";',
  "const require = __cr(import.meta.url);",
  "globalThis.Buffer ??= __Buffer;",
  "globalThis.process ??= __process;",
].join("\n");

for (const fn of ["job-worker", "coach-chat", "account"]) {
  await build({
    entryPoints: [`server/deploy/${fn}.entry.js`],
    outfile: `supabase/functions/${fn}/index.js`,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    mainFields: ["browser", "module", "main"],
    conditions: ["deno", "worker", "browser"],
    plugins: [nodeBuiltins],
    banner: { js: BANNER },
    logLevel: "warning",
  });
  console.log(`built ${fn}`);
}
