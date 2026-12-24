/* VOLT WORX shared browser BLE diagnostics. Read-only: no pairing or control writes. */
(() => {
  let device = null, server = null, active = [], busy = false;
  const frame = document.getElementById('app');
  let doc = document;
  const bind = () => { try { const d=frame?.contentDocument; if(d){doc=d;return true;} } catch(_){} return false; };
  const el = id => { bind(); return doc.getElementById(id) || document.getElementById(id); };
  const uuids = {
    ninebot:'6e400001-0000-0000-006e-696e65626f74',
    nordic:'6e400001-b5a3-f393-e0a9-e50e24dcca9e',
    access:'00001800-0000-1000-8000-00805f9b34fb',
    info:'0000180a-0000-1000-8000-00805f9b34fb',
    battery:'0000180f-0000-1000-8000-00805f9b34fb'
  };
  const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const status = (s,color='#f0d18a') => {const n=el('connectStatus');if(n){n.textContent=s;n.style.color=color;}};
  const hint = s => {const n=el('connectHint');if(n)n.textContent=s;};
  const connected = yes => {const b=el('connectDisconnectButton');if(b){b.disabled=!yes;b.style.opacity=yes?'1':'.55';}};
  const hex = v => Array.from(new Uint8Array(v.buffer||v)).map(x=>x.toString(16).padStart(2,'0')).join(' ').toUpperCase();
  const log = (label,value) => {
    const root=el('connectDeviceInfo'); if(!root)return;
    let box=root.querySelector('[data-vw-live]');
    if(!box){box=document.createElement('div');box.className='card';box.dataset.vwLive='1';box.innerHTML='<h3>Live-Kommunikation</h3><div data-vw-events></div>';root.appendChild(box);}
    const list=box.querySelector('[data-vw-events]'), row=document.createElement('p');
    row.style.cssText='font-size:11px;overflow-wrap:anywhere;border-top:1px solid var(--line);padding-top:7px;margin:7px 0';
    row.textContent=new Date().toLocaleTimeString()+' · '+label+': '+value;
    list.prepend(row); while(list.children.length>12)list.lastChild.remove();
  };
  const render = services => {
    const root=el('connectDeviceInfo');if(!root)return;
    root.innerHTML='<div class="card"><h3>Erkannte BLE-Dienste</h3><p style="font-size:12px;color:var(--muted)">VOLT WORX liest jetzt verfügbare Standarddaten und hört auf Geräteantworten. Es werden keine Einstellungen verändert.</p>'+
      services.map(s=>'<div style="padding:9px 0;border-top:1px solid var(--line)"><b style="font-size:12px;overflow-wrap:anywhere">'+esc(s.uuid)+'</b>'+
      (s.characteristics||[]).map(c=>'<div style="font-size:11px;color:var(--muted);margin:7px 0 0 10px;overflow-wrap:anywhere">↳ '+esc(c.uuid)+' · '+esc(Object.entries(c.properties||{}).filter(([,v])=>v).map(([k])=>k).join(', ')||'Eigenschaften unbekannt')+'</div>').join('')+'</div>').join('')+'</div>';
  };
  const readWeb = async (svc, ch, label) => { try {const v=await ch.readValue();log(label,hex(v)); if(label==='Akku'&&v.byteLength)log('Akkustand',v.getUint8(0)+' %');}catch(e){log(label,'Lesen nicht möglich: '+(e.message||e));} };
  async function connect() {
    if(busy)return; busy=true;
    const b=el('connectScanButton');if(b){b.disabled=true;b.textContent='Bluetooth wird geöffnet …';}
    try {
      if(!navigator.bluetooth?.requestDevice)throw new Error('Bluefy stellt Web Bluetooth hier nicht bereit.');
      const root=el('connectDeviceInfo');if(root)root.innerHTML='';
      status('Bluetooth-Geräteauswahl wird geöffnet …');
      device=await navigator.bluetooth.requestDevice({acceptAllDevices:true,optionalServices:Object.values(uuids)});
      status('Verbinde mit '+(device.name||'Scooter')+' …');
      server=await device.gatt.connect();
      const services=await server.getPrimaryServices(), found=[];
      active=[];
      for(const svc of services){
        const chars=await svc.getCharacteristics();
        found.push({uuid:svc.uuid,characteristics:chars.map(c=>({uuid:c.uuid,properties:c.properties}))});
        for(const ch of chars){
          if(ch.properties.notify||ch.properties.indicate){
            try { await ch.startNotifications(); const fn=e=>log('Antwort '+ch.uuid,hex(e.target.value)); ch.addEventListener('characteristicvaluechanged',fn); active.push({ch,fn}); log('Benachrichtigungen aktiv',ch.uuid); }
            catch(e){log('Notify '+ch.uuid,'nicht verfügbar: '+(e.message||e));}
          }
          if(ch.properties.read && (svc.uuid===uuids.info||svc.uuid===uuids.battery||ch.uuid==='00002a19-0000-1000-8000-00805f9b34fb')){
            const label=ch.uuid==='00002a19-0000-1000-8000-00805f9b34fb'?'Akku':ch.uuid;
            await readWeb(svc,ch,label);
          }
        }
      }
      render(found);connected(true);status('Verbunden – Datenkanal geöffnet','#7fe0a2');
      hint('BLE-Verbindung steht. Standardwerte werden gelesen und Geräteantworten abgehört. Für Ninebot-Fahrzeugwerte fehlt ggf. noch die passende Protokoll-Authentifizierung.');
      device.addEventListener('gattserverdisconnected',()=>{connected(false);status('Bluetooth-Verbindung getrennt');});
    } catch(e) {status('Bluetooth-Verbindung fehlgeschlagen','#ff9b9b');hint((e?.message||String(e))+' · Prüfe, ob die Segway-App vollständig geschlossen ist.');}
    finally {busy=false;if(b){b.disabled=false;b.textContent='Bluetooth-Geräte suchen';}}
  }
  window.vwConnectScan=connect;
  window.vwConnectDisconnect=async()=>{
    try{for(const x of active){try{x.ch.removeEventListener('characteristicvaluechanged',x.fn);await x.ch.stopNotifications();}catch(_){}}active=[];
      if(device?.gatt?.connected)device.gatt.disconnect();device=null;server=null;connected(false);status('Verbindung getrennt');hint('Es besteht keine aktive Bluetooth-Verbindung.');}
    catch(e){hint(e.message||String(e));}
  };
  if(frame){frame.addEventListener('load',bind);bind();}
})();
