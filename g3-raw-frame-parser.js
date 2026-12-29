/* VOLT WORX · Ninebot G3 raw 5A A5 envelope parser
 *
 * Observed Encryption2 envelope layouts: 5A A5 (Gen2) and 5A B5 (Gen3),
 * one-byte payload length, then a 10-byte envelope overhead (13 bytes total plus payload). The parser only
 * performs stream framing and reassembly. It deliberately does not claim
 * checksum verification, decrypt, authenticate, or transmit anything.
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
      if (!(input instanceof Uint8Array)) {
        throw new TypeError('G3-RX-Eingabe muss ein Uint8Array sein.');
      }
      const joined = new Uint8Array(buffer.length + input.length);
      joined.set(buffer);
      joined.set(input, buffer.length);
      buffer = joined;
      const frames = [];
      let guard = 0;

      while (buffer.length >= 2 && guard++ < 512) {
        let offset = -1;
        for (let i = 0; i < buffer.length - 1; i++) {
          if (buffer[i] === HEADER_A && VALID_SYNC2.includes(buffer[i + 1])) {
            offset = i;
            break;
          }
        }

        if (offset < 0) {
          const keep = buffer[buffer.length - 1] === HEADER_A ? 1 : 0;
          discardedBytes += buffer.length - keep;
          buffer = keep ? buffer.slice(-1) : new Uint8Array(0);
          break;
        }

        if (offset > 0) {
          discardedBytes += offset;
          buffer = buffer.slice(offset);
        }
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

      return Object.freeze({
        frames: Object.freeze(frames),
        totalFrames,
        invalidFrames,
        discardedBytes,
        pendingBytes: buffer.length
      });
    }

    function reset() {
      buffer = new Uint8Array(0);
      totalFrames = 0;
      invalidFrames = 0;
      discardedBytes = 0;
    }

    return Object.freeze({
      push,
      reset,
      getState: () => Object.freeze({
        totalFrames,
        invalidFrames,
        discardedBytes,
        pendingBytes: buffer.length
      })
    });
  }

  return Object.freeze({
    HEADER_A,
    VALID_SYNC2,
    OVERHEAD,
    DEFAULT_MAX_PAYLOAD,
    createParser
  });
});
