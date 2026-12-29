test("G3 RX payloads are masked in packet logs and compact exports while passive analysis still receives bytes", async () => {
  const bridge = await read("connect.js");
  const packet = bridge.slice(bridge.indexOf("const recordPacket="), bridge.indexOf("const patchedWritePrototypes="));
  assert.match(packet, /protectedG3Rx/);
  assert.match(packet, /G3-RX-INHALT MASKIERT/);
  assert.match(packet, /analyzeG3PassiveEnvelope\(ch,Uint8Array\.from\(bytes\)\)/);
  assert.match(bridge, /Inhalt maskiert · Marker/);
  assert.match(bridge, /G3-RX-Nutzdaten werden im Diagnosebericht maskiert/);
  assert.doesNotMatch(packet, /hex:hexValue/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = process.cwd();
const read = (file) => readFile(resolve(root, file), "utf8");


test("Connect bridge is valid JavaScript and can execute in the browser", async () => {
  execFileSync(process.execPath, ["--check", resolve(root, "connect.js")], { stdio: "pipe" });
});

test("production entry point still opens the current app shell", async () => {
  const html = await read("index.html");
  assert.match(html, /app-v47-test\.html/);
  await access(resolve(root, "app-v47-test.html"));
  await access(resolve(root, "app-v48-test.html"));
});


test("Connect is featured once near the top of the home screen", async () => {
  const app = await read("app-v06.html");
  const wrapper = await read("app-v47-test.html");
  assert.equal((app.match(/id="vwHomeConnect"/g) || []).length, 1);
  assert.ok(app.indexOf('id="vwHomeConnect"') < app.indexOf('<div class="vwJobCenter"'));
  assert.ok(!app.includes('vwQuick vwHomeConnectTile'));
  assert.match(wrapper, /connect\.js\?v=20261226-g30-serial-live01/);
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

test("G3 PRE_COMM response audit checks captured structure without exposing protected parameters or sending BLE", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /formatG3PreCommResponseAudit/);
  assert.match(bridge, /Antwortindex 0x01/);
  assert.match(bridge, /Auth-Parameter-Feld 16\/16 Byte/);
  assert.match(bridge, /geschützte Auth-Parameter werden weder angezeigt noch exportiert/i);
  assert.match(bridge, /keine BLE-Anfrage und kein Schreibzugriff/i);
  assert.match(bridge, /g3PreCommLastResponseEvidence=received\.frame/);
});

test("G3 protocol probe is PRE_COMM-only and renders actual GATT properties", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /G3-Protokoll sicher prüfen/);
  assert.match(bridge, /CMD|0x5B/);
  assert.match(bridge, /propertyNames/);
  const g3Probe = bridge.slice(bridge.indexOf("async function runG3PreCommProbe("), bridge.indexOf("const rootStatusDisconnected="));
  assert.match(g3Probe, /buildG3PreComm/);
  assert.equal((g3Probe.match(/writeChar\[writeMethod\]\(/g) || []).length, 1, "the probe sends only its single PRE_COMM frame");
  assert.doesNotMatch(g3Probe, /buildG3Auth|buildG3SetPwd|sendG3Auth|sendG3SetPwd|sendG3Pair/);
});

test("G3 PRE_COMM transport uses the already confirmed Legacy Nordic UART channel", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /const legacySvc=list\.find\(s=>s\.uuid\.toLowerCase\(\)==='6e400001-b5a3-f393-e0a9-e50e24dcca9e'\)/);
  assert.match(bridge, /6e400002-b5a3-f393-e0a9-e50e24dcca9e/);
  assert.match(bridge, /6e400003-b5a3-f393-e0a9-e50e24dcca9e/);
  assert.doesNotMatch(bridge, /const customSvc=list\.find\(s=>s\.uuid\.toLowerCase\(\)==='6e400001-0000-0000-006e-696e65626f74'\)/);
});

