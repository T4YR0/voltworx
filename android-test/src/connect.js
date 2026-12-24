import { Capacitor } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';

(() => {
  let deviceId=null, busy=false, active=[];
  const frame=document.getElementById('app'); let appDoc=document;
  const bind=()=>{try{const d=frame?.contentDocument;if(d){appDoc=d;frame.contentWindow.vwConnectScan=()=>window.vwConnectScan();frame.contentWindow.vwConnectDisconnect=()=>window.vwConnectDisconnect();return true;}}catch(_){}return false;};
  const el=id=>{bind();return appDoc.getElementById(id)||document.getElementById(id);};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const status=(s,color='#f0d18a')=>{const n=el('connectStatus');if(n){n.textContent=s;n.style.color=color;}};
  const hint=s=>{const n=el('connectHint');if(n)n.textContent=s;};
  const connected=yes=>{const b=el('connectDisconnectButton');if(b){b.disabled=!yes;b.style.opacity=yes?'1':'.55';}};
  const hex=v=>Array.from(new Uint8Array(v.buffer||v)).map(x=>x.toString(16).padStart(2,'0')).join(' ').toUpperCase();
  const isAndroid=()=>{try{return Capacitor.isNativePlatform()&&Capacitor.getPlatform()==='android';}catch(_){return false;}};
  const log=(label,value)=>{const root=el('connectDeviceInfo');if(!root)return;let box=root.querySelector('[data-vw-live]');if(!box){box=document.createElement('div');box.className='card';box.dataset.vwLive='1';box.innerHTML='<h3>Live-Kommunikation</h3><div data-vw-events></div>';root.appendChild(box);}const list=box.querySelector('[data-vw-events]'),row=document.createElement('p');row.style.cssText='font-size:11px;overflow-wrap:anywhere;border-top:1px solid var(--line);padding-top:7px;margin:7px 0';row.textContent=new Date().toLocaleTimeString()+' · '+label+': '+value;list.prepend(row);while(list.children.length>12)list.lastChild.remove();};
  const render=services=>{const root=el('connectDeviceInfo');if(!root)return;root.innerHTML='<div class="card"><h3>Erkannte BLE-Dienste</h3><p style="font-size:12px;color:var(--muted)">Standarddaten werden gelesen und Geräteantworten abgehört. Es werden keine Einstellungen verändert.</p>'+services.map(s=>'<div style="padding:9px 0;border-top:1px solid var(--line)"><b style="font-size:12px;overflow-wrap:anywhere">'+esc(s.uuid)+'</b>'+(s.characteristics||[]).map(c=>'<div style="font-size:11px;color:var(--muted);margin:7px 0 0 10px;overflow-wrap:anywhere">↳ '+esc(c.uuid)+' · '+esc(Object.entries(c.properties||{}).filter(([,v])=>v).map(([k])=>k).join(', ')||'Eigenschaften unbekannt')+'</div>').join('')+'</div>').join('')+'</div>';};
  async function startNative(){
    await BleClient.initialize();
    const enabled=await BleClient.isEnabled();
    if(!enabled)await BleClient.requestEnable();
    status('Android-Geräteauswahl wird geöffnet …');
    const d=await BleClient.requestDevice({optionalServices:['00001800-0000-1000-8000-00805f9b34fb','0000180a-0000-1000-8000-00805f9b34fb','0000180f-0000-1000-8000-00805f9b34fb','6e400001-0000-0000-006e-696e65626f74','6e400001-b5a3-f393-e0a9-e50e24dcca9e']});
    deviceId=d.deviceId;
    status('Verbinde mit '+(d.name||'Scooter')+' …');
    await BleClient.connect(deviceId,()=>{connected(false);status('Bluetooth-Verbindung getrennt');});
    const services=await BleClient.getServices(deviceId), normalized=[];
    active=[];
    for(const s of services){
      const chars=s.characteristics||[];normalized.push({uuid:s.uuid,characteristics:chars});
      for(const c of chars){
        if(c.properties?.notify||c.properties?.indicate){
          try{const cb=v=>log('Antwort '+c.uuid,hex(v));await BleClient.startNotifications(deviceId,s.uuid,c.uuid,cb);active.push({service:s.uuid,characteristic:c.uuid});log('Benachrichtigungen aktiv',c.uuid);}
          catch(e){log('Notify '+c.uuid,'nicht verfügbar: '+(e.message||e));}
        }
        if(c.properties?.read&&(s.uuid.toLowerCase().includes('180a')||s.uuid.toLowerCase().includes('180f')||c.uuid.toLowerCase().includes('2a19'))){
          try{const v=await BleClient.read(deviceId,s.uuid,c.uuid);log(c.uuid.toLowerCase().includes('2a19')?'Akkustand':'Geräteinformation',hex(v));if(c.uuid.toLowerCase().includes('2a19')&&v.byteLength)log('Akku',v.getUint8(0)+' %');}
          catch(e){log('Lesen '+c.uuid,'nicht möglich: '+(e.message||e));}
        }
      }
    }
    render(normalized);connected(true);status('Verbunden – Datenkanal geöffnet','#7fe0a2');
    hint('BLE-Verbindung steht. Standardwerte werden gelesen und Geräteantworten abgehört. Für Ninebot-Fahrzeugwerte fehlt ggf. noch die passende Protokoll-Authentifizierung.');
  }
  window.vwConnectScan=async()=>{if(busy)return;busy=true;const b=el('connectScanButton');if(b){b.disabled=true;b.textContent='Bluetooth wird geöffnet …';}try{const root=el('connectDeviceInfo');if(root)root.innerHTML='';status('Bluetooth wird vorbereitet …');if(!isAndroid())throw new Error('Native Bluetooth-Schnittstelle ist auf diesem Gerät nicht verfügbar.');await startNative();}catch(e){status('Bluetooth-Verbindung fehlgeschlagen','#ff9b9b');hint((e?.message||String(e))+' · Prüfe, ob die Segway-App vollständig geschlossen ist.');}finally{busy=false;if(b){b.disabled=false;b.textContent='Bluetooth-Geräte suchen';}}};
  window.vwConnectDisconnect=async()=>{try{if(deviceId){for(const x of active){try{await BleClient.stopNotifications(deviceId,x.service,x.characteristic);}catch(_){}}active=[];await BleClient.disconnect(deviceId);deviceId=null;}connected(false);status('Verbindung getrennt');hint('Es besteht keine aktive Bluetooth-Verbindung.');}catch(e){hint(e.message||String(e));}};
  if(frame){frame.addEventListener('load',()=>{bind();setTimeout(bind,250);setTimeout(bind,1000);});bind();setTimeout(bind,250);setTimeout(bind,1000);}
})();
