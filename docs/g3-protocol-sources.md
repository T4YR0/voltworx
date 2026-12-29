# VOLT WORX · Ninebot G3 protocol source notes

Stand: 29.12.2026

## Hardware-backed reference

- [BobMcGlobus/ha-ninebot](https://github.com/BobMcGlobus/ha-ninebot) documents MAX G3 / G3 Plus Encryption2 sensor reads as confirmed on two scooters.
- Its G3 path uses the Ninebot custom service `6e400001-0000-0000-006e-696e65626f74`, TX `0002`, RX `0004`, handshake board `0x04`, and VCU data board `0x16`.
- Its VCU register table lists candidate values including battery `0x55`, total mileage `0x62`, remaining range `0x5F`, ride mode `0x5A`, awake time `0x64`, riding time `0x66`, and temperature `0x6B`. However, [issue #5](https://github.com/BobMcGlobus/ha-ninebot/issues/5) explicitly says only battery `0x55` and pack voltage `0x45` are verified and shipped for the G3 VCU; the rest of the sweep is not yet confirmed.
- A G3 already paired to the Segway app needs its existing pairing password. The reference describes the value as `SERIAL_decrypt`, 32 hexadecimal characters. VOLT WORX accepts it only as a user-entered runtime value; it is not saved, logged, or exported.

## Independent protocol references

- [segMod README](https://github.com/MacintoshKeyboardHacking/segMod) and [segMod wiki architecture](https://github-wiki-see.page/m/MacintoshKeyboardHacking/segMod/wiki/Architecture) describe the X3 ECU layout, BLE/UART relationship, and the Ninebot UART transport. The wiki explicitly calls itself incomplete and potentially inaccurate; use it as architecture context, not as proof of a complete G3 auth flow. The repository README states MIT licensing.
- [Segway-Ninebot BLE protocol documentation](https://nootnooot.codeberg.page/segway-ninebot-ble/) documents AES-128 CTR-like encryption and CBC-MAC. Its 2026-04-04 changelog cites decompilation of the official app and explicitly corrects the BLE header to `5A A5` for Protocol 2, Encryption2 and Encryption3; `5A B5` is reserved for Wi-Fi v2.
- The hardware-tested `ha-ninebot` G3 integration is valuable for its real-device register map and existing-app-password flow, but its source labels a Gen3 BLE path `5A B5`. That conflicts with the official-app decompilation above. VOLT WORX therefore uses `5A A5` for BLE and does not send the conflicting B5 candidate. The legacy Nordic-UART PRE_COMM result is kept separate from the encrypted G3 custom-service session. AUTH is accepted only after the actual response MAC and counter validate.

## VOLT WORX safety boundary

- Gen3 PRE_COMM may be sent over the Ninebot custom service using the BLE `5A A5` frame marker to obtain the challenge.
- AUTH uses only the existing user-supplied pairing password.
- After AUTH, only the two verified VCU READ registers may be requested: battery `0x55` (U16, %) and pack voltage `0x45` (U16 little-endian, ÷100 V). Other register candidates remain blocked until independently verified.
- No SET_PWD, PAIR, configuration writes, firmware operations, or drive commands are exposed.
- Pairing password, challenge, derived session key, and raw handshake payloads are never written to diagnostic logs or exports. The session clears key material when closed.
- The GATT standard Battery Service is still treated separately; it is not assumed to be available merely because the scooter is connected.

## Code reuse

No third-party source files are copied into VOLT WORX in this change. The implementation uses the existing VOLT WORX crypto core and independently authored transport/UI code, with the references above used for protocol validation and register selection.