test("Connect page exposes the bridge IDs expected by connect.js", async () => {
  const shell = await read("app-v33.html");
  const bridge = await read("connect.js");

  for (const id of ["vwConnectScan", "vwConnectBack", "vwConnectDeviceInfo"]) {
    assert.ok(shell.includes(id), `app-v33.html is missing #${id}`);
  }
  assert.match(shell, /vwConnectScan\s*\(/);
  assert.match(bridge, /getElementById\(["']vwConnectScan["']\)/);
  assert.match(bridge, /const topWindow=window.top/);
  assert.ok(bridge.includes("topWindow?.navigator?.bluetooth?.requestDevice"));
  assert.match(bridge, /pickerWindow=topWindow/);
  assert.match(bridge, /await bt.requestDevice/);
  assert.ok(bridge.indexOf("const topWindow=window.top") < bridge.indexOf("await bt.requestDevice"), "top-level Bluefy picker must be selected before the request");
  assert.match(bridge, /vwConnectBack/);
});

test("authentication fallback and demo route remain present", async () => {
  const authShell = await read("app-v28.html");
  assert.ok(authShell.includes("app-v31.html"), "login fallback app-v31.html must exist in the auth shell");
  await access(resolve(root, "app-v31.html"));
  assert.match(authShell, /demo/);
});

test("the Android build workflow remains separate from the web regression workflow", async () => {
  const android = await read(".github/workflows/android-apk-test.yml");
  assert.match(android, /android-apk-test/);
});


test("invoice cloud sync reuses the existing workspace invoice identity", async () => {
  const cloud = await read("supabase/cloud-sync.js");
  assert.match(cloud, /const cloudInvoices=await getRows\("invoices"\)/);
  assert.match(cloud, /cloudInvoiceByNumber\.get\(number\)/);
  assert.match(cloud, /Doppelte Rechnungsnummer lokal/);
});

test("production redirect refreshes the Connect feature cache", async () => {
  const html = await read("index.html");
  assert.match(html, /20261225-connect-home-feature01-invoicefix/);
});

test("G3 PRE_COMM probe reads the GATT device name and sweeps all notify channels", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /getPrimaryService\('generic_access'\)/);
  assert.match(bridge, /getCharacteristic\('device_name'\)/);
  assert.match(bridge, /g3NotifyChars/);
  assert.match(bridge, /startNotifications\(\)/);
  assert.match(bridge, /RX-Kanäle/);
});


test("G3 probe does not re-subscribe to active Notify channels and cannot hang indefinitely", async () => {
  const bridge = await read("connect.js");
  const probe = bridge.slice(bridge.indexOf("async function runG3PreCommProbe("), bridge.indexOf("const runG30InitPingProbe="));
  assert.match(probe, /withTimeout\(readG3DeviceNameDetailed\(\),5000/);
  assert.match(probe, /withTimeout\(writeChar\[writeMethod\]\(wireRequest\),5000/);
  assert.match(probe, /Promise\.race\(\[framePromise,sleep\(10000\)/);
  assert.doesNotMatch(probe, /startNotifications\(/);
  assert.match(probe, /buttonEl\.disabled=false/);
});


test("G30 FE95 passive monitor exposes RX channel without sending commands", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /Ninebot G30 · Passiver Datenempfang/);
  assert.match(bridge, /0000fe95-0000-1000-8000-00805f9b34fb/);
  assert.match(bridge, /00000001-0000-1000-8000-00805f9b34fb/);
  assert.match(bridge, /updateG30Monitor\(\)/);
  assert.match(bridge, /GATT ist getrennt/);
  assert.match(bridge, /gattserverdisconnected/);
});


test("G30 protocol profile is read-only and monitors both RX channels", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /G30 · BLE-Profilanalyse/);
  assert.match(bridge, /RX UART\/00000003/);
  assert.match(bridge, /RX FE95\/00000001/);
  assert.match(bridge, /wird aus Sicherheitsgründen nicht gelesen/);
  assert.match(bridge, /Die Profilanalyse bleibt passiv/);
});

// Cache token assertion updated for the G30 protocol profile build.

test("G30 passive frame parser validates Ninebot frames and recognizes encrypted UART envelopes", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /G30 · Passiver Protokoll-Frameparser/);
  assert.match(bridge, /0x5A&&buf\[i\+1\]===0xA5/);
  assert.match(bridge, /const expected=\(~sum\)&0xFFFF/);
  assert.ok(bridge.includes("Legacy Ninebot/Xiaomi 55 AA"));
  assert.match(bridge, /Prüft eingehende FE95- und UART-Daten auf Ninebot 5A A5 sowie Legacy 55 AA inklusive Prüfsumme/);
  assert.match(bridge, /sendet aber keine Anfrage und entschlüsselt nichts/);
  assert.match(bridge, /analyzeG30Packet\(svc,ch,Uint8Array\.from\(bytes\)\)/);
});


test("G30 frame parser recognizes documented 5A A5 and legacy 55 AA frames with checksums", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /0x55&&buf\[i\+1\]===0xAA/);
  assert.match(bridge, /const length=buf\[2\],total=5\+length/);
  assert.match(bridge, /const expected=\(sum\^0xFFFF\)&0xFFFF/);
  assert.ok(bridge.includes("Legacy Ninebot/Xiaomi 55 AA"));
  assert.match(bridge, /Ninebot 5A A5/);
  assert.doesNotMatch(bridge, /Verschlüsselte UART-Hülle 55 AB/);
});

test("G30 manual compatibility labels are session-only and never write to the scooter", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /SHU DRV-Compat/);
  assert.match(bridge, /XiaoDash-Firmware/);
  assert.match(bridge, /g30Variant='auto'/);
  assert.match(bridge, /ändert nichts am Roller/);
  assert.match(bridge, /b\.addEventListener\(\x27click\x27,\(\)=>\{g30Variant=value;updateG30FramePanel\(\);log\(\x27G30-Testprofil gewählt\x27,value\);\}\)/);
});


