import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.cwd();
const read = (file) => readFile(resolve(root, file), "utf8");

test("production entry point still opens the current app shell", async () => {
  const html = await read("index.html");
  assert.match(html, /app-v33\\.html/);
});

test("wrapper chain keeps all referenced app layers available", async () => {
  const expected = [
    ["app-v33.html", "app-v28.html"],
    ["app-v28.html", "app-v18-1.html"],
    ["app-v18-1.html", "app-v17.html"],
    ["app-v17.html", "app-v16.html"],
    ["app-v16.html", "app-v15.html"],
  ];
  for (const [source, target] of expected) {
    const html = await read(source);
    assert.ok(html.includes(target), `${source} must still load ${target}`);
    await access(resolve(root, target));
  }
});

test("Connect page exposes the bridge IDs expected by connect.js", async () => {
  const shell = await read("app-v33.html");
  const bridge = await read("connect.js");
  for (const id of ["vwConnectScan", "vwConnectBack", "vwConnectDeviceInfo"]) {
    assert.ok(shell.includes(id), `app-v33.html is missing #${id}`);
  }
  assert.match(shell, /vwConnectScan\\s*\\(/);
  assert.match(bridge, /getElementById\\(["']vwConnectScan["']\\)/);
  assert.match(bridge, /vwConnectBack/);
});

test("authentication fallback and demo route remain present", async () => {
  const authShell = await read("app-v28.html");
  assert.ok(authShell.includes("app-v31.html"));
  await access(resolve(root, "app-v31.html"));
  assert.match(authShell, /demo/);
});

test("Android build workflow remains separate from web regression workflow", async () => {
  const android = await read(".github/workflows/android-apk-test.yml");
  assert.match(android, /android-apk-test/);
});

test("repair-order status cards stay compact and retain all five status filters", async () => {
  const html = await read("app-v06.html");
  assert.match(html, /class="vwJobStatusCard"/);
  assert.match(html, /#jobCenterSummary,#homeJobSummary\\{display:grid/);
  assert.match(html, /grid-template-columns:repeat\\(5,minmax\\(0,1fr\\)\\)/);
  for (const label of ["OFFEN", "NEU", "IN ARBEIT", "ERSATZTEILE", "ABHOLBEREIT"]) {
    assert.ok(html.includes(`"${label}"`), `Missing repair status: ${label}`);
  }
  assert.match(html, /openJobsByStatus/);
});
