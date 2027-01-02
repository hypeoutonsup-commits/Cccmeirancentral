import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Window } from "happy-dom";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "parish-sheet-")), "sheet.mjs");

const window = new Window({ url: "http://localhost/" });
for (const key of ["window", "document", "HTMLElement", "Node", "MutationObserver", "getComputedStyle", "history"]) {
  globalThis[key] = window[key];
}
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);

const replies = {
  "/api/bible/passage?book=John&chapter=3&verse=16": {
    found: true,
    single: true,
    verses: [{ book: "John", chapter: 3, verse: 16, reference: "John 3:16", text: "For God so loved the world.", preview: "For God so loved the world." }],
  },
  "/api/bible/passage?book=John&chapter=3&verse=16&end=18": {
    found: true,
    single: false,
    verses: [
      { book: "John", chapter: 3, verse: 16, reference: "John 3:16", text: "For God so loved the world, that he gave his only begotten Son.", preview: "For God so loved the world, that he" },
      { book: "John", chapter: 3, verse: 17, reference: "John 3:17", text: "For God sent not his Son into the world to condemn the world.", preview: "For God sent not his Son into" },
      { book: "John", chapter: 3, verse: 18, reference: "John 3:18", text: "He that believeth on him is not condemned.", preview: "He that believeth on him is not" },
    ],
  },
  "/api/bible/passage?book=John&chapter=3&verse=99": { found: false, verses: [] },
  "/api/bible/related?book=John&chapter=3&verse=16": {
    items: [{ reference: "Romans 5:8", text: "But God commendeth his love toward us.", preview: "But God commendeth his love toward us." }],
  },
};

await build({
  stdin: {
    contents: `
      export { createElement } from "react";
      export { createRoot } from "react-dom/client";
      export { MemoryRouter } from "react-router-dom";
      export { LinkedText, VerseSheetProvider } from "./src/components/VerseSheet.jsx";
    `,
    resolveDir: root,
    loader: "jsx",
  },
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  logLevel: "silent",
  plugins: [{
    name: "api-mock",
    setup(buildApi) {
      buildApi.onResolve({ filter: /apiClient/ }, () => ({ path: "api-mock", namespace: "mock" }));
      buildApi.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
        contents: `
          export async function api(path) {
            const replies = globalThis.__sheetReplies;
            return replies[path] || { found: false, verses: [], items: [] };
          }
        `,
        loader: "js",
      }));
    },
  }],
});

globalThis.__sheetReplies = replies;
const ui = await import(pathToFileURL(outfile).href);

async function mount(text) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const rootNode = ui.createRoot(host);
  rootNode.render(ui.createElement(ui.MemoryRouter, null, ui.createElement(ui.VerseSheetProvider, null, ui.createElement(ui.LinkedText, { text }))));
  await new Promise((resolve) => setTimeout(resolve, 40));
  return host;
}

async function waitFor(check) {
  for (let i = 0; i < 25; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("The sheet did not update");
}

test("a single reference opens the verse, shows related verses, and a missing verse stays in the sheet", async () => {
  const host = await mount("Read John 3:16 today");
  const button = [...host.querySelectorAll("button")].find((node) => node.textContent === "John 3:16");
  assert.ok(button);
  button.click();
  await waitFor(() => host.textContent.includes("For God so loved the world."));
  assert.match(host.textContent, /Related verses/);
  assert.match(host.textContent, /OpenBible.info/);
  const related = [...host.querySelectorAll("button")].find((node) => node.textContent.includes("Romans 5:8"));
  related.click();
  await waitFor(() => host.textContent.includes("But God commendeth his love toward us."));
  assert.equal(host.querySelector("[role=dialog]") != null, true);

  const missing = await mount("John 3:99");
  [...missing.querySelectorAll("button")].find((node) => node.textContent === "John 3:99").click();
  await waitFor(() => missing.textContent.includes("That verse was not found"));
});

test("a range lists verses and Expand all opens them", async () => {
  const host = await mount("John 3:16-18");
  [...host.querySelectorAll("button")].find((node) => node.textContent === "John 3:16-18").click();
  await waitFor(() => host.textContent.includes("Expand all"));
  assert.equal(host.textContent.includes("only begotten Son"), false);
  [...host.querySelectorAll("button")].find((node) => node.textContent === "Expand all").click();
  await waitFor(() => host.textContent.includes("only begotten Son"));
  const row = [...host.querySelectorAll("button")].find((node) => node.getAttribute("aria-expanded") === "true" && node.textContent.includes("16"));
  assert.ok(row);
});