test("Connect exposes a compact copyable TXT diagnostic report with bounded packet history", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /Diagnosedaten kompakt teilen/);
  assert.match(bridge, /Diagnosebericht kopieren/);
  assert.match(bridge, /TXT speichern/);
  assert.match(bridge, /packets\.slice\(-40\)/);
  assert.match(bridge, /events\.slice\(0,20\)/);
  assert.match(bridge, /clipboard\.writeText\(report\)/);
  assert.match(bridge, /VOLT-WORX-Diagnose-/);
});


test("G30 safe GATT analysis reads standard descriptive fields and only the standard serial field, never unknown FE95 data", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /Ninebot · Sichere Geräteinfo-Analyse/);
  assert.match(bridge, /Standard-Geräteinfos lesend prüfen/);
  assert.match(bridge, /\['00002a00','Gerätename'\]/);
  assert.match(bridge, /\['00002a26','Firmware-Revision'\]/);
  assert.match(bridge, /Seriennummer 2A25/);
  assert.match(bridge, /15 Sekunden passiv beobachten/);
  assert.match(bridge, /Neue FE95\/0001-Pakete/);
  assert.match(bridge, /Neue UART\/0003-Pakete/);
  assert.match(bridge, /\['00002a25','Seriennummer'\]/);
  assert.doesNotMatch(bridge, /getCharacteristic\(['"]00000014/);
});


test("G30 standard info analysis resolves optional standard services and includes result in compact report", async () => {
  const bridge = await read("connect.js");
  assert.ok(bridge.includes('device.gatt.getPrimaryService(lookup)'));
  assert.match(bridge, /generic_access/);
  assert.match(bridge, /device_information/);
  assert.match(bridge, /G30-STANDARD-GERÄTEINFO-ANALYSE/);
  assert.match(bridge, /safeGattReport/);
  assert.match(bridge, /Keine lesbaren Merkmale 2A00\/2A24–2A29 in den enumerierten oder direkt erreichbaren Diensten gefunden/);
  assert.match(bridge, /G30 Standard-Geräteinfo-Analyse/);
});


test("Standard GATT info panel is available even when FE95 or Nordic UART is absent", async () => {
  const bridge = await read("connect.js");
  const render = bridge.slice(bridge.indexOf("const render=list"));
  const panel = render.indexOf("id='vwG30SafeGattAnalysis'");
  const fe95Gate = render.indexOf("if(fe95&&nus)");
  assert.ok(panel >= 0, "standard GATT panel should be rendered");
  assert.ok(fe95Gate >= 0, "G30 protocol profile gate should remain present");
  assert.ok(panel < fe95Gate, "standard GATT panel must not be hidden behind FE95 + UART detection");
  assert.match(render.slice(panel, fe95Gate), /runG30SafeGattAnalysis\(list,safeRead,safeResult\)/);
});

test("G30 BLE writes normalize each chunk to an explicit same-realm ArrayBuffer for Bluefy", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /const ByteArray=bluetoothWindow\?\.Uint8Array\|\|targetWin\?\.Uint8Array\|\|Uint8Array/);
  assert.match(bridge, /const chunk=new ByteArray\(Math\.min\(20,bytes\.length-offset\)\)/);
  assert.match(bridge, /chunk\.set\(Array\.from\(bytes\.slice\(offset,offset\+20\)\)\)/);
  assert.match(bridge, /writeChar\[method\]\(chunk\)/);
});

test("G30 INIT then at most three counter-based PING attempts validate a reply without PAIR", async () => {
  const bridge = await read("connect.js");
  const probe = bridge.slice(bridge.indexOf("const runG30InitPingProbe="), bridge.indexOf("const runG30SafeGattAnalysis="));
  assert.match(bridge, /G30 · Verschlüsselten Verbindungsaufbau prüfen/);
  assert.match(bridge, /G30 INIT \+ max\. 3 PING testen/);
  assert.match(probe, /0x5B/);
  assert.match(probe, /0x5C/);
  assert.match(probe, /decryptInit/);
  assert.match(probe, /decryptPing/);
  assert.match(probe, /const cryptoNext=async/);
  assert.match(probe, /const crcNext=async/);
  assert.match(probe, /outgoingCounter\+\+/);
  assert.match(probe, /const encryptPacket=async/);
  assert.match(probe, /Sitzungszähler/);
  assert.match(probe, /for\(let attempt=1;attempt<=3;attempt\+\+\)/);
  assert.match(probe, /waitForPing\(attempt===1\?1000:500\)/);
  assert.match(probe, /Versuch '\+attempt\+'\/3/);
  assert.match(probe, /Drei begrenzte PING-Versuche/);
  assert.match(probe, /g30PairAction=async/);
  assert.equal(probe.includes('g30PairAction('), false);
  assert.doesNotMatch(probe, /pairRetry|pingRetry/);
  assert.match(bridge, /13\+rxBuffer\[2\]/);
  assert.match(bridge, /G30-INIT-PING-VERBINDUNGSTEST/);
});


