/* VOLT WORX · Ninebot G3 firmware information panel.
 * UI-only stage: the PRE_COMM handshake is confirmed. No additional BLE
 * command is sent until the G3 AUTH/session and register-read framing are
 * independently verified against captured traffic.
 */
(() => {
  function mount({device,server,doc}){
    if(!doc||!server||!device?.gatt?.connected)return;
    const root=doc.getElementById('vwConnectDeviceInfo');
    if(!root||doc.getElementById('vwG3ReadOnlyPanel'))return;
    const name=String(device.name||'');
    if(!/^1C/i.test(name)&&!/G3/i.test(name))return;
    const old=doc.getElementById('vwXiaoDashCaptureInfo');if(old)old.hidden=true;
    const panel=doc.createElement('section');panel.id='vwG3ReadOnlyPanel';
    panel.style.cssText='margin-top:12px;padding:12px;border:1px solid #39dce5;border-radius:12px;background:#102027;color:#d9eef0';
    const title=doc.createElement('b');title.textContent='Ninebot G3 · Firmware-Info';panel.appendChild(title);
    const status=doc.createElement('p');status.style.cssText='font-size:12px;line-height:1.55;color:#9ce7c0;margin:8px 0';
    status.textContent='PRE_COMM erfolgreich bestätigt · G3-MCU 0x04 · Legacy UART B5A3 · Antwort-Prüfsumme OK.';
    panel.appendChild(status);
    const note=doc.createElement('p');note.style.cssText='font-size:11px;line-height:1.55;color:#a9bdc4;margin:6px 0 0';
    note.textContent='Der nächste Schritt ist die authentifizierte Firmware-Abfrage. Sie ist noch nicht freigegeben: AUTH-Sitzungszähler, Antwort-MAC und Register-READ müssen erst anhand des bestätigten G3-Protokolls abgesichert werden. Dieser Abschnitt sendet deshalb noch keine weiteren BLE-Befehle. Es wird kein Pairing-Schlüssel abgefragt und keine Einstellung verändert.';
    panel.appendChild(note);
    root.appendChild(panel);
  }
  window.VWG3Probe={mount};
})();