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
  assert.match(bridge, /__VW_CONNECT_BRIDGE_BUILD='20261230-g3-legacy-auth-preflight-visible04'/);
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
  assert.match(html, /connect\.js\?v=20261230-g3-legacy-auth-preflight-visible04/);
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


// Independent byte-for-byte reference for BobMcGlobus/ha-ninebot crypto_v2.py.
// Kept in the test suite (not production code) so production and oracle do not
// share AES, SHA-1, nonce, CTR-like, or CBC-MAC implementation code.
const refXor = (a, b) => Buffer.from(a.map((v, i) => v ^ b[i]));
const refAesBlock = (key, block) => {
  const cipher = createCipheriv("aes-128-ecb", key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(block), cipher.final()]);
};
const refDeriveKey = (key1, key2) => {
  const a = Buffer.alloc(16), b = Buffer.alloc(16);
  Buffer.from(key1).copy(a, 0, 0, 16);
  if (key2) Buffer.from(key2).copy(b, 0, 0, 16);
  return createHash("sha1").update(Buffer.concat([a, b])).digest().subarray(0, 16);
};
const refNonce = (counter, auth) => {
  const n = Buffer.alloc(13);
  n.writeUInt32BE(counter, 0);
  Buffer.from(auth).copy(n, 4, 0, 8);
  return n;
};
const refEncryption2 = ({ plain, key1, key2 = null, auth = Buffer.alloc(16), gen2 = false, counter = 0 }) => {
  const key = refDeriveKey(key1, key2);
  const payload = Buffer.from(plain).subarray(3);
  const header = Buffer.from(plain).subarray(0, 3);
  const fwData = Buffer.from("97CFB802844143DE56002B3B34780A5D", "hex");
  if (counter === 0) {
    const stream = refAesBlock(key, gen2 ? fwData : Buffer.alloc(16));
    const encrypted = Buffer.concat(Array.from({ length: Math.ceil(payload.length / 16) }, (_, i) =>
      refXor(payload.subarray(i * 16, Math.min(payload.length, (i + 1) * 16)), stream.subarray(0, Math.min(16, payload.length - i * 16)))
    ));
    const sum = payload.reduce((s, v) => (s + v) & 0xffff, 0);
    const check = (~sum) & 0xffff;
    return Buffer.concat([header, encrypted, Buffer.from([0, 0, check & 255, check >>> 8, 0, 0])]);
  }
  const nonce = refNonce(counter, auth);
  const b0 = Buffer.concat([Buffer.from([0x59]), nonce, Buffer.from([0, payload.length & 255])]);
  let x = refAesBlock(key, b0);
  x = refAesBlock(key, refXor(x, Buffer.concat([header, Buffer.alloc(13)])));
  for (let off = 0; off < payload.length; off += 16) {
    const block = Buffer.alloc(16);
    payload.copy(block, 0, off, Math.min(payload.length, off + 16));
    x = refAesBlock(key, refXor(x, block));
  }
  const tag = x.subarray(0, 4);
  const encryptedParts = [];
  for (let off = 0, index = 1; off < payload.length; off += 16, index++) {
    const stream = refAesBlock(key, Buffer.concat([Buffer.from([1]), nonce, Buffer.from([0, index & 255])]));
    encryptedParts.push(refXor(payload.subarray(off, Math.min(payload.length, off + 16)), stream.subarray(0, Math.min(16, payload.length - off))));
  }
  const a0 = refAesBlock(key, Buffer.concat([Buffer.from([1]), nonce, Buffer.from([0, 0])]));
  const encryptedTag = refXor(tag, a0.subarray(0, 4));
  const count = Buffer.alloc(2); count.writeUInt16BE(counter & 0xffff);
  return Buffer.concat([header, ...encryptedParts, encryptedTag, count]);
};