test("G30 local PING frame audit verifies structure, counter, chained CRC method and transport without exporting secrets or sending extra commands", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /G30-LOKALE-PING-FRAMEPRÜFUNG/);
  assert.match(bridge, /Lokale PING-Frameprüfung \(sendet nichts\)/);
  assert.match(bridge, /PING-Klartextstruktur/);
  assert.match(bridge, /Verschlüsselter Frame/);
  assert.match(bridge, /Counter im Frame/);
  assert.match(bridge, /CRC-Selbstvergleich/);
  assert.match(bridge, /erwartete Aufteilung/);
  assert.match(bridge, /App-Key, Sitzungsschlüssel und verschlüsselte Nutzdaten nicht ausgegeben/);
  assert.match(bridge, /Zusatzbefehle durch diese Prüfung: keine/);
});


test("G30 INIT audit checks reference counter, decrypted response shape and SHA-1 key derivation without exposing secrets", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /G30-INIT-SCHLÜSSELABLEITUNG/);
  assert.match(bridge, /INIT-Antwort & Schlüsselableitung prüfen/);
  assert.match(bridge, /trailerCounter!==0/);
  assert.match(bridge, /CryptoFirst-Pfad wie Referenz/);
  assert.match(bridge, /packet\.length-9/);
  assert.match(bridge, /responseRandom=plain\.slice\(7,23\)/);
  assert.match(bridge, /SHA1\(Name\[16, nullaufgefüllt\] \|\| BLE-Zufallsblock\[16\]\)\[0\.\.15\]/);
  assert.match(bridge, /sessionKeyMatches/);
  assert.match(bridge, /Seriennummer aus INIT-Antwort/);
  assert.match(bridge, /G30-INIT-SCHLÜSSELABLEITUNG', g30InitCryptoAuditReport/);
  assert.doesNotMatch(bridge, /g30InitCryptoAuditReport[^;]*bleData\.join|g30InitCryptoAuditReport[^;]*shaKey\.join/s);
});


test("G30 PING audit independently ports NinebotCrypto.cpp CryptoNext and CalcCrcNextMsg and compares the complete frame locally", async () => {
  const bridge = await read("connect.js");
  const reference = bridge.slice(bridge.indexOf("const referenceCryptoNext="), bridge.indexOf("const encryptPacket="));
  assert.match(reference, /const referenceCryptoNext=async/);
  assert.match(reference, /state\[15\]=\(state\[15\]\+1\)&255/);
  assert.match(reference, /const referenceCrcNext=async/);
  assert.match(reference, /state\[0\]=89/);
  assert.match(reference, /payloadLength=plain\.length-3/);
  assert.match(bridge, /referenceEncryptedPayload=await referenceCryptoNext/);
  assert.match(bridge, /referenceCrc=await referenceCrcNext/);
  assert.match(bridge, /referenceFrameMatches/);
  assert.match(bridge, /Referenzvergleich CryptoNext/);
  assert.match(bridge, /Referenzvergleich CRCNext/);
  assert.match(bridge, /Gesamter PING-Frame gegen Referenz/);
  assert.doesNotMatch(reference, /writeChar|writeValue|PAIR|0x5D/);
  assert.match(bridge, /keine Schlüssel- oder Framewerte exportiert/);
});


test("G30 PAIR is only manually enabled after PING index 0, uses INIT serial in-memory, and never exports pairing payload", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /G30-PAIRING-VERBINDUNGSTEST/);
  assert.match(bridge, /pairSerial=plain\.slice\(23,37\)/);
  assert.match(bridge, /pairSerial\?\.length===14/);
  assert.match(bridge, /PAIR jetzt einmalig senden/);
  assert.match(bridge, /Powertaste am Roller/);
  assert.match(bridge, /0x5D/);
  assert.match(bridge, /decryptPair/);
  assert.match(bridge, /waitForPair\(7000\)/);
  assert.match(bridge, /suppressSensitiveTxCapture=true/);
  assert.match(bridge, /direction==='TX'&&suppressSensitiveTxCapture/);
  assert.match(bridge, /PAIR-Antwort erkannt/);
  assert.doesNotMatch(bridge, /pairRetry|main\.postDelayed\(.*pair/i);
});


test("G30 telemetry module is gated behind confirmed PAIR and performs bounded read-only controller/BMS register reads", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /G30 · Fahrzeugdaten \(nur lesend\)/);
  assert.match(bridge, /G30 Fahrzeugdaten lesend abrufen/);
  assert.match(bridge, /const makeG30TelemetryAction=/);
  assert.match(bridge, /CMD_READ|0x01/);
  assert.match(bridge, /const plain=Uint8Array\.from\(\[0x5A,0xA5,0x01,0x3E,target,0x01,index,length\]\)/);
  assert.match(bridge, /response\.target!==0x3E/);
  assert.match(bridge, /readOne\(0x20,0x29,2\)/);
  assert.match(bridge, /readOne\(0x20,0x2A,2\)/);
  assert.match(bridge, /readU16\(0x22,0x35\)/);
  assert.match(bridge, /Keine Schreib-\/Fahrbefehle/);
  assert.match(bridge, /Keine Wiederholung automatisch gesendet/);
  assert.match(bridge, /G30-TELEMETRIE-LESETEST/);
  assert.doesNotMatch(bridge.slice(bridge.indexOf("g30TelemetryAction=async"), bridge.indexOf("const runG30SafeGattAnalysis=")), /0x02|0x03|0x07|0x0A/);
});


