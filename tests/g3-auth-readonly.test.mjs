import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Script, runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("G3 PRE_COMM builder uses the documented Gen3 Custom BLE transport", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /api\.buildPreComm\(name,board\)/);
  assert.match(bridge, /api\.decodePreComm\(raw\.slice\(0,total\),name,board\)/);
  assert.match(bridge, /request\[1\]!==0xB5/);
  assert.match(bridge, /Ninebot Custom BLE · TX 0002 \/ RX 0004 · 5A B5/);
  assert.match(bridge, /writeValueWithoutResponse/);
  assert.match(bridge, /writeValueWithResponse/);
  assert.match(bridge, /BLE-Board 0x04/);
  assert.match(bridge, /BLE-Board 0x21/);
  assert.match(bridge, /__VW_CONNECT_BRIDGE_BUILD='20261229-g3-precomm-reference-matrix01'/);
});

test("G3 hardware probe remains PRE_COMM-only", async () => {
  const bridge = await read("connect.js");
  const start = bridge.indexOf("liveAuthButton.addEventListener('click'");
  const end = bridge.indexOf("          transport.stage='ABBRUCH:", start);
  const flow = bridge.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(flow, /buildG3PreComm/);
  assert.match(flow, /GEN3 PRE_COMM: ERFOLGREICH/);
  assert.match(flow, /Kein AUTH, SET_PWD, PAIR, Registerabruf/);
  assert.doesNotMatch(flow, /ReadOnlySession|session\.prepare|verifyAuthResponse|buildRead|exchange\(authTx/);
  assert.doesNotMatch(flow, /CMD_SET_PWD|CMD_PAIR|buildSetPassword|sendPair|writeRegister/);
});

test("Encryption2 module has local crypto checks and read-only guards", async () => {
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

test("v73 preview cache-busts the corrected bridge and loads Encryption2", async () => {
  const html = await read("app-v73-preview.html");
  assert.match(html, /VOLT WORX v73/);
  assert.match(html, /g3-encryption2\.js\?v=20261229-g3-encryption2-core12/);
  assert.match(html, /connect\.js\?v=20261229-g3-precomm-reference-matrix01/);
});

test("bridge, crypto core and probe scripts parse", async () => {
  const [bridge, crypto, probe] = await Promise.all([
    read("connect.js"), read("g3-encryption2.js"), read("g3-probe.js")
  ]);
  assert.doesNotThrow(() => new Script(bridge, { filename: "connect.js" }));
  assert.doesNotThrow(() => new Script(crypto, { filename: "g3-encryption2.js" }));
  assert.doesNotThrow(() => new Script(probe, { filename: "g3-probe.js" }));
});

test("Encryption2 parser validates a simulated Gen3 PRE_COMM response", async () => {
  const source = await read("g3-encryption2.js");
  const sandbox = { module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox, { filename: "g3-encryption2.js" });
  const api = sandbox.module.exports;
  const serial = "1CGBF2524C1093";
  const auth = Uint8Array.from({length:16}, (_,i)=>0x30+i);
  const serialBytes = new TextEncoder().encode(serial);
  const payload = new Uint8Array(30);
  payload.set(auth,0); payload.set(serialBytes,16);
  const txState = new api.CryptoState({sync2:0xB5,gen2:false});
  const rxState = new api.CryptoState({sync2:0xB5,gen2:false});
  await txState.setKey(serialBytes,null); await rxState.setKey(serialBytes,null);
  const plain = api.buildFrame(0x04,0x5B,1,payload,0xB5);
  const encrypted = await txState.encrypt(plain);
  const decoded = await api.decodePreComm(encrypted,serial,0x04);
  assert.equal(decoded.serial,serial);
  assert.equal(decoded.authParameter.length,16);
  assert.equal(decoded.storedPassword,true);
  const result = await api.selfTest();
  assert.equal(result.gen3PreCommMultiBlockDecode,"OK");
  assert.equal(result.gen3ResponseAddressing,"OK");
});
