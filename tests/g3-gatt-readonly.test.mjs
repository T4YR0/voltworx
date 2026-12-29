import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("G3 standard GATT resolution retries canonical UUIDs after Bluetooth aliases", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /generic_access/);
  assert.match(bridge, /00001800-0000-1000-8000-00805f9b34fb/);
  assert.match(bridge, /device_information/);
  assert.match(bridge, /0000180a-0000-1000-8000-00805f9b34fb/);
  assert.match(bridge, /battery_service/);
  assert.match(bridge, /0000180f-0000-1000-8000-00805f9b34fb/);
  assert.match(bridge, /Alias und UUID geprüft/);
});

test("G3 GATT reader only calls readValue for explicitly readable standard characteristics", async () => {
  const bridge = await read("connect.js");
  const start = bridge.indexOf("const runG30SafeGattAnalysis=");
  const end = bridge.indexOf("const render=list=>", start);
  const reader = bridge.slice(start, end);
  assert.match(reader, /allowed\.has\(id\)&&item\.properties\?\.read/);
  assert.match(reader, /const readable=!!characteristic\.properties\?\.read/);
  assert.match(reader, /es wird kein readValue\(\)-Aufruf erzwungen/);
  assert.match(reader, /if\(readable\)/);
  assert.match(reader, /item\.characteristic\.readValue\(\)/);
});

test("G3 v70 preview loads the matching bridge and passive analyzer cache key", async () => {
  const html = await read("app-v70-preview.html");
  assert.match(html, /20261229-g3-gatt-readonly02/);
  assert.match(html, /VOLT WORX v70/);
});


test("G3 passive UART capture observes the three known RX channels without BLE writes or payload export", async () => {
  const probe = await read("g3-probe.js");
  assert.match(probe, /vwG3PassiveUartCapture/);
  assert.match(probe, /6e400003-b5a3-f393-e0a9-e50e24dcca9e/);
  assert.match(probe, /6e400004-0000-0000-006e-696e65626f74/);
  assert.match(probe, /6e400006-0000-0000-006e-696e65626f74/);
  assert.match(probe, /25 SEKUNDEN PASSIV/i);
  assert.match(probe, /addEventListener\('characteristicvaluechanged'/);
  assert.doesNotMatch(probe, /writeValue(?:WithoutResponse|WithResponse)?\(/);
  assert.doesNotMatch(probe, /startNotifications\(/);
  assert.match(probe, /Nutzdatenexport: 0/);
});