test("G30 exposes a clearly labelled read-only pre-PAIR probe after PING index 0 without requiring a PAIR serial", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /prePairOnly=false/);
  assert.match(bridge, /prePairOnly:true/);
  assert.match(bridge, /vwG30PrePairProbeButton/);
  assert.match(bridge, /Vorab-Lesetest inkl. BMS starten/);
  assert.ok(bridge.includes("prePairButton.disabled=true;prePairButton.textContent='Vorab-Lesetest inkl. BMS starten'"));
  const indexZeroStart = bridge.indexOf("}else if(pingReply.index===0)");
  const pairStart = bridge.indexOf("if(pairSerial?.length===14)", indexZeroStart);
  assert.ok(indexZeroStart >= 0 && pairStart > indexZeroStart);
  const prePairRelease = bridge.slice(indexZeroStart, pairStart);
  assert.match(prePairRelease, /g30PrePairProbeAction=makeG30TelemetryAction/);
  assert.ok(prePairRelease.includes("if(prePairButton){prePairButton.disabled=false"));
  assert.ok(bridge.includes("if(prePairOnly)"));
  assert.match(bridge, /Es wurden ausschließlich CMD_READ-Abfragen gesendet/);
  for (const register of ["index:0x31","index:0x32","index:0x33","index:0x34","index:0x35","index:0x3B"]) assert.ok(bridge.includes(register), "missing pre-PAIR BMS "+register);
});

test("G30 full read-only telemetry includes range, experimental speed, BMS capacity and health and trip mileage", async () => {
  const bridge = await read("connect.js");
  for (const register of ["index:0x24","index:0x25","index:0x26","index:0x3E","index:0x47","index:0x65","index:0x31","index:0x3B"]) {
    assert.ok(bridge.includes(register), "missing "+register);
  }
  assert.match(bridge, /Controller-Temperatur/);
  assert.match(bridge, /Kilometerstand gesamt/);
  assert.match(bridge, /BMS-Gesundheit/);
  assert.ok(bridge.includes("Tages-/Einzelfahrtstrecke"));
  assert.match(bridge, /readU16\(0x20,0xB9\)/);
  assert.match(bridge, /Es wurden ausschließlich CMD_READ/);
});

test("G30 telemetry is also enabled for an already paired PING index 1 session without sending PAIR", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /const makeG30TelemetryAction=/);
  assert.match(bridge, /PING-Antwort mit Index 1 erkannt/);
  const indexOne = bridge.slice(bridge.indexOf("if(pingReply.index===1)"), bridge.indexOf("}else if(pingReply.index===0)"));
  assert.match(indexOne, /makeG30TelemetryAction\(\{write,encryptPacket,cryptoFirst,cryptoNext,notifyChar\}\)/);
  assert.match(indexOne, /vwG30TelemetryButton/);
  assert.match(indexOne, /PAIR nicht erforderlich/);
  assert.doesNotMatch(indexOne, /g30PairAction=async|0x5D|PAIR jetzt einmalig senden/);
});


test("G30 PAIR timeout is recorded and remains visible after a later INIT/PING retry", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /keine bestätigte PAIR-Antwort/);
  assert.match(bridge, /log\('G30 PAIR Ergebnis',g30PairReport\)/);
  const handshakeClick = bridge.slice(bridge.indexOf("const handshakeButton=el('vwG30HandshakeButton')"), bridge.indexOf("const pairPanel="));
  assert.doesNotMatch(handshakeClick, /g30PairReport='Noch nicht freigegeben/);
});