test("VOLT WORX Encryption2 matches independent ha-ninebot vectors for both transports", async () => {
  const source = await read("g3-encryption2.js");
  const sandbox = { module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox, { filename: "g3-encryption2.js" });
  const api = sandbox.module.exports;
  const serial = Buffer.from("1CGBF2524C1093", "utf8");
  const auth = Buffer.from(Array.from({ length: 16 }, (_, i) => 0xa0 + i));
  const password = Buffer.from(Array.from({ length: 16 }, (_, i) => 0x10 + i));
  const fwData = Buffer.from("97CFB802844143DE56002B3B34780A5D", "hex");

  for (const profile of [
    { name: "Legacy Nordic / 5AA5", sync2: 0xa5, gen2: true, key2: fwData },
    { name: "Ninebot Custom / 5AB5", sync2: 0xb5, gen2: false, key2: null },
  ]) {
    const plainPre = Buffer.from([0x5a, profile.sync2, 0, 0x3e, 0x04, 0x5b, 0]);
    const localPre = new api.CryptoState({ sync2: profile.sync2, gen2: profile.gen2 });
    await localPre.setKey(serial, profile.key2);
    const actualPre = Buffer.from(await localPre.encrypt(plainPre));
    const expectedPre = refEncryption2({ plain: plainPre, key1: serial, key2: profile.key2, gen2: profile.gen2 });
    assert.deepEqual(actualPre, expectedPre, profile.name + " PRE_COMM bytes");

    const plainRead = Buffer.from([0x5a, profile.sync2, 3, 0x3e, 0x16, 0x01, 0x55, 2, 0, 0]);
    const localTx = new api.CryptoState({ sync2: profile.sync2, gen2: profile.gen2 });
    await localTx.setKey(password, auth);
    localTx.setAuth(auth);
    localTx.startSession();
    const actualSession = Buffer.from(await localTx.encrypt(plainRead));
    const expectedSession = refEncryption2({
      plain: plainRead, key1: password, key2: auth, auth, gen2: profile.gen2, counter: 2,
    });
    assert.deepEqual(actualSession, expectedSession, profile.name + " authenticated-session bytes");

    const localRx = new api.CryptoState({ sync2: profile.sync2, gen2: profile.gen2 });
    await localRx.setKey(password, auth);
    localRx.setAuth(auth);
    localRx.startSession();
    const independentlyGeneratedReply = refEncryption2({
      plain: Buffer.from([0x5a, profile.sync2, 2, 0x16, 0x3e, 0x04, 0x55, 87, 0]),
      key1: password, key2: auth, auth, gen2: profile.gen2, counter: 2,
    });
    const decoded = Buffer.from(await localRx.decrypt(independentlyGeneratedReply));
    assert.deepEqual(decoded, Buffer.from([0x5a, profile.sync2, 2, 0x16, 0x3e, 0x04, 0x55, 87, 0]), profile.name + " independent reply decode");
  }
});

test("Encryption2 rejects replayed counters and damaged authentication tags in both profiles", async () => {
  const source = await read("g3-encryption2.js");
  const sandbox = { module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox, { filename: "g3-encryption2.js" });
  const api = sandbox.module.exports;
  const key = Buffer.from("00112233445566778899AABBCCDDEEFF", "hex");
  const auth = Buffer.from("A0A1A2A3A4A5A6A7A8A9AAABACADAEAF", "hex");
  for (const profile of [{ sync2: 0xa5, gen2: true }, { sync2: 0xb5, gen2: false }]) {
    const plain = Buffer.from([0x5a, profile.sync2, 2, 0x3e, 0x16, 0x01, 0x55, 2, 0]);
    const wire = refEncryption2({ plain, key1: key, key2: auth, auth, gen2: profile.gen2, counter: 2 });
    const receiver = new api.CryptoState(profile);
    await receiver.setKey(key, auth); receiver.setAuth(auth); receiver.startSession();
    assert.deepEqual(Buffer.from(await receiver.decrypt(wire)), plain);
    await assert.rejects(() => receiver.decrypt(wire), /Replay|Zähler/);
    const damaged = Buffer.from(wire); damaged[damaged.length - 3] ^= 0x80;
    const freshReceiver = new api.CryptoState(profile);
    await freshReceiver.setKey(key, auth); freshReceiver.setAuth(auth); freshReceiver.startSession();
    await assert.rejects(() => freshReceiver.decrypt(damaged), /MAC/);
  }
});


