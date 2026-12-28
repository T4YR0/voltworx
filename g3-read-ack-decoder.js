/* VOLT WORX · MAX G3 CMD_READ_ACK payload decoder
 *
 * Decodes only an already separated/decrypted ACK payload. This module does
 * NOT parse the raw BLE frame, verify transport checksum, decrypt data, create
 * a session, or send commands. Those steps must be independently validated.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.VWG3ReadAckDecoder = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ACK_TYPE = 0x04;
  const VCU_BOARD = 0x16;
  const REGISTERS = Object.freeze({
    0x55: Object.freeze({ name: 'Akkustand', length: 2, unit: '%', scale: 1 }),
    0x62: Object.freeze({ name: 'Gesamtkilometer', length: 4, unit: 'km', scale: 0.1 }),
    0x5F: Object.freeze({ name: 'Restreichweite', length: 2, unit: 'km', scale: 0.01 }),
    0x6B: Object.freeze({ name: 'VCU-Temperatur', length: 2, unit: '°C', scale: 0.1 })
  });

  function fail(code, message) {
    const error = new Error(message);
    error.code = code;
    throw error;
  }

  function decodeAck(record) {
    if (!record || typeof record !== 'object') fail('INVALID_RECORD', 'ACK-Datensatz fehlt.');
    if (record.responseType !== ACK_TYPE) fail('WRONG_RESPONSE_TYPE', 'Antworttyp ist nicht CMD_READ_ACK (0x04).');
    if (record.board !== VCU_BOARD) fail('WRONG_BOARD', 'Antwort gehört nicht zum G3-VCU-Zielboard 0x16.');
    if (!Number.isInteger(record.register)) fail('INVALID_REGISTER', 'Registeradresse fehlt oder ist ungültig.');

    const profile = REGISTERS[record.register];
    if (!profile) fail('UNKNOWN_REGISTER', 'Register 0x' + record.register.toString(16).toUpperCase() + ' ist nicht freigegeben.');

    const bytes = record.data;
    if (!(bytes instanceof Uint8Array)) fail('INVALID_DATA', 'Nutzdaten müssen als Uint8Array vorliegen.');
    if (bytes.length !== profile.length) {
      fail('INVALID_LENGTH', profile.name + ': erwartet ' + profile.length + ' Byte, erhalten ' + bytes.length + '.');
    }

    let raw = 0;
    for (let i = 0; i < bytes.length; i++) raw += bytes[i] * Math.pow(256, i);
    if (record.register === 0x55 && raw > 100) {
      fail('OUT_OF_RANGE', 'Akkustand außerhalb des gültigen Prozentbereichs.');
    }

    return Object.freeze({
      name: profile.name,
      board: VCU_BOARD,
      register: record.register,
      raw,
      value: raw * profile.scale,
      unit: profile.unit,
      byteLength: bytes.length,
      status: 'PAYLOAD_OK'
    });
  }

  return Object.freeze({ ACK_TYPE, VCU_BOARD, REGISTERS, decodeAck });
});