test("G30 serial number is shown only from INIT payload or standard Device Information 2A25", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /pairSerial=plain\.slice\(23,37\);\s*setG30Serial\(new TextDecoder\('ascii'\)\.decode\(pairSerial\),'Ninebot INIT-Antwort'\)/);
  assert.match(bridge, /\['00002a25','Seriennummer'\]/);
  assert.match(bridge, /vwG30SerialResult/);
  assert.match(bridge, /Seriennummer: '\+serial\+' · Quelle: '\+source/);
  assert.doesNotMatch(bridge, /getCharacteristic\(['"]00000014/);
});


test("BLE app-switch recovery preserves diagnostic reports and records lifecycle/disconnect state", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /let lastRecoverySnapshot=null/);
  assert.match(bridge, /persistRecoverySnapshot/);
  assert.match(bridge, /restoreRecoveryNotice/);
  assert.match(bridge, /document\.addEventListener\('visibilitychange'/);
  assert.match(bridge, /window\.addEventListener\('pagehide'/);
  assert.match(bridge, /lastGattDisconnectAt=new Date\(\)\.toISOString\(\)/);
  assert.match(bridge, /Bisherige Messwerte bleiben gespeichert/);
  const disconnect = bridge.slice(bridge.indexOf("device.addEventListener('gattserverdisconnected'"), bridge.indexOf("    }catch(e){", bridge.indexOf("device.addEventListener('gattserverdisconnected'")));
  assert.doesNotMatch(disconnect, /g30TelemetryReport='Sitzung beendet/);
  assert.match(bridge, /VERBINDUNGS-WIEDERAUFNAHME/);
});


test("G30 pre-PAIR BMS probe reads ten documented 10S cell-voltage registers and renders turquoise diagnostics", async () => {
  const bridge = await read("connect.js");
  for (const register of ["0x40+cell","readU16(0x22,register,true)","BMS-Zellspannung ","renderG30CellVoltageCard","VOLT WORX · BMS-WERKSTATTDIAGNOSE","Differenz"]) {
    assert.ok(bridge.includes(register), "missing cell-voltage feature: "+register);
  }
  assert.match(bridge, /Zellspannungen 0x40–0x49/);
  assert.match(bridge, /Keine Schreib-\/Fahrbefehle/);
});


test("G30 pre-PAIR read test skips a missing register and continues through remaining BMS and cell registers", async () => {
  const bridge = await read("connect.js");
  const probe = bridge.slice(bridge.indexOf("const makeG30TelemetryAction="), bridge.indexOf("async function runG3PreCommProbe"));
  assert.match(probe, /const timeoutMs=2200/);
  assert.match(probe, /allowTimeout&&\/Keine Antwort auf Register/);
  assert.match(probe, /fahre ohne automatische Wiederholung fort/);
  assert.match(probe, /readU16\(item\.target,item\.index,prePairOnly\)/);
  assert.match(probe, /if\(result\)rows\.push/);
  assert.match(probe, /readU16\(0x22,register,true\)/);
  assert.match(probe, /Nicht beantwortete Register wurden übersprungen/);
  assert.match(bridge, /Nicht beantwortete Register werden einzeln übersprungen/);
});

test("G30 read response matcher ignores late or unrelated register replies", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /value\.source!==target\|\|value\.target!==0x3E\|\|value\.index!==index\|\|value\.data\.length!==length/);
  assert.match(bridge, /verspätete\/abweichende Registerantwort ignoriert/);
});

test("G30 cell voltage card can display partial valid cell results", async () => {
  const bridge = await read("connect.js");
  const card = bridge.slice(bridge.indexOf("const renderG30CellVoltageCard="), bridge.indexOf("const compactDiagnosticReport="));
  assert.match(card, /if\(!valid\.length\)/);
  assert.match(card, /valid\.length\+'\/10/);
  assert.match(card, /Teilwerte/);
});

test("G30 BMS workshop diagnosis stores local measurement history and compares cell spread over time", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /BMS-WERKSTATTDIAGNOSE/);
  assert.match(bridge, /Minimum/);
  assert.match(bridge, /Maximum/);
  assert.match(bridge, /Differenz/);
  assert.match(bridge, /Geringe Abweichung/);
  assert.match(bridge, /Beobachten – Zellen weichen merklich ab/);
  assert.match(bridge, /Deutliche Abweichung – Akku weiter prüfen/);
  assert.match(bridge, /voltworx-g30-bms-history/);
  assert.match(bridge, /saveG30BmsMeasurement/);
  assert.match(bridge, /loadG30BmsHistory/);
  assert.match(bridge, /Änderung zur letzten Messung/);
  assert.match(bridge, /deviceKey/);
  const historyStore = bridge.slice(bridge.indexOf("const g30BmsHistoryDb="), bridge.indexOf("const renderG30CellVoltageCard="));
  assert.doesNotMatch(historyStore, /localStorage|sessionStorage/);
});

test("G30 BMS diagnosis parses SOC and health fields and does not grade incomplete cell sets", async () => {
  const bridge = await read("connect.js");
  assert.ok(bridge.includes("BMS-Akkustand:"));
  assert.ok(bridge.includes("name:\'BMS-Gesundheit (Vorabtest)\'"));
  assert.match(bridge, /valid\.length<10\?'Teilwerte – Bewertung noch nicht belastbar'/);
});

test("G30 BMS diagnosis offers a printable workshop report with cell chart, assessment and measurement history", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /Werkstattbericht \/ PDF/);
  assert.match(bridge, /openG30WorkshopReport/);
  assert.match(bridge, /Zellspannungsdiagramm/);
  assert.match(bridge, /Werkstatt-Hinweis/);
  assert.match(bridge, /Messhistorie/);
  assert.match(bridge, /Drucken \/ als PDF speichern/);
  assert.match(bridge, /Nicht beantwortete Register werden nicht ergänzt/);
});

test("G30 printable report is user-triggered and does not send additional scooter commands", async () => {
  const bridge = await read("connect.js");
  const report = bridge.slice(bridge.indexOf("const openG30WorkshopReport="), bridge.indexOf("const compactDiagnosticReport="));
  assert.match(report, /targetWin\?\.open/);
  assert.doesNotMatch(report, /writeValue|writeChar|PAIR|CMD_READ/);
  assert.match(report, /currentG30BmsHistory/);
});