test("ReadOnlySession completes a simulated AUTH-to-READ exchange before allowing telemetry", async () => {
  const source = await read("g3-encryption2.js");
  const sandbox = { module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox, { filename: "g3-encryption2.js" });
  const api = sandbox.module.exports;
  const serial = "1CGBF2524C1093";
  const password = Buffer.from("102132435465768798A9BACBDCEDFE0F", "hex");
  const auth = Buffer.from("A0A1A2A3A4A5A6A7A8A9AAABACADAEAF", "hex");
  const authHex = password.toString("hex");
  const session = new api.ReadOnlySession({ sync2: 0xa5, gen2: true, board: 0x04 });

  await assert.rejects(() => session.buildRead(0x16, 0x55, 2), /AUTH/);
  const authWire = Buffer.from(await session.prepare(serial, auth, authHex));
  const serialField = Buffer.alloc(14); Buffer.from(serial, "utf8").copy(serialField);
  const authPlain = Buffer.concat([Buffer.from([0x5a, 0xa5, 14, 0x3e, 0x04, 0x5d, 0]), serialField]);
  assert.deepEqual(authWire, refEncryption2({
    plain: authPlain, key1: password, key2: auth, auth, gen2: true, counter: 2,
  }), "AUTH frame matches independent reference");

  const authReplyPlain = Buffer.from([0x5a, 0xa5, 0, 0x04, 0x3e, 0x5d, 1]);
  const authReply = refEncryption2({
    plain: authReplyPlain, key1: password, key2: auth, auth, gen2: true, counter: 2,
  });
  const authResult = await session.verifyAuthResponse(authReply);
  assert.equal(authResult.authenticated, true);

  const readWire = Buffer.from(await session.buildRead(0x16, 0x55, 2));
  const readPlain = Buffer.from([0x5a, 0xa5, 1, 0x3e, 0x16, 0x01, 0x55, 2]);
  assert.deepEqual(readWire, refEncryption2({
    plain: readPlain, key1: password, key2: auth, auth, gen2: true, counter: 3,
  }), "first READ frame follows authenticated AUTH exchange");

  const readReplyPlain = Buffer.from([0x5a, 0xa5, 2, 0x16, 0x3e, 0x04, 0x55, 87, 0]);
  const readReply = refEncryption2({
    plain: readReplyPlain, key1: password, key2: auth, auth, gen2: true, counter: 3,
  });
  const value = Buffer.from(await session.verifyReadResponse(readReply, 0x16, 0x55, 2));
  assert.deepEqual(value, Buffer.from([87, 0]));
  await assert.rejects(() => session.buildRead(0x16, 0x45, 2), /nicht freigegeben/);
  session.close();
  assert.equal(session.authenticated, false);
});


test("Legacy 5AA5 read-only session completes AUTH then one allowlisted READ in simulation", async () => {
  const source = await read("g3-encryption2.js");
  const sandbox = { module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox, { filename: "g3-encryption2.js" });
  const api = sandbox.module.exports;
  const { CryptoState, ReadOnlySession, constants } = api;
  const { SYNC2_GEN2, BOARD_BLE, BOARD_VCU } = constants;
  const serial = "1CGBF2524C1093";
  const password = "00112233445566778899AABBCCDDEEFF";
  const auth = Uint8Array.from({ length: 16 }, (_, i) => 0x30 + i);
  const session = new ReadOnlySession({ sync2: SYNC2_GEN2, gen2: true, board: BOARD_BLE });
  const scooter = new CryptoState({ sync2: SYNC2_GEN2, gen2: true });
  scooter.setAuth(auth);
  scooter.startSession();
  await scooter.setKey(Uint8Array.from(password.match(/../g), x => parseInt(x, 16)), auth);

  const reply = async (command, index, payload = new Uint8Array(0)) => {
    const plain = Uint8Array.of(0x5A, SYNC2_GEN2, payload.length, BOARD_BLE, 0x3E, command, index, ...payload);
    return scooter.encrypt(plain);
  };

  const authRequest = await session.prepare(serial, auth, password);
  const authPlain = await scooter.decrypt(authRequest);
  assert.equal(authPlain[1], SYNC2_GEN2);
  assert.equal(authPlain[3], 0x3E);
  assert.equal(authPlain[4], BOARD_BLE);
  assert.equal(authPlain[5], constants.CMD_AUTH);
  assert.equal(authPlain[6], 0);
  const authReply = await reply(constants.CMD_AUTH, 1);
  const authResult = await session.verifyAuthResponse(authReply);
  assert.equal(authResult.authenticated, true);

  const readRequest = await session.buildRead(BOARD_VCU, 0x55, 2);
  const readPlain = await scooter.decrypt(readRequest);
  assert.equal(readPlain[1], SYNC2_GEN2);
  assert.equal(readPlain[3], 0x3E);
  assert.equal(readPlain[4], BOARD_VCU);
  assert.equal(readPlain[5], constants.CMD_READ);
  assert.equal(readPlain[6], 0x55);
  assert.deepEqual(Array.from(readPlain.slice(7)), [2]);

  const readReplyPlain = Uint8Array.of(0x5A, SYNC2_GEN2, 2, BOARD_VCU, 0x3E, constants.CMD_READ_ACK, 0x55, 87, 0);
  const readReply = await scooter.encrypt(readReplyPlain);
  const value = await session.verifyReadResponse(readReply, BOARD_VCU, 0x55, 2);
  assert.deepEqual(Array.from(value), [87, 0]);
  await assert.rejects(() => session.crypto.decrypt(readReply), /Replay|Zähler/i);

  await assert.rejects(() => session.buildRead(BOARD_VCU, 0x45, 2), /gesperrt|freigegeben/i);
  session.close();
  assert.equal(session.authenticated, false);
});


