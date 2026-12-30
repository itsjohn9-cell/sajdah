import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile, access } from "node:fs/promises";

test("web/index.html registers offline service worker and pubspec bundles offline assets", async () => {
  const indexHtml = await readFile(new URL("../web/index.html", import.meta.url), "utf8");
  assert.match(indexHtml, /navigator\.serviceWorker\.register\(['"]offline_sw\.js['"]\)/);
  assert.doesNotMatch(indexHtml, /<script\b[^>]*\bsrc=["']https?:\/\//i);

  const pubspec = await readFile(new URL("../pubspec.yaml", import.meta.url), "utf8");
  for (const asset of [
    "assets/audio/beep.wav",
    "web/version.json",
    "web/rakat/",
    "web/vendor/mediapipe/",
    "web/vendor/mediapipe/wasm/",
  ]) {
    assert.ok(pubspec.includes(asset), `Missing bundled offline asset in pubspec.yaml: ${asset}`);
  }

  for (const rel of [
    "../web/rakat/index.html",
    "../web/rakat/camera.mjs",
    "../web/rakat/counter.mjs",
    "../web/rakat/lighting.mjs",
    "../web/rakat/sensors.mjs",
    "../web/vendor/mediapipe/vision_bundle.mjs",
    "../web/vendor/mediapipe/wasm/vision_wasm_internal.wasm",
    "../web/vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm",
  ]) {
    await access(new URL(rel, import.meta.url));
  }
});

test("offline_sw.js precaches local app assets and serves cached responses when offline", async () => {
  const swSource = await readFile(new URL("../web/offline_sw.js", import.meta.url), "utf8");
  const cacheStore = new Map();
  const listeners = new Map();
  let offline = false;

  const cache = {
    async put(req, res) {
      const key = typeof req === "string" ? req : req.url;
      cacheStore.set(key, res);
    },
    async match(req) {
      const key = typeof req === "string" ? req : req.url;
      return cacheStore.get(key);
    },
  };

  const context = vm.createContext({
    URL,
    Response: class {
      constructor(body, init = {}) {
        this.body = body;
        this.status = init.status ?? 200;
        this.ok = this.status >= 200 && this.status < 300;
        this.type = "basic";
      }
      clone() { return this; }
    },
    caches: {
      async open() { return cache; },
      async keys() { return ["sajdah-offline-v1", "sajdah-offline-v2"]; },
      async delete() { return true; },
    },
    async fetch(req) {
      if (offline) throw new TypeError("Failed to fetch");
      const key = typeof req === "string" ? req : req.url;
      const body = `cached:${key}`;
      return new context.Response(body, { status: 200 });
    },
    self: null,
  });
  context.self = {
    location: { origin: "https://itsjohn9-cell.github.io", href: "https://itsjohn9-cell.github.io/sajdah/offline_sw.js" },
    registration: { scope: "https://itsjohn9-cell.github.io/sajdah/" },
    addEventListener(type, fn) { listeners.set(type, fn); },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };

  vm.runInContext(swSource, context);

  // Run install precache
  const waits = [];
  listeners.get("install")({ waitUntil(p) { waits.push(p); } });
  await Promise.all(waits);
  assert.ok(cacheStore.has("https://itsjohn9-cell.github.io/sajdah/rakat/index.html"));
  assert.ok(cacheStore.has("https://itsjohn9-cell.github.io/sajdah/main.dart.js"));
  assert.ok(cacheStore.has("https://itsjohn9-cell.github.io/sajdah/vendor/mediapipe/pose_landmarker_lite.task"));

  // Switch network offline and verify cached GET serves offline cleanly
  offline = true;
  let responded = null;
  listeners.get("fetch")({
    request: { method: "GET", url: "https://itsjohn9-cell.github.io/sajdah/rakat/index.html", mode: "navigate" },
    respondWith(p) { responded = p; },
    waitUntil() {},
  });
  const res = await responded;
  assert.equal(res.status, 200);
  assert.match(res.body, /rakat\/index\.html/);

  // Cross-origin & POST requests (e.g., opt-in Firebase) are never intercepted
  let crossResponded = false;
  listeners.get("fetch")({
    request: { method: "POST", url: "https://firestore.googleapis.com/v1/test" },
    respondWith() { crossResponded = true; },
  });
  assert.equal(crossResponded, false);
});
