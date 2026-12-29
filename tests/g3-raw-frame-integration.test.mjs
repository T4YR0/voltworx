import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("G3 raw parser is loaded before the G3 workflow in both app iframe paths", async () => {
  const html = await read("app-v57-preview.html");
  assert.equal((html.match(/g3-raw-frame-parser\.js\?v=20261229-g3-observed-precomm03/g) || []).length, 2);
  assert.match(html, /rawParser\.onload=loadAckDecoder/);
});

test("G3 passive RX analysis uses the streaming parser and reports checksum as unverified", async () => {
  const bridge = await read("connect.js");
  const block = bridge.slice(bridge.indexOf("const analyzeG3PassiveEnvelope="), bridge.indexOf("const analyzeG30Packet="));
  assert.match(block, /window\.VWG3RawFrameParser/);
  assert.match(block, /entry\.parser\.push\(incoming\)/);
  assert.match(block, /pendingBytes/);
  assert.match(block, /5A A5 \(Gen2\) und 5A B5 \(Gen3\)/);
  assert.match(block, /Prüfsumme, Entschlüsselung und Authentifizierung sind NICHT bestätigt/);
  assert.doesNotMatch(block, /writeValue|startNotifications|sendCommand/);
});

test("G3 workflow exposes a local-only raw parser test", async () => {
  const probe = await read("g3-probe.js");
  assert.match(probe, /G3-ROHDATENPARSER LOKAL PRÜFEN/);
  assert.match(probe, /Synthetische Hüllenstruktur/);
  assert.match(probe, /5A B5 \(Gen3\)/);
  assert.match(probe, /Keine BLE-Anfrage und kein Schreibzugriff/);
});

test("G3 diagnostic report distinguishes Gen2 and Gen3 frames without stale A5-only wording", async () => {
  const bridge = await read("connect.js");
  const reportStart = bridge.indexOf("const g3PassiveReport=window.VWG3PassiveEnvelope");
  const reportEnd = bridge.indexOf("PRE_COMM-Handshake", reportStart);
  const report = bridge.slice(reportStart, reportEnd);
  assert.match(report, /frameCounts/);
  assert.match(report, /5A A5 \(Gen2\)/);
  assert.match(report, /5A B5 \(Gen3\)/);
  assert.doesNotMatch(report, /5A B5 wird nicht geparst/);
  assert.doesNotMatch(report, /Vollständige passive 5A A5-Rahmen/);
  assert.match(report, /Header allein belegt keine Modellgeneration oder Transportrolle/);
  assert.match(bridge, /Connect-Bridge-Build/);
  assert.match(bridge, /2A00 \/ 2A25 \/ 2A19/);
});