test("Legacy G3 PRE_COMM evidence can prepare an AUTH frame without transmitting it", async () => {
  const source = await read("g3-encryption2.js");
  const sandbox = { module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox, { filename: "g3-encryption2.js" });
  const api = sandbox.module.exports;
  const serial = "1CGBF2524C1093";
  const auth = Uint8Array.from({ length: 16 }, (_, i) => 0x40 + i);
  const evidence = {
    sourceBoard: 0x04, target: 0x3e, command: 0x5b, index: 1,
    serial, authParameter: auth, authParameterLength: 16,
    hasStoredPasswordFlag: true, checksumOk: true,
    responseHeaderOk: true, trailerOk: true,
  };
  const password = "00112233445566778899AABBCCDDEEFF";
  const session = new api.ReadOnlySession({ sync2: 0xa5, gen2: true, board: 0x04 });
  const authFrame = Buffer.from(await session.prepareFromPreComm(evidence, password));
  assert.equal(authFrame.length, 27);
  assert.deepEqual(Array.from(authFrame.slice(0, 3)), [0x5a, 0xa5, 14]);
  assert.equal(authFrame[2], 14);
  assert.equal(session.authenticated, false, "preparing AUTH must not mark the session authenticated");
  assert.deepEqual(Array.from(authFrame), Array.from(refEncryption2({
    plain: Buffer.from([0x5a,0xa5,14,0x3e,0x04,0x5d,0,...Buffer.from(serial,"utf8"),...Buffer.alloc(14-Buffer.byteLength(serial))]),
    key1: Buffer.from(password,"hex"), key2: auth, auth, gen2: true, counter: 2,
  })));
  session.close();
});

test("AUTH single-write preflight blocks unknown or insufficient BLE capacity", async () => {
  const source = await read("g3-encryption2.js");
  const sandbox = { module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox, { filename: "g3-encryption2.js" });
  const api = sandbox.module.exports;
  const frame = new Uint8Array(27);
  const writeChar = max => ({
    maxWriteValueLength: max,
    properties: { writeWithoutResponse: true },
    writeValueWithoutResponse: async () => {},
  });
  assert.equal(api.checkSingleWriteCapacity(writeChar(undefined), frame).ok, false);
  assert.equal(api.checkSingleWriteCapacity(writeChar(20), frame).ok, false);
  assert.equal(api.checkSingleWriteCapacity(writeChar(26), frame).ok, false);
  assert.equal(api.checkSingleWriteCapacity(writeChar(27), frame).ok, true);
  assert.equal(api.checkSingleWriteCapacity({}, frame).ok, false);
});

