import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Script, runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("G3 AUTH follows the hardware-confirmed Nordic UART Encryption2 transport and uses the existing user-supplied pairing password", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /6e400002-b5a3-f393-e0a9-e50e24dcca9e/);
  assert.match(bridge, /6e400003-b5a3-f393-e0a9-e50e24dcca9e/);
  assert.match(bridge, /Segway-App-Pairing-Code/);
  assert.match(bridge, /\[0-9a-fA-F\]\{32\}/);
  assert.match(bridge, /new api\.ReadOnlySession\(\{sync2:0xA5,gen2:true,board:preComm\.board\}\)/);
  assert.match(bridge, /__VW_CONNECT_BRIDGE_BUILD='20261229-g3-nordic-encryption2-auth02'/);
  assert.match(bridge, /buildG3PreComm\(serial,0x04\)/);
  assert.match(bridge, /Nordic UART RX 0003/);
  assert.doesNotMatch(bridge, /index:0x45,length:2/);
  assert.match(bridge, /session\.verifyAuthResponse\(authRaw\)/);
  assert.match(bridge, /liveAuthInput\.hidden=false/);
  const probe = await read("g3-probe.js");
  assert.match(probe, /s3\.card\.appendChild\(authPanel\)/);
  assert.match(probe, /node\.id==='vwG3ReadOnlyAuthPanel'/);
});

test("G3 AUTH flow reuses the active Notify channel and never enrolls a password", async () => {
  const bridge = await read("connect.js");
  const start = bridge.indexOf("liveAuthButton.addEventListener('click'");
  const end = bridge.indexOf("liveAuthInput.hidden=false", start);
  const flow = bridge.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(flow, /CMD_SET_PWD|CMD_PAIR|buildSetPassword|sendPair|writeRegister/);
  assert.doesNotMatch(flow, /\.startNotifications\(|\.stopNotifications\(/);
  assert.match(flow, /buildG3PreComm/);
  assert.match(flow, /const keyText=String\(liveAuthInput\.value\|\|''\)\.trim\(\)/);
  assert.match(flow, /const preRaw=await exchange\(preTx,'PRE_COMM'\)/);
  assert.doesNotMatch(flow, /g3Gen3PreCommCache/);
  assert.match(flow, /Nordic UART TX 0002/);
  assert.match(flow, /Sende vollständigen 27-Byte-AUTH-Frame als genau einen BLE-Schreibvorgang/);
  assert.match(flow, /session\.buildRead\(0x16/);
});

test("G3 read-only session enforces a fixed VCU register allowlist", async () => {
  const crypto = await read("g3-encryption2.js");
  assert.match(crypto, /SYNC2_GEN2=0xA5/);
  assert.match(crypto, /SYNC2_GEN3=0xB5/);
  assert.match(crypto, /SYNC2_WIFI_V2=0xB5/);
  assert.match(crypto, /READ_ONLY_REGISTERS=new Map/);
  for (const [index, length] of [["0x55", "2"]]) {
    assert.match(crypto, new RegExp(index + "," + length));
  }
  assert.match(crypto, /READ gesperrt/);
  assert.match(crypto, /voltageBlocked/);
  assert.match(crypto, /readOnlyRegisterGuard:'OK'/);
  assert.match(crypto, /gen3PreCommAlternateBoard:'OK'/);
  assert.match(crypto, /gen3ResponseAddressing:'OK'/);
  const probe = await read("g3-probe.js");
  assert.match(probe, /Nordic-UART-Dienst TX 0002 \/ RX 0003 mit 5A A5/);
  assert.doesNotMatch(probe, /0x45 \(Akkuspannung\)/);
});

test("G3 v73 preview loads the matching crypto and bridge cache versions", async () => {
  const html = await read("app-v73-preview.html");
  assert.match(html, /VOLT WORX v73/);
  assert.match(html, /20261229-g3-gen3-sync-b5-readonly01/);
  assert.match(html, /g3-encryption2\.js\?v=20261229-g3-encryption2-nordic-auth01/);
  assert.match(html, /connect\.js\?v=20261229-g3-nordic-encryption2-auth02/);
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


test("G3 Encryption2 parser reads the source board from reply byte 3 and passes its local PRE_COMM self-test", async () => {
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
  assert.equal(result.g3NordicEncryption2AuthBuild, "OK");
});
