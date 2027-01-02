import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { peekReturnPath, rememberReturnPath, takeReturnPath } from "../src/signInReturn.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const store = new Map();
globalThis.sessionStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
};
globalThis.window = { location: { pathname: "/community", search: "?tab=Hymns" } };

test("gate screens use the shared headline and Continue with Google", () => {
  const gate = read("src/components/LoginGate.jsx");
  assert.match(gate, /Log in or sign up with your Google account to view this page/);
  assert.match(gate, /Continue with Google/);
  assert.doesNotMatch(gate, /Login with Google/);

  const files = [
    "src/pages/LoginPage.jsx",
    "src/components/LoginButton.jsx",
    "src/components/LoginGate.jsx",
    "src/components/GlobalSearch.jsx",
    "src/pages/GamePage.jsx",
    "src/components/BibleGame.jsx",
  ];
  for (const file of files) {
    const text = read(file);
    assert.doesNotMatch(text, /Login with Google|Google Login|Log in with Google|Sign in with Google/, file);
    assert.match(text, /Continue with Google/, file);
  }
});

test("Community, Profile, and other gated pages use the same sign-in gate", () => {
  const app = read("src/App.jsx");
  assert.match(app, /<LoginGate \/>/);
  assert.match(app, /!user && !\["\/login"/);
  for (const file of ["src/pages/TeamsPage.jsx", "src/pages/GameHubPage.jsx", "src/components/BibleGame.jsx", "src/pages/GamePage.jsx"]) {
    assert.match(read(file), /LoginGate/, file);
  }
  assert.match(read("src/pages/ProfilePage.jsx"), /Log in or sign up with your Google account to view this page/);
});

test("sign-in returns the person to the page they wanted", () => {
  store.clear();
  rememberReturnPath("/profile");
  assert.equal(peekReturnPath(), "/profile");
  rememberReturnPath("/login");
  assert.equal(peekReturnPath(), "/profile");
  rememberReturnPath("//evil.example");
  assert.equal(peekReturnPath(), "/profile");
  assert.equal(takeReturnPath(), "/profile");
  assert.equal(peekReturnPath(), "/");

  assert.match(read("src/pages/LoginPage.jsx"), /peekReturnPath/);
  assert.match(read("src/pages/WelcomePage.jsx"), /takeReturnPath/);
  assert.match(read("src/pages/RestorePage.jsx"), /peekReturnPath/);
  assert.match(read("src/App.jsx"), /rememberReturnPath/);
  assert.match(read("src/pages/LoginPage.jsx"), /Continue with Google/);
  assert.match(read("src/pages/RestorePage.jsx"), /Restore your account\?/);
});