test("Legacy AUTH preflight rejects untrusted or incomplete PRE_COMM evidence", async () => {
  const source = await read("g3-encryption2.js");
  const sandbox = { module: { exports: {} }, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox, { filename: "g3-encryption2.js" });
  const api = sandbox.module.exports;
  const base = {
    sourceBoard: 0x04, target: 0x3e, command: 0x5b, index: 1,
    serial: "1CGBF2524C1093", authParameter: new Uint8Array(16),
    authParameterLength: 16, hasStoredPasswordFlag: true,
    checksumOk: true, responseHeaderOk: true, trailerOk: true,
  };
  const session = new api.ReadOnlySession({ sync2: 0xa5, gen2: true, board: 0x04 });
  const password = "00112233445566778899AABBCCDDEEFF";
  await assert.rejects(() => session.prepareFromPreComm({...base, checksumOk:false}, password), /strukturell bestätigt/);
  await assert.rejects(() => session.prepareFromPreComm({...base, hasStoredPasswordFlag:false}, password), /gespeichertes Pairing-Passwort/);
  await assert.rejects(() => session.prepareFromPreComm({...base, sourceBoard:0x21}, password), /Board/);
  await assert.rejects(() => session.prepareFromPreComm({...base, authParameter:new Uint8Array(15)}, password), /Auth-Parameter/);
  session.close();
});


test("Connect UI prepares Legacy AUTH locally from confirmed PRE_COMM and never transmits it", async () => {
  const bridge = await read("connect.js");
  const start = bridge.indexOf("legacyAuthButton.addEventListener('click'");
  const end = bridge.indexOf("targetDoc.addEventListener('vw:g3-finding-updated',updateLegacyAuthPreflight)", start);
  const flow = bridge.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(bridge, /vwG3LegacyAuthPreflight/);
  assert.ok(bridge.indexOf("liveAuthPanel.appendChild(liveAuthIntro)") < bridge.indexOf("G3 · LEGACY AUTH-RAHMEN VORBEREITEN") && bridge.indexOf("G3 · LEGACY AUTH-RAHMEN VORBEREITEN") < bridge.indexOf("liveAuthPanel.append(liveAuthButton,liveAuthResult)"), "AUTH preflight must appear directly inside the visible Gen3 card before its PRE_COMM button");
  assert.match(bridge, /api\.ReadOnlySession/);
  assert.match(flow, /prepareFromPreComm\(g3PreCommLastResponseEvidence,password\)/);
  assert.match(flow, /checkSingleWriteCapacity/);
  assert.match(flow, /frame\.fill\(0\)/);
  assert.match(flow, /session\.close\(\)/);
  assert.doesNotMatch(flow, /writeValueWithoutResponse|writeValueWithResponse|\.writeValue\(/);
  assert.match(flow, /Kein BLE-Schreibaufruf erfolgt/);
});

test("Connect bridge cache-busts the Legacy AUTH preflight UI", async () => {
  const [bridge, html] = await Promise.all([read("connect.js"), read("app-v73-preview.html")]);
  assert.match(bridge, /__VW_CONNECT_BRIDGE_BUILD='20261230-g3-legacy-auth-preflight-visible04'/);
  assert.match(html, /connect\.js\?v=20261230-g3-legacy-auth-preflight-visible04/);
});
test("Legacy AUTH preflight is a standalone visible card directly below the Gen3 session card", async () => {
  const bridge = await read("connect.js");
  const gen3Mount = bridge.indexOf("root.prepend(liveAuthPanel)");
  const preflightMount = bridge.indexOf("root.insertBefore(legacyAuthPreflight,liveAuthPanel.nextSibling)");
  const gen3Button = bridge.indexOf("liveAuthPanel.append(liveAuthButton,liveAuthResult)");
  assert.ok(gen3Button >= 0 && gen3Mount > gen3Button && preflightMount > gen3Mount);
  assert.doesNotMatch(bridge, /liveAuthPanel\.appendChild\(legacyAuthPreflight\)/);
  assert.match(bridge, /legacyAuthPreflight\.id='vwG3LegacyAuthPreflight'/);
  assert.match(bridge, /__VW_CONNECT_BRIDGE_BUILD='20261230-g3-legacy-auth-preflight-visible04'/);
});
