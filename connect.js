/* VOLT WORX Web Bluetooth bridge. Read-only diagnostics; no controller writes. */
(() => {
  let targetWin=null,targetDoc=null,device=null,active=[],busy=false;
  const services=[
    '00001800-0000-1000-8000-00805f9b34fb',
    '0000180a-0000-1000-8000-00805f9b34fb',
    '0000180f-0000-1000-8000-00805f9b34fb',
    '6e400001-0000-0000-006e-696e65626f74',
    '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
  ];
  const locate=(w,depth=0)=>{
    if(!w||depth>20)return null;
    try{
      const d=w.document;
      if(d?.getElementById('vwConnectScan'))return{w,d};
      for(const f of d.querySelectorAll('iframe')){
        const found=locate(f.contentWindow,depth+1);
        if(found)return found;
      }
    }catch(_){}
    return null;
  };
  const bind=()=>{
    const found=locate(window);
    if(!found)return false;
    targetWin=found.w;targetDoc=found.d;
    targetWin.vwConnectScan=scan;
    targetWin.vwConnectBack=backToPicker;
    return true;
  };
  const el=id=>{if(!targetDoc)bind();return targetDoc?.getElementById(id)||null;};
  const status=(s,color='#d9eef0')=>{const n=el('vwConnectStatus');if(n){n.textContent=s;n.style.color=color;}};
  const button=(id,visible)=>{const n=el(id);if(n)n.style.display=visible?'inline-flex':'none';};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const hex=v=>Array.from(new Uint8Array(v.buffer||v)).map(x=>x.toString(16).padStart(2,'0')).join(' ').toUpperCase();
  const log=(label,value)=>{
    const root=el('vwConnectDeviceInfo');if(!root)return;
    let box=root.querySelector('[data-vw-live]');
    if(!box){box=targetDoc.createElement('div');box.className='vwConnectStatus';box.dataset.vwLive='1';box.innerHTML='<b>Live-Kommunikation</b><div data-vw-events></div>';root.appendChild(box);}
    const list=box.querySelector('[data-vw-events]'),row=targetDoc.createElement('p');
    row.style.cssText='font-size:11px;overflow-wrap:anywhere;border-top:1px solid #29424b;padding-top:7px;margin:7px 0';
    row.textContent=new Date().toLocaleTimeString()+' · '+label+': '+value;
    list.prepend(row);while(list.children.length>12)list.lastChild.remove();
  };
  const render=list=>{
    const root=el('vwConnectDeviceInfo');if(!root)return;
    root.innerHTML='<div class="vwConnectStatus"><b>Erkannte BLE-Dienste</b>'+list.map(s=>'<div style="padding:8px 0;border-top:1px solid #29424b"><b style="font-size:11px;overflow-wrap:anywhere">'+esc(s.uuid)+'</b>'+(s.characteristics||[]).map(c=>'<div style="font-size:10px;color:#a9bdc4;margin:5px 0 0 8px;overflow-wrap:anywhere">'+esc(c.uuid)+' · '+esc(Object.entries(c.properties||{}).filter(([,v])=>v).map(([k])=>k).join(', '))+'</div>').join('')+'</div>').join('')+'</div>';
  };
  async function scan(){
    if(busy)return;busy=true;
    const b=el('vwConnectScan');if(b){b.disabled=true;b.textContent='Bluetooth-Auswahl wird geöffnet …';}
    try{
      // Request the device from the top-level Bluefy document. The Connect button lives
      // in the same-origin app iframe, but the chooser/promise is handled by the top frame.
      const bt=window.navigator?.bluetooth||targetWin?.navigator?.bluetooth;
      if(!bt?.requestDevice)throw new Error('Bluefy stellt Web Bluetooth im Hauptfenster nicht bereit. Bitte die Testseite direkt in Bluefy öffnen.');
      const root=el('vwConnectDeviceInfo');if(root)root.innerHTML='';
      status('Bluetooth-Geräteauswahl wird geöffnet. Bitte einen Roller auswählen …');
      // Keep requestDevice directly in the click call chain (required by Web Bluetooth user activation).
      const chosen=await bt.requestDevice({acceptAllDevices:true,optionalServices:services});
      device=chosen;
      status('Ausgewählt: '+(device.name||'Unbekanntes Gerät')+'. GATT-Verbindung wird aufgebaut …');
      if(!device.gatt)throw new Error('Das ausgewählte Gerät bietet keine GATT-Verbindung.');
      const server=await device.gatt.connect();
      status('Verbunden mit '+(device.name||'E-Scooter')+'. Prüfe verfügbare Datenkanäle …','#7fe0a2');
      const list=[],gatt=await server.getPrimaryServices();active=[];
      for(const svc of gatt){
        const chars=await svc.getCharacteristics();
        list.push({uuid:svc.uuid,characteristics:chars.map(c=>({uuid:c.uuid,properties:c.properties}))});
        for(const ch of chars){
          if(ch.properties.notify||ch.properties.indicate){
            try{
              await ch.startNotifications();
              const fn=e=>log('Antwort '+ch.uuid,hex(e.target.value));
              ch.addEventListener('characteristicvaluechanged',fn);
              active.push({ch,fn});log('Benachrichtigung aktiviert',ch.uuid);
            }catch(e){log('Notify '+ch.uuid,e.message||String(e));}
          }
          if(ch.properties.read&&(svc.uuid==='0000180a-0000-1000-8000-00805f9b34fb'||svc.uuid==='0000180f-0000-1000-8000-00805f9b34fb'||ch.uuid==='00002a19-0000-1000-8000-00805f9b34fb')){
            try{
              const v=await ch.readValue();
              log(ch.uuid==='00002a19-0000-1000-8000-00805f9b34fb'?'Akku':'Geräteinformation',hex(v));
              if(ch.uuid==='00002a19-0000-1000-8000-00805f9b34fb'&&v.byteLength)log('Akkustand',v.getUint8(0)+' %');
            }catch(e){log('Lesen '+ch.uuid,e.message||String(e));}
          }
        }
      }
      render(list);button('vwConnectBack',true);
      status('Bluetooth-Verbindung steht. '+(device.name||'Roller')+' ist verbunden.','#7fe0a2');
      device.addEventListener('gattserverdisconnected',()=>{status('Verbindung getrennt. Du kannst erneut suchen oder zur Geräteliste zurückkehren.','#f0d18a');button('vwConnectBack',true);});
    }catch(e){
      const name=e?.name||'';
      if(name==='NotFoundError')status('Kein Gerät ausgewählt. Tippe erneut auf „Bluetooth-Geräte suchen“.','#f0d18a');
      else status('Bluetooth-Verbindung fehlgeschlagen: '+(e?.message||String(e)),'#ff9b9b');
    }finally{
      busy=false;if(b){b.disabled=false;b.textContent=device?.gatt?.connected?'Erneut verbinden':'Bluetooth-Geräte suchen';}
    }
  }
  async function disconnect(){
    for(const x of active){try{x.ch.removeEventListener('characteristicvaluechanged',x.fn);await x.ch.stopNotifications();}catch(_){}}
    active=[];
    try{if(device?.gatt?.connected)device.gatt.disconnect();}catch(_){}
    device=null;
  }
  function backToPicker(){
    // Disconnect synchronously first, then invoke the browser picker within this button gesture.
    try{if(device?.gatt?.connected)device.gatt.disconnect();}catch(_){}
    device=null;active=[];
    const root=el('vwConnectDeviceInfo');if(root)root.innerHTML='';
    button('vwConnectBack',false);
    scan();
  }
  let tries=0;
  const timer=setInterval(()=>{if(bind()||++tries>240)clearInterval(timer);},250);
  bind();
})();