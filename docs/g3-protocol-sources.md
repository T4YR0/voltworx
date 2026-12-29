# VOLT WORX · Ninebot G3 protocol source notes

Stand: 29.12.2026

## Hardware-backed protocol reference

- [BobMcGlobus/ha-ninebot](https://github.com/BobMcGlobus/ha-ninebot) documents a working Max G3 Encryption2 client, confirmed on real G3 hardware.
- Its Gen3 path uses the Ninebot Custom GATT service `6e400001-0000-0000-006e-696e65626f74`, TX `0002`, RX `0004`, handshake board `0x04`, and VCU data board `0x16`.
- The reference labels the Gen3 Custom-BLE frame marker `5A B5`; the legacy Nordic-UART / Gen2 path uses `5A A5`. VOLT WORX previously mixed these profiles by sending `5A A5` to the Gen3 Custom service. This is corrected in the new branch. The marker alone does not identify a transport; the GATT service and characteristic do.
- The reference requires the existing app pairing password (`SERIAL_decrypt`, 32 hex characters) when a scooter is already paired to the official Segway app. VOLT WORX accepts it only as a runtime user input. It is not stored, logged, exported, or extracted from private app storage.

## Verified G3 VCU register scope

- VCU board: `0x16`.
- Battery percentage: register `0x55`, U16 little-endian, percent. The reference reports it matching the scooter's display and later independent G3 confirmation.
- Register `0x45` is **not** pack voltage. The initial plausible-looking value was withdrawn after controlled discharge and charge tests showed it unchanged while the real pack voltage moved. Registers `0x43`–`0x48` were static in those tests. The reference author states pack voltage is still unknown and likely belongs to the separate BMS board (`0x22`), which has not been validated by VOLT WORX.
- Therefore the current VOLT WORX read allowlist contains **only** `0x55`. No voltage, mileage, range, mode, time, or temperature reads are enabled until the exact board, register, length, scaling, and real-device ground truth are independently confirmed.

## Encryption and handshake

- Encryption2 uses AES-128 in a custom CTR-like mode with CBC-MAC authentication. Key derivation and nonce/counter handling are implemented locally in `g3-encryption2.js`.
- Gen3 PRE_COMM uses the GATT device name/serial as the non-session key input and obtains a 16-byte authentication parameter. PRE_COMM is not authentication.
- AUTH uses the existing user-supplied 16-byte pairing password plus the PRE_COMM parameter. A session is accepted only after the actual AUTH reply's board, command, index, counter, and MAC validate.
- The user's earlier real-device PRE_COMM result was observed on the **legacy Nordic-UART** TX/RX path (`5A A5`, TX `0002`, RX `0003`). It does not prove that the separate Gen3 Custom-BLE PRE_COMM path (`5A B5`, TX `0002`, RX `0004`) works on that scooter. The latter still needs a single hardware verification.
- The public [segMod project](https://github.com/MacintoshKeyboardHacking/segMod) is useful X3-series architecture context, but its README says development was performed on GT3 Pro/F3 and that G3 applicability is intended; it is not treated as proof of G3 BLE AUTH or register values.
- Some protocol notes describe `5A B5` in a Wi-Fi-v2 context. The hardware-tested HA integration independently uses the same marker for Gen3 Custom-BLE. VOLT WORX therefore scopes the marker by the Ninebot Custom GATT service rather than claiming that `5A B5` globally identifies BLE or Wi-Fi.

## VOLT WORX safety boundary

- No `SET_PWD`, `PAIR`, password enrollment, configuration writes, firmware operations, or drive commands are exposed.
- Only the verified battery percentage read (`VCU 0x16 / register 0x55 / 2 bytes`) is currently permitted after authenticated session validation.
- Pairing password, challenge, derived session key, and raw handshake payloads are never written to diagnostic logs or exports. Session key material is cleared when the session closes.
- A missing password is a hard stop for AUTH on a scooter already paired to the official app. The software does not guess, derive, extract, or bypass it.

## Code reuse

No third-party source files are copied into VOLT WORX in this change. The references above are used to correct the protocol profile and narrow the read allowlist; transport and UI code remain independently authored.