test("G30 BMS history is isolated by serial number and never falls back to a shared scooter name", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /const serial=String\(g30SerialNumber\|\|'\'\)\.trim\(\)/);
  assert.match(bridge, /const deviceKey=serial\|\|\(device\?\.id\?'BLE:'\+device\.id:'SESSION:'\+Date\.now\(\)\)/);
  assert.match(bridge, /const identityLabel=serial\?'Seriennummer '\+serial/);
  assert.match(bridge, /const measurement=\{deviceKey,serial,identityLabel,deviceName:/);
  assert.doesNotMatch(bridge, /device\?\.id\|\|device\?\.name\|\|'G30-unbekannt'/);
  assert.match(bridge, /safe\(m\.serial\|\|'Nicht ermittelt'\)/);
  assert.match(bridge, /Messverlaufs-Zuordnung:/);
  assert.match(bridge, /device=chosen;g3PreCommLastResponseEvidence=null;resetG3PassiveEnvelope\(\);g3PreCommReport=/);
  assert.match(bridge, /g30SerialNumber='';g30SerialReport='Noch nicht ermittelt/);
  assert.match(bridge, /all\.filter\(x=>x\.deviceKey===deviceKey\)/);
});


test("G3 local PRE_COMM audit matches the documented 5A A5 Nordic-UART reference layout without changing BLE behavior", async () => {
  const bridge = await read("connect.js");
  assert.ok(bridge.includes("referenceNameBlock=new Uint8Array(16)"));
  assert.ok(bridge.includes("referenceKeyMaterial.set(G3_DATA_BASIC,16)"));
  assert.ok(bridge.includes("Referenzpfad: 5A A5 / Nordic-UART"));
  assert.ok(bridge.includes("Referenz-Key: 16-Byte-Nameblock + dataBasic"));
  assert.ok(bridge.includes("Referenz-AES-Eingabe: dataBasic"));
  assert.ok(bridge.includes("kein AUTH-Nachweis und keine BLE-Anfrage"));
  assert.ok(!bridge.includes("Referenzkandidat SHA-1(UTF-8-Name + dataBasic)"));
  const preview = await read("app-v57-preview.html");
  assert.ok(preview.includes("20261229-g3-next-gatt-read01"));
});


test("G3 PRE_COMM decoder rejects short or malformed frames and accepts the reference minimum payload", async () => {
  const bridge = await read("connect.js");
  const decoder = bridge.slice(bridge.indexOf("const decodeG3PreComm="), bridge.indexOf("const formatG3PreCommResponseAudit="));
  assert.match(decoder, /length<30\|\|raw\.length<total/);
  assert.doesNotMatch(decoder, /length!==30|total!==43/);
  assert.match(bridge, /frame\.frameLength>=43/);
  assert.match(bridge, /frame\.payloadLength>=30/);
  assert.match(decoder, /raw\[total-6\]===0x00&&raw\[total-5\]===0x00&&raw\[total-2\]===0x00&&raw\[total-1\]===0x00/);
  assert.match(decoder, /receivedChecksum!==expectedChecksum/);
  assert.match(decoder, /const authParameterLength=16/);
  assert.match(decoder, /const serialBytes=plain\.slice\(23,37\)/);
  assert.match(decoder, /trailerOk/);
  assert.match(bridge, /Rahmenabschluss \/ reservierte Bytes/);
  assert.doesNotMatch(decoder, /length<22|Math\.min\(16/);
});


test("G3 confirmed PRE_COMM finding is persisted and presented as read-only evidence", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /evidenceType:'g3-precomm-readonly-structure-v1'/);
  assert.match(bridge, /g3PreCommSavedAt=String\(record\.savedAt\|\|''\)/);
  assert.match(bridge, /G3 · VERIFIZIERTER READ-ONLY-BEFUND/);
  assert.match(bridge, /PRE_COMM bestätigt · lokal gespeichert/);
  assert.match(bridge, /Keine AUTH-Sitzung, keine Freigabe für Schreibzugriffe/);
  assert.match(bridge, /Auth-Parameter bleiben geschützt/);
});


test("G3 safe GATT inspection reads the standard Battery Service level only when exposed", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /alias:'battery_service',uuid:'0000180f-0000-1000-8000-00805f9b34fb'/);
  assert.match(bridge, /\['00002a19','Akkustand \(Battery Service\)'\]/);
  assert.match(bridge, /item\.id==='00002a19'/);
  assert.match(bridge, /bytes\.length===1&&bytes\[0\]<=100/);
  assert.match(bridge, /Standard Battery Service 180F \/ 2A19/);
  assert.doesNotMatch(bridge.slice(bridge.indexOf("const runG30SafeGattAnalysis="), bridge.indexOf("const render=list")), /writeValue|startNotifications/);
});

test("G3 passive audit explains that an idle zero-RX window cannot start a session", async () => {
  const probe = await read("g3-probe.js");
  assert.match(probe, /0 RX ist im Leerlauf erwartbar/);
  assert.match(probe, /Ein passives Fenster startet keine Session/);
  assert.match(probe, /Battery Service 180F \/ 2A19/);
});

