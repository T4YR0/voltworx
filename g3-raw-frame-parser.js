/* VOLT WORX · Ninebot G3 raw Encryption2 envelope parser
 *
 * Stream framing only: 5A A5 / 5A B5, one-byte length, 13-byte envelope overhead.
 * No checksum/MAC verification, decryption, authentication, key handling or transmission.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.VWG3RawFrameParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const HEADER_A = 0x5A;
  const VALID_SYNC2 = Object.freeze([0xA5, 0xB5]);
  const OVERHEAD = 13;
  const DEFAULT_MAX_PAYLOAD = 240;
  const DEFAULT_MAX_BUFFER = 4096;

  // Validates a metadata-only observation. It intentionally accepts no raw
  // payload, auth parameters, keys, or password material.
  function validateObservedPreComm(observation) {
    if (!observation || typeof observation !== 'object') {
      return Object.freeze({ valid: false, reason: 'Beobachtung fehlt.' });
    }
    const expected = {
      header: '5A A5',
      channel: '6E400003-B5A3-F393-E0A9-E50E24DCCA9E',
      totalLength: 43,
      payloadLength: 30,
      sourceBoard: 0x04,
      checksumStatus: 'OK'
    };
    const mismatches = Object.keys(expected).filter((key) => observation[key] !== expected[key]);
    const identityOk = typeof observation.serial === 'string'
      && /^[A-Z0-9]{10,20}$/.test(observation.serial);
    if (!identityOk) mismatches.push('serial');
    return Object.freeze({
      valid: mismatches.length === 0,
      reason: mismatches.length ? 'Beobachtung weicht vom bestätigten PRE_COMM-Profil ab.' : 'Metadaten stimmen mit dem bestätigten G3-PRE_COMM-Profil überein.',
      mismatches: Object.freeze(mismatches),
      totalLength: observation.totalLength,
      payloadLength: observation.payloadLength,
      overheadLength: observation.totalLength - observation.payloadLength,
      header: observation.header,
      channel: observation.channel,
      sourceBoard: observation.sourceBoard,
      checksumStatus: observation.checksumStatus,
      serial: identityOk ? observation.serial : null,
      scope: 'Metadatenabgleich; keine Rohdaten-, MAC-, Entschlüsselungs- oder AUTH-Prüfung.'
    });
  }

  function createParser(options = {}) {
    const maxPayloadLength = Number.isInteger(options.maxPayloadLength)
      ? Math.min(255, Math.max(0, options.maxPayloadLength))
      : DEFAULT_MAX_PAYLOAD;
    const maxBufferLength = Number.isInteger(options.maxBufferLength)
      ? Math.max(OVERHEAD + maxPayloadLength, options.maxBufferLength)
      : DEFAULT_MAX_BUFFER;
    let buffer = new Uint8Array(0);
    let totalFrames = 0;
    let invalidFrames = 0;
    let discardedBytes = 0;

    function push(input) {
      if (!(input instanceof Uint8Array)) throw new TypeError('G3-RX-Eingabe muss ein Uint8Array sein.');
      const joined = new Uint8Array(buffer.length + input.length);
      joined.set(buffer);
      joined.set(input, buffer.length);
      buffer = joined;
      const frames = [];
      let guard = 0;

      while (buffer.length >= 2 && guard++ < 512) {
        let offset = -1;
        for (let i = 0; i < buffer.length - 1; i++) {
          if (buffer[i] === HEADER_A && VALID_SYNC2.includes(buffer[i + 1])) { offset = i; break; }
        }
        if (offset < 0) {
          const keep = buffer[buffer.length - 1] === HEADER_A ? 1 : 0;
          discardedBytes += buffer.length - keep;
          buffer = keep ? buffer.slice(-1) : new Uint8Array(0);
          break;
        }
        if (offset > 0) { discardedBytes += offset; buffer = buffer.slice(offset); }
        if (buffer.length < 3) break;
        const payloadLength = buffer[2];
        if (payloadLength > maxPayloadLength) {
          invalidFrames++;
          discardedBytes += 2;
          buffer = buffer.slice(2);
          continue;
        }
        const totalLength = OVERHEAD + payloadLength;
        if (buffer.length < totalLength) break;
        const bytes = buffer.slice(0, totalLength);
        frames.push(Object.freeze({
          header: '5A ' + buffer[1].toString(16).padStart(2, '0').toUpperCase(),
          generation: buffer[1] === 0xB5 ? 'Gen3' : 'Gen2',
          payloadLength,
          totalLength,
          overheadLength: OVERHEAD,
          bytes
        }));
        totalFrames++;
        buffer = buffer.slice(totalLength);
      }
      if (buffer.length > maxBufferLength) {
        const keep = buffer.slice(-maxBufferLength);
        discardedBytes += buffer.length - keep.length;
        buffer = keep;
      }
      return Object.freeze({ frames: Object.freeze(frames), totalFrames, invalidFrames, discardedBytes, pendingBytes: buffer.length });
    }

    function reset() {
      buffer = new Uint8Array(0);
      totalFrames = 0;
      invalidFrames = 0;
      discardedBytes = 0;
    }
    return Object.freeze({
      push, reset,
      getState: () => Object.freeze({ totalFrames, invalidFrames, discardedBytes, pendingBytes: buffer.length })
    });
  }

  return Object.freeze({
    HEADER_A, VALID_SYNC2, OVERHEAD, DEFAULT_MAX_PAYLOAD,
    createParser, validateObservedPreComm
  });
});
