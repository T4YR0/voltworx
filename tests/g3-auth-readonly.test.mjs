import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Script, runInNewContext } from "node:vm";
import { webcrypto, createHash, createCipheriv } from "node:crypto";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("active G3 PRE_COMM flow uses the reference Gen3 Custom BLE transport", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /api\.buildPreComm\(gen3Serial,board\)/);
  assert.match(bridge, /api\.decodePreComm\(reply\.raw,gen3Serial,board\)/);
  assert.match(bridge, /for\(const board of \[0x04,0x21\]\)/);
  assert.match(bridge, /writeValueWithoutResponse/);
  assert.match(bridge, /writeValueWithResponse/);
  assert.match(bridge, /6e400002-0000-0000-006e-696e65626f74/);
  assert.match(bridge, /6e400004-0000-0000-006e-696e65626f74/);
  assert.match(bridge, /__VW_CONNECT_BRIDGE_BUILD='20261230-g3-compare-always-visible-button01'/);
});

test("hardware flow stops after PRE_COMM and sends no AUTH or pairing command", async () => {
  const bridge = await read("connect.js");
  const start = bridge.indexOf("liveAuthButton.addEventListener('click'");
  const end = bridge.indexOf("      liveAuthInput.hidden=true;liveAuthPanel.append", start);
  const flow = bridge.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(flow, /api\.buildPreComm/);
  assert.match(flow, /api\.decodePreComm/);
  assert.match(flow, /G3 · GEN3 PRE_COMM: ERFOLGREICH/);
  assert.match(flow, /Kein AUTH, SET_PWD, PAIR, Registerabruf/);
  assert.doesNotMatch(flow, /session\.prepare|verifyAuthResponse|buildRead|CMD_SET_PWD|CMD_PAIR|buildSetPassword|sendPair|writeRegister/);
});

test("Gen3 PRE_COMM request bytes match an independent reference implementation", async () => {
  const source = await read("g3-encryption2.js");
  const sandbox = { module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox, { filename: "g3-encryption2.js" });
  const api = sandbox.module.exports;
  const serial = "1CGBF2524C1093";
  const nameBlock = Buffer.alloc(16);
  Buffer.from(serial, "utf8").copy(nameBlock);
  const keyMaterial = Buffer.concat([nameBlock, Buffer.alloc(16)]);
  const key = createHash("sha1").update(keyMaterial).digest().subarray(0,16);
  const cipher = createCipheriv("aes-128-ecb", key, null);
  cipher.setAutoPadding(false);
  const stream = Buffer.concat([cipher.update(Buffer.alloc(16)), cipher.final()]);
  const payload = Buffer.from([0x3E,0x04,0x5B,0x00]);
  const encrypted = Buffer.from(payload.map((value,index)=>value^stream[index]));
  const checksum = (~payload.reduce((sum,value)=>(sum+value)&0xFFFF,0))&0xFFFF;
  const expected = Buffer.from([0x5A,0xB5,0x00,...encrypted,0x00,0x00,checksum&0xFF,checksum>>>8,0x00,0x00]);
  const actual = Buffer.from(await api.buildPreComm(serial,0x04));
  assert.deepEqual(actual, expected);
  assert.equal(actual.length,13);
});

test("Encryption2 module retains local crypto checks and read-only guards", async () => {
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
  assert.match(html, /connect\.js\?v=20261230-g3-compare-always-visible-button01/);
});

test("G3 comparison panel has a stable visible mount before protocol-specific rendering", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /g3CompareMount\.id='vwG3TransportCompareMount'/);
  assert.match(bridge, /root\.appendChild\(g3CompareMount\)/);
  assert.match(bridge, /vwG3TransportCompareEntryButton/);
  assert.match(bridge, /LEGACY \/ GEN3 DIREKTVERGLEICH STARTEN/);
  assert.match(bridge, /actual\.click\(\)/);
  assert.match(bridge, /g3CompareMount\.replaceChildren\(comparePanel\)/);
  assert.ok(bridge.indexOf("root.appendChild(g3CompareMount)") < bridge.indexOf("const g3LegacyService"));
  assert.match(bridge, /data-vw-visible-mount','immediate'/);
  assert.doesNotMatch(bridge, /root\.prepend\(comparePanel\)/);
});
test("G3 transport comparison runs Legacy PRE_COMM before Gen3 Custom-BLE and stays read-only", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /G3 · LEGACY \/ GEN3 DIREKTVERGLEICH/);
  assert.match(bridge, /preCommButton\.click\(\)[\s\S]*?liveAuthButton\.click\(\)/);
  assert.match(bridge, /LEGACY ANTWORTET, GEN3 CUSTOM BLE NICHT/);
  assert.match(bridge, /G3 Gen3 PRE_COMM ohne Antwort/);
  assert.doesNotMatch(bridge, /G3 Gen3 AUTH Read-only fehlgeschlagen/);
  assert.match(bridge, /Kein AUTH, SET_PWD, PAIR, Registerabruf oder Konfigurations-/);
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
  await txState.setKey(serialBytes,null);
  const plain = Uint8Array.of(0x5A,0xB5,30,0x04,0x3E,0x5B,1,...payload);
  const encrypted = await txState.encrypt(plain);
  const decoded = await api.decodePreComm(encrypted,serial,0x04);
  assert.equal(decoded.serial,serial);
  assert.equal(decoded.authParameter.length,16);
  assert.equal(decoded.storedPassword,true);
  const result = await api.selfTest();
  assert.equal(result.gen3PreCommMultiBlockDecode,"OK");
  assert.equal(result.gen3ResponseAddressing,"OK");
});
