/* VOLT WORX Web Bluetooth bridge. Read-only diagnostics; no controller writes. */
(() => {
  let targetWin=null,targetDoc=null,device=null,active=[],busy=false;
  const packets=[],events=[];
  const MAX_PACKETS=10000;
  const services=[
    '00001800-0000-1000-8000-00805f9b34fb',
    '0000180a-0000-1000-8000-00805f9b34fb',
    '0000180f-0000-1000-8000-00805f9b34fb',
    '6e400001-0000-0000-006e-696e65626f74',
    '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
    '0000fe95-0000-1000-8000-00805f9b34fb'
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
  const hideProtocolDebug=()=>{
    if(!targetDoc)return;
    targetDoc.querySelectorAll('[data-vw-live]').forEach(n=>{n.hidden=true;n.style.display='none';});
    const matches=[...targetDoc.querySelectorAll('div,section,article,aside')].filter(n=>{
      const t=(n.textContent||'').toLowerCase();
      return t.includes('xiaodash-protokollanalyse')&&t.includes('passiver mitschnitt');
    }).sort((x,y)=>(x.textContent||'').length-(y.textContent||'').length);
    if(matches[0]){matches[0].hidden=true;matches[0].style.display='none';}
  };
  let debugObserver=null;
  const bind=()=>{
    const found=locate(window);
    if(!found)return false;
    targetWin=found.w;targetDoc=found.d;
    hideProtocolDebug();
    installWriteTap(window);installWriteTap(targetWin);
    targetWin.vwConnectScan=scan;
    targetWin.vwConnectBack=backToPicker;
    // The existing Connect page is inside the app iframe. Rebind if its DOM is rebuilt.
    const bindButtons=()=>{
      const scanButton=targetDoc?.getElementById('vwConnectScan');
      if(scanButton&&scanButton.dataset.vwScanBound!=='1'){
        scanButton.dataset.vwScanBound='1';
        scanButton.addEventListener('click',event=>scan(event),{passive:true});
      }
      const backButton=targetDoc?.getElementById('vwConnectBack');
      if(backButton&&backButton.dataset.vwBackBound!=='1'){
        backButton.dataset.vwBackBound='1';
        backButton.addEventListener('click',backToPicker,{passive:true});
      }
    };
    bindButtons();
    if(!debugObserver&&targetDoc.documentElement&&typeof MutationObserver!=='undefined'){
      debugObserver=new MutationObserver(()=>{hideProtocolDebug();bindButtons();});
      debugObserver.observe(targetDoc.documentElement,{childList:true,subtree:true});
    }
    // The wrapper's visible Connect button calls the top-level window bridge.
    // Expose the same handlers there as well as inside the app iframe.
    window.vwConnectScan=scan;
    window.vwConnectBack=backToPicker;
    return true;
  };
  const el=id=>{if(!targetDoc)bind();return targetDoc?.getElementById(id)||null;};
  const infoRoot=()=>{let root=el('vwConnectDeviceInfo');if(root)return root;const statusNode=el('vwConnectStatus');if(!statusNode||!targetDoc)return null;root=targetDoc.createElement('div');root.id='vwConnectDeviceInfo';statusNode.insertAdjacentElement('afterend',root);return root;};
  const status=(s,color='#d9eef0')=>{const n=el('vwConnectStatus');if(n){n.textContent=s;n.style.color=color;}};
  const button=(id,visible)=>{const n=el(id);if(n)n.style.display=visible?'inline-flex':'none';};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const hex=v=>Array.from(new Uint8Array(v.buffer||v)).map(x=>x.toString(16).padStart(2,'0')).join(' ').toUpperCase();
  const localTime=iso=>new Date(iso).toLocaleString();
  const log=(label,value)=>{
    events.unshift({time:new Date().toISOString(),label:String(label),value:String(value)});
    if(events.length>80)events.length=80;
    renderLive();
  };
  const recordPacket=(svc,ch,value,direction='RX')=>{
    const source=value instanceof ArrayBuffer?new Uint8Array(value):new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
    const bytes=Array.from(source);
    const time=new Date().toISOString();
    const hexValue=bytes.map(x=>x.toString(16).padStart(2,'0')).join(' ').toUpperCase();
    packets.push({time,direction,device:device?.name||device?.id||'E-Scooter',service:svc?.uuid||'(TX · Dienst nicht separat verfügbar)',characteristic:ch.uuid,length:bytes.length,hex:hexValue});
    if(packets.length>MAX_PACKETS)packets.shift();
    events.unshift({time,label:(direction==='TX'?'Gesendet':'Empfangen')+' · '+ch.uuid,value:hexValue||'(leeres Paket)'});
    if(events.length>80)events.length=80;
    renderLive();
  };
  const patchedWritePrototypes=new WeakSet();
  const installWriteTap=win=>{
    try{
      const proto=win?.BluetoothRemoteGATTCharacteristic?.prototype;
      if(!proto||patchedWritePrototypes.has(proto))return;
      patchedWritePrototypes.add(proto);
      ['writeValue','writeValueWithResponse','writeValueWithoutResponse'].forEach(method=>{
        const original=proto[method];if(typeof original!=='function')return;
        proto[method]=function(value,...rest){
          const bytes=value instanceof ArrayBuffer?new Uint8Array(value.slice(0)):
            ArrayBuffer.isView(value)?new Uint8Array(value.buffer.slice(value.byteOffset,value.byteOffset+value.byteLength)):null;
          const result=original.call(this,value,...rest);
          if(!bytes)return result;
          return Promise.resolve(result).then(answer=>{recordPacket(null,this,bytes,'TX');return answer;});
        };
      });
    }catch(_){}
  };
  const csvCell=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
  const download=(kind)=>{
    if(!packets.length){status('Noch keine BLE-Datenpakete zum Export vorhanden.','#f0d18a');return;}
    const header=['timestamp_iso','timestamp_local','direction','device','service_uuid','characteristic_uuid','byte_length','hex'];
    const rows=packets.map(p=>[p.time,localTime(p.time),p.direction==='TX'?'TX · gesendet':'RX · empfangen',p.device,p.service,p.characteristic,p.length,p.hex]);
    const body=kind==='csv'?[header,...rows].map(row=>row.map(csvCell).join(';')).join('\r\n')
      :packets.map(p=>'Zeit: '+p.time+' ('+localTime(p.time)+')\nGerät: '+p.device+'\nDienst: '+p.service+'\nCharacteristic: '+p.characteristic+'\nBytes: '+p.length+'\nHEX: '+p.hex+'\n'+'-'.repeat(72)).join('\n');
    const mime=kind==='csv'?'text/csv;charset=utf-8':'text/plain;charset=utf-8';
    const blob=new Blob(['\uFEFF',body],{type:mime});
    const url=URL.createObjectURL(blob),a=targetDoc.createElement('a');
    a.href=url;a.download='VOLT-WORX-BLE-'+new Date().toISOString().replace(/[:.]/g,'-')+'.'+kind;
    targetDoc.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
    status(packets.length+' BLE-Pakete für den Export vorbereitet.','#7fe0a2');
  };
  const renderLive=()=>{
    const root=infoRoot();if(!root)return;
    let box=root.querySelector('[data-vw-live]');
    if(!box){
      box=targetDoc.createElement('div');box.className='vwConnectStatus';box.dataset.vwLive='1';
      box.style.cssText='margin-top:12px;padding:12px;border:1px solid #29424b;border-radius:12px';
      box.hidden=true;box.style.display='none';
      box.innerHTML='<b>BLE-Datenrekorder</b><div style="font-size:11px;color:#a9bdc4;margin:5px 0 10px">Eingehende Notify-Pakete (RX) und von VOLT WORX gesendete BLE-Schreibdaten (TX) werden mit Zeitstempel und HEX erfasst. Der Mitschnitt sendet selbst keine Befehle.</div><div data-vw-count style="font-size:12px;margin-bottom:9px"></div><div style="display:flex;flex-wrap:wrap;gap:7px;margin-bottom:10px"><button type="button" data-vw-csv>CSV exportieren</button><button type="button" data-vw-txt>TXT exportieren</button><button type="button" data-vw-clear>Aufzeichnung leeren</button></div><div data-vw-packets></div><details style="margin-top:10px"><summary style="cursor:pointer">Verbindungs- und Leseereignisse</summary><div data-vw-events></div></details>';
      root.appendChild(box);
      box.querySelector('[data-vw-csv]').onclick=()=>download('csv');
      box.querySelector('[data-vw-txt]').onclick=()=>download('txt');
      box.querySelector('[data-vw-clear]').onclick=()=>{packets.length=0;renderLive();};
    }
    box.hidden=true;box.style.display='none';
    const count=box.querySelector('[data-vw-count]');
    if(count)count.textContent=packets.length+' Pakete gespeichert'+(packets.length>=MAX_PACKETS?' · älteste Pakete werden überschrieben':'')+' · '+active.length+' Notify-Kanäle aktiv';
    const packetList=box.querySelector('[data-vw-packets]');
    if(packetList){
      packetList.innerHTML='';
      if(!packets.length){packetList.textContent='Warte auf eingehende Datenpakete …';}
      else{
        packets.slice(-30).reverse().forEach(p=>{
          const row=targetDoc.createElement('div');
          row.style.cssText='font-size:11px;overflow-wrap:anywhere;border-top:1px solid #29424b;padding:8px 0';
          const time=targetDoc.createElement('div');time.style.color='#a9bdc4';time.textContent=localTime(p.time)+' · '+(p.direction==='TX'?'TX gesendet':'RX empfangen')+' · '+p.characteristic;
          const hexLine=targetDoc.createElement('div');hexLine.style.cssText='font-family:monospace;margin-top:4px';hexLine.textContent=p.hex||'(leeres Paket)';
          row.append(time,hexLine);packetList.appendChild(row);
        });
      }
    }
    const eventList=box.querySelector('[data-vw-events]');
    if(eventList){eventList.innerHTML='';events.slice(0,30).forEach(e=>{const row=targetDoc.createElement('div');row.style.cssText='font-size:11px;overflow-wrap:anywhere;border-top:1px solid #29424b;padding:6px 0';row.textContent=localTime(e.time)+' · '+e.label+': '+e.value;eventList.appendChild(row);});}
  };
  const render=list=>{
    const root=infoRoot();if(!root)return;
    root.innerHTML='<div class="vwConnectStatus"><b>Erkannte BLE-Dienste</b>'+list.map(s=>'<div style="padding:8px 0;border-top:1px solid #29424b"><b style="font-size:11px;overflow-wrap:anywhere">'+esc(s.uuid)+'</b>'+(s.characteristics||[]).map(c=>'<div style="font-size:10px;color:#a9bdc4;margin:5px 0 0 8px;overflow-wrap:anywhere">'+esc(c.uuid)+' · '+esc(Object.entries(c.properties||{}).filter(([,v])=>v).map(([k])=>k).join(', '))+'</div>').join('')+'</div>').join('')+'</div>';
    renderLive();
  };
  async function scan(){
    if(busy)return;busy=true;
    const b=el('vwConnectScan');if(b){b.disabled=true;b.textContent='Bluetooth-Auswahl wird geöffnet …';}
    try{
      // Give immediate feedback so a tap can never fail silently.
      status('Connect-Klick erkannt. Prüfe Bluetooth-Freigabe …');
      // Open the native chooser from the top-level browsing context first. Some mobile
      // Web Bluetooth implementations expose the API in an iframe but do not present
      // the chooser there, even when the iframe has allow="bluetooth".
      const bt=window.navigator?.bluetooth||targetWin?.navigator?.bluetooth;
      if(!targetWin?.isSecureContext&&!window.isSecureContext)throw new Error('Keine sichere HTTPS-Verbindung erkannt. Bitte volt-worx.de direkt in Bluefy öffnen.');
      if(!bt?.requestDevice)throw new Error('Web Bluetooth ist in diesem Browserfenster nicht freigegeben. Bitte Bluefy verwenden und Bluetooth-Zugriff erlauben.');
      const root=infoRoot();if(root)root.innerHTML='';
      status('Bluetooth-Geräteauswahl wird geöffnet. Bitte einen Roller auswählen …');
      // No await or other asynchronous step before requestDevice: the tap's user activation is preserved.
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
              const fn=e=>recordPacket(svc,ch,e.target.value);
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
      render(list);button('vwConnectBack',true);if(window.VWG3Probe?.mount)window.VWG3Probe.mount({device,server,doc:targetDoc});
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
    const root=infoRoot();if(root)root.innerHTML='';
    button('vwConnectBack',false);
    scan();
  }
  let tries=0;
  const timer=setInterval(()=>{if(bind()||++tries>240)clearInterval(timer);},250);
  bind();
})();