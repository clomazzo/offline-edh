// Build della PWA in docs/ (pronta per GitHub Pages: branch main, cartella /docs).
// index.html è autosufficiente; sw.js + manifest la rendono installabile e offline.
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

const OUT = "docs";
mkdirSync(OUT, { recursive: true });

const res = await build({
  entryPoints: ["src/test-page/main.ts"],
  bundle: true,
  format: "esm",
  target: "safari16",
  minify: true,
  write: false,
});
const js = res.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const rawHtml = readFileSync("src/test-page/index.html", "utf8").replace("/*BUNDLE*/", () => js);
// Versione mostrata nella pagina: data/ora di build + hash del contenuto
const pad = (n) => String(n).padStart(2, "0");
const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Rome" }));
const stamp = `${pad(now.getDate())}/${pad(now.getMonth() + 1)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
const contentHash = createHash("sha256").update(rawHtml).digest("hex").slice(0, 7);
const BUILD = `v${stamp} · ${contentHash}`;
const html = rawHtml.replace("__BUILD__", BUILD);
writeFileSync(`${OUT}/index.html`, html);

const icons = readdirSync("assets").filter((f) => f.endsWith(".png"));
icons.forEach((f) => copyFileSync(`assets/${f}`, `${OUT}/${f}`));

const manifest = {
  name: "EDH Offline · test connessione",
  short_name: "EDH Offline",
  start_url: "./",
  scope: "./",
  display: "standalone",
  orientation: "any",
  background_color: "#14161a",
  theme_color: "#14161a",
  lang: "it",
  icons: [
    { src: "icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "icon-512.png", sizes: "512x512", type: "image/png" },
    { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};
writeFileSync(`${OUT}/manifest.webmanifest`, JSON.stringify(manifest, null, 2));

const assets = ["./", "./index.html", "./manifest.webmanifest", ...icons.map((f) => "./" + f)];
const version = createHash("sha256").update(html).update(JSON.stringify(manifest)).digest("hex").slice(0, 10);
writeFileSync(
  `${OUT}/sw.js`,
  readFileSync("src/pwa/sw.js", "utf8").replace("__VERSION__", version).replace("__ASSETS__", JSON.stringify(assets))
);
writeFileSync(`${OUT}/.nojekyll`, "");

// copia singola, utile per test locali
mkdirSync("dist", { recursive: true });
writeFileSync("dist/test-connessione-offline.html", html);

console.log(`docs/ pronta · ${BUILD} · sw ${version} · index ${(html.length / 1024).toFixed(1)} KB`);

// ---------- Pagina di test dell'app nativa (Capacitor) -> native-dist/ ----------
{
  const r = await build({
    entryPoints: ["src/native-page/main.ts"],
    bundle: true,
    format: "esm",
    target: "safari16",
    minify: true,
    write: false,
  });
  const njs = r.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const nraw = readFileSync("src/native-page/index.html", "utf8").replace("/*BUNDLE*/", () => njs);
  const nhash = createHash("sha256").update(nraw).digest("hex").slice(0, 7);
  const nhtml = nraw.replace("__BUILD__", `v${stamp} · ${nhash}`);
  mkdirSync("native-dist", { recursive: true });
  writeFileSync("native-dist/index.html", nhtml);
  console.log(`native-dist/ pronta · v${stamp} · ${nhash} · ${(nhtml.length / 1024).toFixed(1)} KB`);
}

