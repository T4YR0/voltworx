import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Script, runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("G3 hardware PRE_COMM probe uses the Gen3 Ninebot Custom BLE transport", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /6e400002-0000-0000-006e-696e65626f74/);
  assert.match(bridge, /6e400004-0000-0000-006e-696e65626f74/);
  assert.match(bridge, /api\.buildPreComm\(gen3Serial,board\)/);
  assert.match(bridge, /for\(const board of \[0x04,0x21\]\)/);
  assert.match(bridge, /consumeNotify\('RX 0006'/);
  assert.match(bridge, /G3 GEN3 PRE_COMM prüfen · Nur lesen/);
  assert.match(bridge, /__VW_CONNECT_BRIDGE_BUILD='20261229-g3-precomm-only01'/);
  assert.match(bridge, /liveAuthInput\.hidden=true;liveAuthPanel\.append\(liveAuthButton,liveAuthResult\)/);
});

test("G3 hardware probe stops after PRE_COMM and sends no AUTH or pairing command", async () => {
  const bridge = await read("connect.js");
  const start = bridge.indexOf("liveAuthButton.addEventListener('click'");
  const end = bridge.indexOf("          transport.stage='ABBRUCH:", start);
  const flow = bridge.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(flow, /api\.buildPreComm/);
  assert.match(flow, /GEN3 PRE_COMM: ERFOLGREICH/);
  assert.match(flow, /Kein AUTH, SET_PWD, PAIR, Registerabruf/);
  assert.doesNotMatch(flow, /ReadOnlySession|session\.prepare|verifyAuthResponse|buildRead|exchange\(authTx/);
  assert.doesNotMatch(flow, /CMD_SET_PWD|CMD_PAIR|buildSetPassword|sendPair|writeRegister/);
});

test("G3 Encryption2 module retains local PRE_COMM crypto checks and read-only guards", async () => {
  const crypto = await read("g3-encryption2.js");
  assert.match(crypto, /SYNC2_GEN2=0xA5/);
  assert.match(crypto, /SYNC2_GEN3=0xB5/);
  assert.match(crypto, /READ_ONLY_REGISTERS=new Map/);
  assert.match(crypto, /readOnlyRegisterGuard:'OK'/);
  assert.match(crypto, /gen3PreCommAlternateBoard:'OK'/);
  const probe = await read("g3-probe.js");
  assert.match(probe, /Ninebot-Custom-Dienst TX 0002 \/ RX 0004 mit 5A B5/);
  assert.doesNotMatch(probe, /0x45 \(Akkuspannung\)/);
});

test("G3 v73 preview loads the read-only PRE_COMM bridge", async () => {
  const html = await read("app-v73-preview.html");
  assert.match(html, /VOLT WORX v73/);
  assert.match(html, /g3-encryption2\.js\?v=20261229-g3-encryption2-core12/);
  assert.match(html, /connect\.js\?v=20261229-g3-precomm-only01/);
});

test("G3 browser bridge, crypto core and workflow scripts parse as valid JavaScript", async () => {
  const [bridge, crypto, probe] = await Promise.all([
    read("connect.js"),
    read("g3-encryption2.js"),
    read("g3-probe.js")
  ]);
  assert.doesNotThrow(() => new Script(bridge, { filename: "connect.js" }));
  assert.doesNotThrow(() => new Script(crypto, { filename: "g3-encryption2.js" }));
  assert.doesNotThrow(() => new Script(probe, { filename: "g3-probe.js" }));
});

test("G3 Encryption2 parser decodes a simulated Gen3 PRE_COMM response", async () => {
  const source = await read("g3-encryption2.js");
  const sandbox = { module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox, { filename: "g3-encryption2.js" });
  const api = sandbox.module.exports;
  const reply = Uint8Array.of(0x5A,0xB5,30,0x04,0x3E,0x5B,1,...new Uint8Array(30));
  const frame = api.parseFrame(reply);
  assert.equal(frame.board, 0x04);
  assert.equal(frame.destination, 0x3E);
  assert.equal(frame.command, 0x5B);
  assert.equal(frame.index, 1);
  assert.equal(frame.payload.length, 30);
  const result = await api.selfTest();
  assert.equal(result.gen3PreCommMultiBlockDecode, "OK");
  assert.equal(result.gen3ResponseAddressing, "OK");
});
