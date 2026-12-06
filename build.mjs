// node build.mjs  → crea la cartella docs/ pronta da pubblicare (GitHub Pages)
import { build } from "esbuild";
import { cpSync, rmSync, readFileSync, writeFileSync } from "node:fs";

const OUT = "docs";
rmSync(OUT, { recursive: true, force: true });
cpSync("public", OUT, { recursive: true });

const { metafile } = await build({
  entryPoints: { app: "src/main.js" },
  bundle: true,
  splitting: true,
  format: "esm",
  minify: true,
  target: ["es2020"],
  outdir: OUT,
  chunkNames: "chunks/[name]-[hash]",
  metafile: true,
  logLevel: "warning",
});

// Quali pezzi di codice servono all'avvio (Firebase) e quale solo agli iPhone (ZXing)
const chunks = Object.entries(metafile.outputs)
  .filter(([f]) => f.startsWith(`${OUT}/chunks/`) && f.endsWith(".js"))
  .map(([f, info]) => ({
    file: f.slice(OUT.length + 1),
    zxing: Object.keys(info.inputs).some((i) => i.includes("@zxing")),
    firebase: Object.keys(info.inputs).some((i) => i.includes("@firebase")),
  }));
const avvio = chunks.filter((c) => !c.zxing).map((c) => c.file);

// Il telefono scarica Firebase insieme ad app.js invece che dopo
const preload = [`<link rel="modulepreload" href="app.js" />`, ...avvio.map((f) => `<link rel="modulepreload" href="${f}" />`)];
const html = readFileSync(`${OUT}/index.html`, "utf8").replace("<!--PRELOAD-->", preload.join("\n  "));
writeFileSync(`${OUT}/index.html`, html);

// Versione nel service worker + precache solo di quello che serve a tutti
// (ZXing, 480 KB, si scarica solo sui telefoni che lo usano)
const sw = readFileSync(`${OUT}/sw.js`, "utf8")
  .replace("__VERSIONE__", Date.now().toString(36))
  .replace('"icons/icon-512.png", "__PRECACHE__"]', '"icons/icon-512.png", ' + avvio.map((f) => `"${f}"`).join(", ") + "]");
writeFileSync(`${OUT}/sw.js`, sw);
writeFileSync(`${OUT}/.nojekyll`, "");
console.log("Build pronta in", OUT, "· all'avvio:", avvio.join(", "));
