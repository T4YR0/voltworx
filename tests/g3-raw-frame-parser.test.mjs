import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createParser, OVERHEAD, validateObservedPreComm } = require("../g3-raw-frame-parser.js");

const frame = (payload) => {
  const bytes = new Uint8Array(OVERHEAD + payload.length);
  bytes.set([0x5A, 0xA5, payload.length], 0);
  bytes.set(payload, 3);
  return bytes;
};

test("G3 parser reassembles a frame split across notifications", () => {
  const parser = createParser();
  const input = frame([1, 2, 3, 4, 5]);
  const first = parser.push(input.slice(0, 7));
  assert.equal(first.frames.length, 0);
  assert.equal(first.pendingBytes, 7);
  const second = parser.push(input.slice(7));
  assert.equal(second.frames.length, 1);
  assert.equal(second.frames[0].totalLength, input.length);
  assert.equal(second.frames[0].overheadLength, 13);
  assert.deepEqual(second.frames[0].bytes, input);
  assert.equal(second.pendingBytes, 0);
});

test("G3 parser extracts multiple frames from one notification", () => {
  const parser = createParser();
  const a = frame([0x10]);
  const b = frame([0x20, 0x21]);
  const both = new Uint8Array(a.length + b.length);
  both.set(a); both.set(b, a.length);
  const result = parser.push(both);
  assert.equal(result.frames.length, 2);
  assert.deepEqual(result.frames[0].bytes, a);
  assert.deepEqual(result.frames[1].bytes, b);
  const gen3 = frame([0x30]); gen3[1] = 0xB5;
  const gen3Result = createParser().push(gen3);
  assert.equal(gen3Result.frames[0].header, "5A B5");
  assert.equal(gen3Result.frames[0].generation, "Gen3");
});

test("G3 parser skips unrelated bytes and resynchronizes at the next header", () => {
  const parser = createParser();
  const valid = frame([0x33]);
  const input = new Uint8Array(3 + valid.length);
  input.set([0x00, 0x7F, 0x11]);
  input.set(valid, 3);
  const result = parser.push(input);
  assert.equal(result.frames.length, 1);
  assert.equal(result.discardedBytes, 3);
});

test("G3 parser retains a trailing partial header byte", () => {
  const parser = createParser();
  const first = parser.push(new Uint8Array([0x01, 0x5A]));
  assert.equal(first.pendingBytes, 1);
  const second = parser.push(new Uint8Array([0xA5, 0x00]));
  assert.equal(second.pendingBytes, 3);
  assert.equal(second.frames.length, 0);
});

test("G3 parser rejects oversized payload declarations and recovers", () => {
  const parser = createParser({ maxPayloadLength: 20 });
  const valid = frame([0x44]);
  const input = new Uint8Array([0x5A, 0xA5, 0xF0, 0x00, 0x5A, 0xA5, 0x01, ...valid.slice(3)]);
  const result = parser.push(input);
  assert.equal(result.invalidFrames, 1);
  assert.equal(result.frames.length, 1);
  assert.equal(result.frames[0].payloadLength, 1);
});

test("G3 parser rejects non-byte input", () => {
  const parser = createParser();
  assert.throws(() => parser.push([0x5A, 0xA5]), /Uint8Array/);
});

test("G3 parser does not claim checksum or decryption validation", () => {
  const result = createParser().push(frame([0x01]));
  assert.equal(result.frames.length, 1);
  assert.equal("checksumValid" in result.frames[0], false);
  assert.equal("decrypted" in result.frames[0], false);
});

test("real G3 PRE_COMM report metadata matches the observed 43-byte Legacy UART profile", () => {
  const result = validateObservedPreComm({
    serial: "1CGBF2524C1093",
    header: "5A A5",
    channel: "6E400003-B5A3-F393-E0A9-E50E24DCCA9E",
    totalLength: 43,
    payloadLength: 30,
    sourceBoard: 0x04,
    checksumStatus: "OK"
  });
  assert.equal(result.valid, true);
  assert.equal(result.overheadLength, 13);
  assert.equal(result.scope.includes("keine Rohdaten"), true);
  assert.equal("rawBytes" in result, false);
});

test("observed G3 PRE_COMM metadata validator rejects a wrong channel or length", () => {
  const result = validateObservedPreComm({
    serial: "1CGBF2524C1093",
    header: "5A A5",
    channel: "6E400006-0000-0000-006E-696E65626F74",
    totalLength: 42,
    payloadLength: 30,
    sourceBoard: 0x04,
    checksumStatus: "OK"
  });
  assert.equal(result.valid, false);
  assert.deepEqual([...result.mismatches].sort(), ["channel", "totalLength"]);
});
