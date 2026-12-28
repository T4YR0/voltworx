'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeAck } = require('../g3-read-ack-decoder.js');

const ack = (register, data, overrides = {}) => ({
  responseType: 0x04, board: 0x16, register, data: new Uint8Array(data), ...overrides
});

test('decodes all four documented G3 VCU register payloads', () => {
  assert.deepEqual(
    [decodeAck(ack(0x55,[75,0])), decodeAck(ack(0x62,[0xD2,0x04,0,0])),
     decodeAck(ack(0x5F,[0x2C,0x01])), decodeAck(ack(0x6B,[0xF6,0]))]
      .map(x => [x.name,x.raw,x.value,x.unit]),
    [['Akkustand',75,75,'%'],['Gesamtkilometer',1234,123.4,'km'],
     ['Restreichweite',300,3,'km'],['VCU-Temperatur',246,24.6,'°C']]
  );
});

test('rejects a response type other than CMD_READ_ACK', () => {
  assert.throws(() => decodeAck(ack(0x55,[75,0],{responseType:0x03})), {code:'WRONG_RESPONSE_TYPE'});
});
test('rejects a board other than G3 VCU 0x16', () => {
  assert.throws(() => decodeAck(ack(0x55,[75,0],{board:0x04})), {code:'WRONG_BOARD'});
});
test('rejects unknown registers', () => {
  assert.throws(() => decodeAck(ack(0x44,[0,0])), {code:'UNKNOWN_REGISTER'});
});
test('rejects short and long payloads', () => {
  assert.throws(() => decodeAck(ack(0x55,[75])), {code:'INVALID_LENGTH'});
  assert.throws(() => decodeAck(ack(0x62,[1,0,0,0,0])), {code:'INVALID_LENGTH'});
});
test('rejects SOC values above 100 percent', () => {
  assert.throws(() => decodeAck(ack(0x55,[101,0])), {code:'OUT_OF_RANGE'});
});
test('rejects non-byte payloads', () => {
  assert.throws(() => decodeAck({...ack(0x55,[75,0]),data:[75,0]}), {code:'INVALID_DATA'});
});
