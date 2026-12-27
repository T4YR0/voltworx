/* VOLT WORX · XiaoDash passive protocol capture panel.
 * No pairing, credentials, register writes, or scooter controls. The dedicated G3 Encryption2 PRE_COMM check is implemented in connect.js.
 * TX writes are captured by connect.js; RX notifications are recorded there too.
 */
(() => {
  function mount({doc}) {
    if (!doc) return;
    const root=doc.getElementById('vwConnectDeviceInfo');
    if (!root || doc.getElementById('vwXiaoDashCaptureInfo')) return;
    const panel=doc.createElement('section');
    panel.id='vwXiaoDashCaptureInfo';
    panel.style.cssText='margin-top:12px;padding:12px;border:1px solid #39dce5;border-radius:12px';
    panel.innerHTML='<b>XiaoDash-Protokollanalyse · passiver Mitschnitt</b><p style="font-size:11px;color:#a9bdc4;margin:6px 0 0">Der G3-PRE_COMM-Test ist separat im Bereich „Ninebot G3 · Encryption2 / Gen3“ verfügbar. Dieser Mitschnittbereich selbst sendet nichts und startet keine Kopplung. VOLT WORX zeichnet empfangene BLE-Notify-Daten (RX) und tatsächlich ausgeführte Schreibvorgänge (TX) auf.</p><p style="font-size:11px;color:#39dce5;margin:7px 0 0">Für verwertbare XiaoDash-Telemetrie muss eine echte Kommunikation zwischen XiaoDash und dem Roller mitgeschnitten werden.</p>';
    root.appendChild(panel);
  }
  function bind(){
    const frame=document.getElementById('app');
    try { const doc=frame?.contentDocument; if(doc) mount({doc}); } catch(_) {}
  }
  window.VWG3Probe={mount};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind);else bind();
  const frame=document.getElementById('app');if(frame)frame.addEventListener('load',()=>setTimeout(bind,100));
})();