test("G3 read-only register profile records independent MAX G3 VCU reference evidence without enabling live reads", async () => {
  const probe = await read("g3-probe.js");
  assert.match(probe, /Hardwarebestätigtes MAX G3-VCU-Profil/);
  assert.match(probe, /G3-Referenz bestätigt/);
  assert.match(probe, /VCU-Board 0x16/);
  assert.ok(probe.includes("REFERENZSTATUS: Nur Register 0x55 (Akkustand) ist für diesen G3-VCU-Leseweg freigegeben. 0x45 ist als Spannungsquelle widerlegt."));
  assert.match(probe, /keine Live-Abfrage/);
  assert.match(probe, /Keine Anfrage erstellt oder gesendet/);
  const localAudit = probe.slice(probe.indexOf("readAuditButton.addEventListener"), probe.indexOf("const readSafety="));
  assert.doesNotMatch(localAudit, /writeValue|startNotifications|CMD_READ.*send|writeChar/);
});


test("G3 register response decoder validates little-endian formats and synthetic samples without BLE access", async () => {
  const probe = await read("g3-probe.js");
  assert.doesNotMatch(probe, /const decodeG3Register=/);
  assert.match(probe, /const ackPayloadButton=doc\.createElement\('button'\)/);
  assert.match(probe, /new Uint8Array\(\[0xD2,0x04,0,0\]\)/);
  assert.match(probe, /Akkustand außerhalb 0–100 %/);
  assert.match(probe, /falsches Zielboard/);
  assert.match(probe, /falsche Datenlänge/);
  assert.match(probe, /Synthetische normalisierte Nutzdaten/);
  const decoder = probe.slice(probe.indexOf("const ackPayloadButton="), probe.indexOf("const readSafety="));
  assert.doesNotMatch(decoder, /writeValue|startNotifications|getCharacteristic|sendCommand/);
});

test("G3 no-key diagnostics only read public standard GATT characteristics", async () => {
  const bridge = await read("connect.js");
  const panelStart = bridge.indexOf("const g3NoKeyPanel=");
  const panelEnd = bridge.indexOf("const passiveButton=", panelStart);
  assert.ok(panelStart >= 0 && panelEnd > panelStart);
  const panel = bridge.slice(panelStart, panelEnd);
  assert.match(panel, /vwG3NoKeyReadOnlyPanel/);
  assert.match(panel, /G3 OHNE CODE PRÜFEN · NUR LESEN/);
  assert.match(panel, /runG30SafeGattAnalysis\(list,g3NoKeyButton,g3NoKeyResult\)/);
  assert.doesNotMatch(panel, /vwG3AppPairingKey|CMD_SET_PWD|sendRequest|writeValue/);
  assert.match(bridge, /const allowed=new Map\(/);
  assert.match(bridge, /00002a19/);
});


test("Firmware & Unlock entry is visible in VOLT WORX turquoise accent and clearly disabled", async () => {
  const preview = await read("app-v57-preview.html");
  assert.match(preview, /vwFirmwareUnlockEntry/);
  assert.match(preview, /FIRMWARE &amp; UNLOCK/);
  assert.match(preview, /#39dce5/);
  assert.match(preview, /noch nicht freigegeben/i);
  assert.match(preview, /keine BLE-Schreibbefehle, Unlock-Vorgänge oder Flash-Aktionen/);
});

test("G3 transport metadata audit enumerates GATT capabilities without reading values, subscribing or writing", async () => {
  const probe = await read("g3-probe.js");
  const audit = probe.slice(probe.indexOf("const transportAudit="), probe.indexOf("if(exportPanel){"));
  assert.match(audit, /server\.getPrimaryServices\(\)/);
  assert.match(audit, /service\.getCharacteristics\(\)/);
  assert.match(audit, /p\.writeWithoutResponse/);
  assert.match(audit, /MTU \/ maximale ATT-Nutzlast/);
  assert.match(audit, /Keine Characteristic-Werte gelesen/);
  assert.doesNotMatch(audit, /readValue\(|writeValue\(|startNotifications\(|CMD_READ|0x5D/);
  const preview = await read("app-v57-preview.html");
  assert.ok(preview.includes("20261228-g3-read-ack-payload01"));
  const probeVersions = preview.split("g3-probe.js?v=").slice(1).map(part => part.split('"')[0]);
  assert.equal(probeVersions.length, 2);
  assert.ok(probeVersions.every(version => version === "20261229-g3-next-gatt-read01"));
});

test("G3 passive envelope reports the actual A5/B5 header and masks trailer bytes", async () => {
  const bridge = await read("connect.js");
  assert.match(bridge, /header:frame\.header/);
  assert.match(bridge, /trailer:'6 Byte \(Inhalt maskiert\)'/);
  assert.doesNotMatch(bridge, /trailerHex:Array\.from\(frame\.bytes\.slice\(-4\)/);
  assert.match(bridge, /5A-A5\/B5-Kandidaten/);
  assert.match(bridge, /incoming\[i\+1\]===0xB5/);
});
