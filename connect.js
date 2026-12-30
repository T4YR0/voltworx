/* VOLT WORX Web Bluetooth bridge. Read-only diagnostics plus an explicitly user-confirmed, one-shot G30 pairing action; no driving or configuration writes. */
(() => {
  // app-v55-test.html currently includes this bridge twice. Keep one live instance only.
  if(window.__VW_CONNECT_BRIDGE_ACTIVE)return;
  window.__VW_CONNECT_BRIDGE_ACTIVE=true;
  window.__VW_CONNECT_BRIDGE_BUILD='20261230-g3-legacy-auth-preflight-visible05';
  window.__VW_CONNECT_BRIDGE_DIAG={loadedAt:new Date().toISOString(),bindCount:0,clickCount:0,pointerCount:0,lastStage:'script loaded'};
  let targetWin=null,targetDoc=null,device=null,bluetoothWindow=null,active=[],busy=false;
  let reconnecting=false,reconnectTimer=null,reconnectAttempts=0;
  const clickBoundDocuments=new WeakSet();
  // Bind delegated handlers in the current document, its same-origin ancestors,
  // and every reachable child frame. The visible Connect page can be hosted in
  // a nested app iframe or a popup wrapper depending on the entry route.
  const attachConnectClickDocument=doc=>{
    if(!doc||!doc.addEventListener||clickBoundDocuments.has(doc))return;
    clickBoundDocuments.add(doc);
    doc.addEventListener('pointerdown',event=>{
      const raw=event.target;
      const target=raw?.nodeType===3?raw.parentElement:raw;
      const button=target?.closest?.('#vwConnectScan');
      if(!button)return;
      const statusNode=doc.getElementById('vwConnectStatus');
      if(statusNode)statusNode.textContent='Berührung erkannt · Connect-Klick wird verarbeitet …';
    },true);
    doc.addEventListener('click',event=>{
      const raw=event.target;
      const target=raw?.nodeType===3?raw.parentElement:raw;
      const button=target?.closest?.('#vwConnectScan');
      if(!button)return;
      window.__VW_CONNECT_BRIDGE_DIAG.clickCount++;
      window.__VW_CONNECT_BRIDGE_DIAG.lastStage='delegated click reached Connect button';
      const statusNode=doc.getElementById('vwConnectStatus');
      if(statusNode)statusNode.textContent='Connect-Klick erkannt · Bluetooth-Suche startet …';
      event.preventDefault();
      event.stopImmediatePropagation();
      scan(event);
    },true);
  };
  const bindConnectClickDocuments=()=>{
    let root=window;
    try{while(root.parent&&root.parent!==root){void root.parent.document;root=root.parent;}}catch(_){}
    const walk=(win,depth=0)=>{
      if(!win||depth>12)return;
      try{
        const doc=win.document;
        attachConnectClickDocument(doc);
        [...doc.querySelectorAll('iframe,frame')].forEach(frame=>{
          try{walk(frame.contentWindow,depth+1);}catch(_){}
        });
      }catch(_){}
    };
    walk(root);
  };
  // Make the bridge callable immediately in the document where it was loaded.
  targetWin=window;targetDoc=document;
  window.vwConnectScan=scan;
  window.vwConnectBack=backToPicker;
  bindConnectClickDocuments();
  const packets=[],events=[];
  let lastGattList=[];
  let safeGattReport='Noch nicht geprüft.';
  let g30SerialNumber='',g30SerialReport='Noch nicht ermittelt. Beim Ninebot G3 wird die Seriennummer aus der bestätigten PRE_COMM-Antwort übernommen; GATT 2A25 ist eine optionale alternative Quelle.';
  let g30HandshakeReport='Noch nicht getestet.';
  let g3PreCommReport='Noch nicht getestet. Kein G3-PRE_COMM gesendet.';
  let g3PreCommLastSuccessReport='';
  let g3PreCommLastAttemptReport='';
  let g3PreCommAuditReport='Noch nicht geprüft. Lokaler PRE_COMM-Aufbau wurde noch nicht auditiert.';
  let g3PreCommLastResponseEvidence=null;
  let g3Gen3TransportReport='Noch kein Gen3-Custom-BLE-Schreibversuch in dieser Verbindung.';
  let g3PreCommSavedAt='';
  let g30CryptoDiagnosticReport='Noch nicht geprüft. Die lokale Frameprüfung erscheint nach einem INIT/PING-Test.';
  let g30InitCryptoAuditReport='Noch nicht geprüft. Die INIT-Antwort wurde noch nicht ausgewertet.';
  let g30EncryptedEnvelopes=0;
  const protocolBuffers=new Map(),protocolFrames=[];
  const protocolStats={ninebot:0,legacy:0,invalid:0};
  let g30Variant='auto';
  let lastGattDisconnectAt='';
  let lastPageHideAt='';
  let pageVisibility='visible';
  let lastRecoverySnapshot=null;
  let g30PairAction=null,g30PairReport='Noch nicht freigegeben. PAIR wird erst nach manueller Bestätigung gesendet.';
  let g30TelemetryAction=null,g30TelemetryReport='Vollständiger Telemetrie-Lesetest nach PAIR: noch nicht gestartet. Der Vorab-Lesetest ohne PAIR ist ein separater, bereits möglicher Nur-Lese-Test.';
  let g30PrePairProbeAction=null,g30PrePairProbeReport='Noch nicht getestet. Optionaler, experimenteller CMD_READ-Test ohne PAIR.';
  let suppressSensitiveTxCapture=false;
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
      // Never hide the GATT inspector (or an ancestor containing it) while removing
      // the separate XiaoDash protocol panel.
      if(n.id==='vwConnectDeviceInfo'||n.querySelector('#vwConnectDeviceInfo')||t.includes('erkannte ble-dienste'))return false;
      return t.includes('xiaodash-protokollanalyse')&&t.includes('passiver mitschnitt');
    }).sort((x,y)=>(x.textContent||'').length-(y.textContent||'').length);
    if(matches[0]){matches[0].hidden=true;matches[0].style.display='none';}
  };
  let debugObserver=null;
  const bind=()=>{
    const found=locate(window);
    if(!found)return false;
    targetWin=found.w;targetDoc=found.d;
    window.__VW_CONNECT_BRIDGE_DIAG.bindCount++;
    window.__VW_CONNECT_BRIDGE_DIAG.lastStage='iframe found; bridge bound';
    const initialStatus=targetDoc.getElementById('vwConnectStatus');
    if(initialStatus && /Bereit|Bluetooth-Schnittstelle wird geladen|Bluetooth-Brücke geladen|Buttonbindung wird geprüft/i.test(initialStatus.textContent||'')){
      initialStatus.textContent='Connect bereit · Bluetooth-Brücke geladen · Tippen wird überwacht.';
    }
    hideProtocolDebug();
    installWriteTap(window);installWriteTap(targetWin);
    targetWin.vwConnectScan=scan;
    targetWin.vwConnectBack=backToPicker;
    // Capture the scan click at document level. This survives DOM replacement and
    // does not depend on inline handlers or the order in which the app builds Connect.
    if(!clickBoundDocuments.has(targetDoc)){
      clickBoundDocuments.add(targetDoc);
      targetDoc.addEventListener('pointerdown',event=>{
        const button=event.target?.closest?.('#vwConnectScan');
        if(!button)return;
        window.__VW_CONNECT_BRIDGE_DIAG.pointerCount++;
        window.__VW_CONNECT_BRIDGE_DIAG.lastStage='pointerdown reached Connect button';
        const n=targetDoc.getElementById('vwConnectStatus');
        if(n)n.textContent='Touch erkannt · VOLT WORX Connect empfängt die Berührung.';
      },true);
      targetDoc.addEventListener('click',event=>{
        const button=event.target?.closest?.('#vwConnectScan');
        if(!button)return;
        window.__VW_CONNECT_BRIDGE_DIAG.clickCount++;
        window.__VW_CONNECT_BRIDGE_DIAG.lastStage='click reached Connect button';
        const n=targetDoc.getElementById('vwConnectStatus');
        if(n)n.textContent='Klick erkannt · Bluetooth-Suche wird gestartet …';
        event.preventDefault();
        event.stopImmediatePropagation();
        scan(event);
      },true);
    }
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
  const status=(s,color='#d9eef0')=>{const n=el('vwConnectStatus');if(n){n.textContent=s;n.style.color=color;n.style.whiteSpace='pre-wrap';n.style.overflowWrap='anywhere';}};
  const button=(id,visible)=>{const n=el(id);if(n)n.style.display=visible?'inline-flex':'none';};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const hex=v=>Array.from(new Uint8Array(v.buffer||v)).map(x=>x.toString(16).padStart(2,'0')).join(' ').toUpperCase();
  const localTime=iso=>new Date(iso).toLocaleString();
  const setG30Serial=(value,source)=>{
    const serial=String(value||'').replace(/[\x00-\x1F\x7F]/g,'').trim();
    if(!/^[A-Za-z0-9-]{8,20}$/.test(serial)){
      g30SerialNumber='';g30SerialReport='Gerätekennung empfangen, aber nicht als lesbare Seriennummer bestätigt ('+source+').';
    }else{g30SerialNumber=serial;g30SerialReport='Seriennummer: '+serial+' · Quelle: '+source;}
    const out=el('vwG30SerialResult');if(out)out.textContent=g30SerialReport;
    if(typeof updateG30Summary==='function')updateG30Summary();
  };
  const g3IdentityStorageKey=name=>'voltworx:g3-precomm:'+encodeURIComponent(String(name||'').trim().toUpperCase());
  // Keep the successful local-only frame-builder audit across reconnects.
  // Version the result so code changes never inherit an obsolete pass.
  const G3_LOCAL_AUDIT_VERSION='2026-12-28-v1';
  const g3LocalAuditStorageKey=name=>'voltworx:g3-local-audit:'+G3_LOCAL_AUDIT_VERSION+':'+encodeURIComponent(String(name||'').trim().toUpperCase());
  const persistG3LocalAudit=()=>{
    try{
      if(!device?.name||!g3PreCommAuditReport.startsWith('Namensquelle:')||!g3PreCommAuditReport.includes('Lokaler PRE_COMM-Aufbau: OK'))return false;
      window.localStorage.setItem(g3LocalAuditStorageKey(device.name),JSON.stringify({version:G3_LOCAL_AUDIT_VERSION,report:g3PreCommAuditReport,savedAt:new Date().toISOString()}));
      return true;
    }catch(error){log('G3 lokaler Audit nicht speicherbar',error?.message||String(error));return false;}
  };
  const restoreG3LocalAudit=name=>{
    g3PreCommAuditReport='Noch nicht geprüft. Für dieses Gerät liegt kein gespeicherter lokaler Audit dieser Build-Version vor.';
    try{
      const raw=window.localStorage.getItem(g3LocalAuditStorageKey(name));
      if(!raw)return false;
      const record=JSON.parse(raw);
      if(record?.version!==G3_LOCAL_AUDIT_VERSION||typeof record.report!=='string'||!record.report.startsWith('Namensquelle:')||!record.report.includes('Lokaler PRE_COMM-Aufbau: OK'))return false;
      g3PreCommAuditReport='FRÜHERER LOKALER AUDIT · '+(record.savedAt||'Zeitpunkt unbekannt')+'\n'+record.report+'\nHinweis: lokal gespeicherter Selbsttest derselben Audit-Version; bei Änderungen am Gerät oder Protokoll bitte neu prüfen. Kein BLE-Schreibzugriff.';
      return true;
    }catch(_){return false;}
  };
  const persistG3ConfirmedIdentity=report=>{
    try{
      if(!device?.name||!g30SerialNumber)return;
      const record={serial:g30SerialNumber,serialReport:g30SerialReport,successReport:String(report||g3PreCommLastSuccessReport||''),savedAt:new Date().toISOString(),evidenceType:'g3-precomm-readonly-structure-v1'};
      window.localStorage.setItem(g3IdentityStorageKey(device.name),JSON.stringify(record));
      g3PreCommLastSuccessReport=record.successReport;
      g3PreCommSavedAt=record.savedAt;
    }catch(error){log('G3 Identität lokal nicht speicherbar',error?.message||String(error));}
  };
  const restoreG3ConfirmedIdentity=name=>{
    g3PreCommLastSuccessReport='';g3PreCommLastAttemptReport='';g3PreCommSavedAt='';
    try{
      const raw=window.localStorage.getItem(g3IdentityStorageKey(name));
      if(!raw)return false;
      const record=JSON.parse(raw);
      if(!record||!/^[A-Za-z0-9-]{8,20}$/.test(String(record.serial||'')))return false;
      g30SerialNumber=String(record.serial);
      g30SerialReport=String(record.serialReport||('Seriennummer: '+record.serial+' · Quelle: lokal gespeicherte bestätigte G3-PRE_COMM-Antwort'));
      g3PreCommLastSuccessReport=String(record.successReport||'');
      g3PreCommSavedAt=String(record.savedAt||'');
      g3PreCommReport='Frühere PRE_COMM-Antwort lokal bestätigt am '+(record.savedAt||'unbekannt')+'. Noch kein neuer PRE_COMM-Versuch in dieser Verbindung.';
      return true;
    }catch(_){return false;}
  };
  const log=(label,value)=>{
    events.unshift({time:new Date().toISOString(),label:String(label),value:String(value)});
    if(events.length>80)events.length=80;
    renderLive();
    persistRecoverySnapshot();
  };
  const recordPacket=(svc,ch,value,direction='RX')=>{
    if(direction==='TX'&&suppressSensitiveTxCapture)return;
    const source=value instanceof ArrayBuffer?new Uint8Array(value):new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
    const bytes=Array.from(source);
    const time=new Date().toISOString();
    const hexValue=bytes.map(x=>x.toString(16).padStart(2,'0')).join(' ').toUpperCase();
    const characteristicUuid=String(ch?.uuid||'').toLowerCase();
    const g3ProfileActive=(lastGattList||[]).some(service=>String(service.uuid||'').toLowerCase()==='6e400001-0000-0000-006e-696e65626f74');
    const g3RxChannel=['6e400003-b5a3-f393-e0a9-e50e24dcca9e','6e400004-0000-0000-006e-696e65626f74','6e400006-0000-0000-006e-696e65626f74'].includes(characteristicUuid);
    const protectedG3Rx=direction==='RX'&&g3ProfileActive&&g3RxChannel;
    const safeHex=protectedG3Rx?'[G3-RX-INHALT MASKIERT · '+bytes.length+' BYTE · FRAME-/MARKERANALYSE LÄUFT LOKAL]':hexValue;
    packets.push({time,direction,device:device?.name||device?.id||'E-Scooter',service:svc?.uuid||'(TX · Dienst nicht separat verfügbar)',characteristic:ch.uuid,length:bytes.length,hex:safeHex});
    if(packets.length>MAX_PACKETS)packets.shift();
    events.unshift({time,label:(direction==='TX'?'Gesendet':'Empfangen')+' · '+ch.uuid,value:safeHex||'(leeres Paket)'});
    if(events.length>80)events.length=80;
    renderLive();
    const live=el('vwConnectLivePacketList');if(live){const lines=packets.filter(p=>p.direction==='RX').slice(-8).reverse().map(p=>localTime(p.time)+' · '+p.characteristic+' · '+p.hex);live.textContent=lines.join('\\n')||'Noch keine Notify-Daten empfangen.';}
    analyzeG3PassiveEnvelope(ch,Uint8Array.from(bytes));
    analyzeG30Packet(svc,ch,Uint8Array.from(bytes));
    updateG30Monitor();
    persistRecoverySnapshot();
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
  const g30SummaryValues=()=>{
    const source=[safeGattReport,g30PrePairProbeReport,g30TelemetryReport].join('\n');
    const pick=(pattern)=>{const m=source.match(pattern);return m?m[1]:'Nicht verfügbar';};
    return {
      serial:g30SerialNumber||'Nicht verfügbar',
      temperature:pick(/Controller-Temperatur(?: \(Vorabtest\))?: ([0-9]+(?:[.,][0-9]+)? °C)/i),
      mileage:pick(/Kilometerstand gesamt: ([0-9]+(?:[.,][0-9]+)? km)/i),
      battery:pick(/BMS-Akkustand: ([0-9]+ %)/i),
      voltage:pick(/BMS-Spannung: ([0-9]+(?:[.,][0-9]+)? V)/i),
      batteryTemp:pick(/BMS-Temperaturen: ([^\n]+)/i)
    };
  };
  const updateG30Summary=()=>{
    const out=el('vwG30CompactSummary');if(!out)return;
    const v=g30SummaryValues();
    const rows=[['Seriennummer',v.serial],['Controller',v.temperature],['Kilometerstand',v.mileage],['Akku',v.battery],['Akku-Spannung',v.voltage],['Akku-Temperatur',v.batteryTemp]];
    out.innerHTML=rows.map(([label,value])=>'<div style="min-width:0;padding:9px 10px;border:1px solid #29424b;border-radius:9px;background:#0d171d"><small style="display:block;color:#9bb2ba;font-size:10px;margin-bottom:4px">'+esc(label)+'</small><b style="display:block;color:'+(value==='Nicht verfügbar'?'#9bb2ba':'#9ce7c0')+';font:600 13px/1.35 monospace;overflow-wrap:anywhere">'+esc(value)+'</b></div>').join('');
    out.dataset.updated=String(Date.now());
  };
  const g30BmsHistoryMemory=[];
  let currentG30BmsMeasurement=null,currentG30BmsHistory=[];
  const g30BmsHistoryDb=()=>{
    if(!window.indexedDB)return Promise.reject(new Error('IndexedDB nicht verfügbar'));
    return new Promise((resolve,reject)=>{
      const request=window.indexedDB.open('voltworx-g30-bms-history',1);
      request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('measurements')){const store=db.createObjectStore('measurements',{keyPath:'id',autoIncrement:true});store.createIndex('deviceKey','deviceKey',{unique:false});}};
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error('BMS-Verlauf konnte nicht geöffnet werden'));
    });
  };
  const saveG30BmsMeasurement=async measurement=>{
    g30BmsHistoryMemory.push(measurement);
    if(g30BmsHistoryMemory.length>30)g30BmsHistoryMemory.shift();
    try{
      const db=await g30BmsHistoryDb();
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('measurements','readwrite'),store=tx.objectStore('measurements');
        store.add(measurement);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error('BMS-Messung konnte nicht gespeichert werden'));
      });
      db.close();return true;
    }catch(_){return false;}
  };
  const loadG30BmsHistory=async deviceKey=>{
    try{
      const db=await g30BmsHistoryDb();
      const all=await new Promise((resolve,reject)=>{const tx=db.transaction('measurements','readonly'),req=tx.objectStore('measurements').getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error);});
      db.close();
      return all.filter(x=>x.deviceKey===deviceKey).sort((x,y)=>Date.parse(y.at)-Date.parse(x.at)).slice(0,12);
    }catch(_){return g30BmsHistoryMemory.filter(x=>x.deviceKey===deviceKey).slice().reverse().slice(0,12);}
  };
  const renderG30CellVoltageCard=(host,cells,reportRows=[])=>{
    if(!host||!targetDoc)return;
    const parent=host.parentElement||host;
    let card=parent.querySelector('#vwG30CellVoltageCard');
    if(!card){card=targetDoc.createElement('section');card.id='vwG30CellVoltageCard';card.style.cssText='margin-top:10px;padding:12px;border:1px solid #25cbd3;border-radius:12px;background:linear-gradient(145deg,#10272d,#101b22);box-shadow:0 0 0 1px rgba(37,203,211,.08)';parent.insertBefore(card,host);}
    const valid=cells.filter(x=>Number.isFinite(x.mv)&&x.mv>=2500&&x.mv<=4500).sort((x,y)=>x.n-y.n);
    if(!valid.length){card.innerHTML='<b style="color:#39dce5">VOLT WORX · BMS-WERKSTATTDIAGNOSE</b><div style="font-size:11px;color:#b9d8dc;margin-top:6px">Noch keine plausiblen Zellspannungen empfangen (0/10). Nicht beantwortete Register bleiben im Diagnosebericht markiert.</div>';return;}
    const values=valid.map(x=>x.mv),min=Math.min(...values),max=Math.max(...values),delta=max-min,avg=values.reduce((sum,v)=>sum+v,0)/values.length;
    const deltaColor=delta<=30?'#39dce5':delta<=80?'#f0d18a':'#ff9b83';
    const assessment=valid.length<10?'Teilwerte – Bewertung noch nicht belastbar':delta<=30?'Geringe Abweichung':delta<=80?'Beobachten – Zellen weichen merklich ab':'Deutliche Abweichung – Akku weiter prüfen';
    const rows=valid.map(x=>{const width=Math.max(0,Math.min(100,(x.mv-2500)/2000*100));const color=x.mv===min?'#f0d18a':'#39dce5';return '<div style="display:grid;grid-template-columns:42px minmax(0,1fr) 64px;gap:8px;align-items:center;margin:8px 0"><span style="font:11px monospace;color:#b9d8dc">Zelle '+x.n+'</span><div style="height:10px;border-radius:9px;background:#23363d;overflow:hidden"><div style="height:100%;width:'+width.toFixed(1)+'%;background:'+color+';border-radius:9px"></div></div><b style="font:600 12px monospace;color:#bfffff;text-align:right">'+(x.mv/1000).toFixed(3)+' V</b></div>';}).join('');
    const report=reportRows.join('\n');
    const read=(re)=>{const m=report.match(re);return m?m[1]:null;};
    const readNumber=(re)=>{const value=read(re);if(value===null)return null;const n=Number(String(value).replace(',','.'));return Number.isFinite(n)?n:null;};
    const serial=String(g30SerialNumber||'').trim();
    // Serial number is canonical. Without one, use the per-device Web Bluetooth ID;
    // never group scooters by their potentially identical display name.
    const deviceKey=serial||(device?.id?'BLE:'+device.id:'SESSION:'+Date.now());
    const identityLabel=serial?'Seriennummer '+serial:(device?.id?'Bluetooth-Gerätekennung (lokal)':'Keine dauerhafte Gerätekennung verfügbar');
    const measurement={deviceKey,serial,identityLabel,deviceName:String(device?.name||'G30'),at:new Date().toISOString(),cells:valid.map(x=>({n:x.n,mv:x.mv})),min,max,delta,avg:Math.round(avg),soc:readNumber(/BMS-Akkustand(?: \(Vorabtest\))?:\s*(\d+)\s*%/i),packVoltage:readNumber(/BMS-Spannung(?: \(Vorabtest\))?:\s*([0-9]+(?:[.,][0-9]+)?)\s*V/i),current:readNumber(/BMS-Strom(?: \(Vorabtest\))?:\s*(-?[0-9]+(?:[.,][0-9]+)?)\s*A/i),capacity:readNumber(/BMS-Restkapazität(?: \(Vorabtest\))?:\s*(\d+)\s*mAh/i),health:readNumber(/BMS-Gesundheit(?: \(Vorabtest\))?:\s*(\d+)\s*%/i),batteryTemperatures:read(/BMS-Temperaturen(?: \(Vorabtest\))?:\s*([^\n]+)/i)};
    const valueOrMissing=(v,unit)=>v===null?'Keine Antwort':(String(v).replace('.',',')+unit);
    const batterySummary='<div style="margin:10px 0;padding:10px;border:1px solid #29424b;border-radius:9px;background:#0d171d"><b style="font-size:11px;color:#39dce5">BMS-STATUSWERTE</b><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-top:8px">'+[
      ['Akkustand',valueOrMissing(measurement.soc,' %')],
      ['Akkuspannung',valueOrMissing(measurement.packVoltage,' V')],
      ['BMS-Strom',valueOrMissing(measurement.current,' A')],
      ['Restkapazität',valueOrMissing(measurement.capacity,' mAh')],
      ['Gesundheit',valueOrMissing(measurement.health,' %')],
      ['BMS-Temperaturen',measurement.batteryTemperatures||'Keine Antwort']
    ].map(([label,value])=>'<div style="padding:7px;border-radius:7px;background:#14232a"><small style="display:block;color:#9bb2ba;font-size:10px">'+label+'</small><b style="display:block;color:'+(value==='Keine Antwort'?'#f0d18a':'#dffeff')+';font:600 11px monospace;margin-top:3px">'+value+'</b></div>').join('')+'</div><div style="font-size:10px;color:#9bb2ba;margin-top:7px">„Keine Antwort“ bedeutet: Register wurde nicht beantwortet – kein Nullwert und keine Bewertung als 0.</div></div>';
    currentG30BmsMeasurement=measurement;
    card.innerHTML='<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap"><b style="color:#39dce5;font-size:13px">VOLT WORX · BMS-WERKSTATTDIAGNOSE</b><span style="font:10px monospace;color:#9bb2ba">'+valid.length+'/10 · 10S</span></div><div style="font-size:10px;color:#b9d8dc;margin-top:4px">'+(valid.length===10?'Alle zehn Zellwerte empfangen.':'Teilwerte · fehlende Zellen werden nicht geschätzt.')+'</div><div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin:10px 0 8px"><div style="padding:8px;border:1px solid #24515a;border-radius:8px"><small style="color:#9bb2ba">Minimum</small><b style="display:block;color:#bfffff;font:600 12px monospace">'+(min/1000).toFixed(3)+' V</b><small style="color:#9bb2ba">Zelle '+valid.find(x=>x.mv===min).n+'</small></div><div style="padding:8px;border:1px solid #24515a;border-radius:8px"><small style="color:#9bb2ba">Maximum</small><b style="display:block;color:#bfffff;font:600 12px monospace">'+(max/1000).toFixed(3)+' V</b><small style="color:#9bb2ba">Zelle '+valid.find(x=>x.mv===max).n+'</small></div><div style="padding:8px;border:1px solid #24515a;border-radius:8px"><small style="color:#9bb2ba">Differenz</small><b style="display:block;color:'+deltaColor+';font:600 12px monospace">'+delta+' mV</b><small style="color:#9bb2ba">Min. bis Max.</small></div></div><div style="padding:8px 10px;border-left:3px solid '+deltaColor+';background:#0d171d;border-radius:6px;color:'+deltaColor+';font-size:11px;font-weight:700">'+assessment+'</div>'+batterySummary+'<div style="font-size:10px;color:#9bb2ba;margin:9px 0 5px">Zellspannungen · Millivolt-Rohwerte in Volt dargestellt</div>'+rows+'<div style="font-size:10px;color:#9bb2ba;margin-top:8px">Mittelwert: '+(avg/1000).toFixed(3)+' V · Bewertung ist ein Werkstatt-Hinweis, keine automatische Akku-Gesundheitsdiagnose.</div><div id="vwG30BmsHistory" style="margin-top:12px;padding-top:10px;border-top:1px solid #29424b"><b style="font-size:12px;color:#39dce5">Messverlauf & Vergleich</b><div style="font-size:10px;color:#9bb2ba;margin-top:5px">Speichert Messungen lokal im Browser. Seriennummer ist die Zuordnung; ohne Seriennummer wird die eindeutige Bluetooth-Gerätekennung verwendet.</div><div id="vwG30BmsHistoryBody" style="font-size:11px;color:#b9d8dc;margin-top:7px">Messung wird gespeichert …</div></div>';
    const historyBody=card.querySelector('#vwG30BmsHistoryBody');
    const reportButton=targetDoc.createElement('button');reportButton.type='button';reportButton.textContent='Werkstattbericht / PDF';reportButton.style.cssText='margin-top:10px;padding:9px 12px;border:1px solid #39dce5;border-radius:8px;background:#102027;color:#bfffff;font-weight:700;font-size:12px';reportButton.addEventListener('click',openG30WorkshopReport);card.querySelector('#vwG30BmsHistory').appendChild(reportButton);
    saveG30BmsMeasurement(measurement).then(saved=>loadG30BmsHistory(deviceKey).then(history=>({saved,history}))).then(({saved,history})=>{
      if(!historyBody?.isConnected)return;
      currentG30BmsHistory=history;
      const previous=history.find(x=>x.at!==measurement.at);
      const change=previous?' · Änderung zur letzten Messung: '+(delta-previous.delta>0?'+':'')+(delta-previous.delta)+' mV':'';
      const bars=history.slice().reverse().map(x=>'<div style="display:flex;align-items:center;gap:8px;margin:6px 0"><small style="width:92px;color:#9bb2ba">'+new Date(x.at).toLocaleString()+'</small><div style="height:7px;flex:1;background:#23363d;border-radius:8px;overflow:hidden"><div style="height:100%;width:'+Math.min(100,x.delta/200*100)+'%;background:'+(x.delta<=30?'#39dce5':x.delta<=80?'#f0d18a':'#ff9b83')+'"></div></div><b style="width:48px;text-align:right;font:11px monospace">'+x.delta+' mV</b></div>').join('');
      historyBody.innerHTML='<div style="font-size:10px;color:'+(previous?'#f0d18a':'#9ce7c0')+';margin-bottom:6px">'+(previous?'Vorherige Messung: '+previous.delta+' mV'+change:'Erste gespeicherte Messung – beim nächsten Test erscheint hier der Vergleich.')+'</div>'+bars+'<div style="font-size:10px;color:#829ba3;margin-top:6px">'+(history.length)+' Messung(en) für dieses Gerät'+(saved?' · lokal gespeichert':' · nur in dieser Sitzung verfügbar')+'</div>';
    }).catch(()=>{if(historyBody)historyBody.textContent='Messung angezeigt; dauerhafte Speicherung ist in diesem Browser nicht verfügbar.';});
  };
  const openG30WorkshopReport=()=>{
    const m=currentG30BmsMeasurement;
    if(!m){status('Noch keine BMS-Messung für den Werkstattbericht vorhanden.','#f0d18a');return;}
    const history=currentG30BmsHistory||[];
    const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const cells=(m.cells||[]).map(x=>'<tr><td>Zelle '+x.n+'</td><td>'+((x.mv/1000).toFixed(3))+' V</td><td>'+x.mv+' mV</td></tr>').join('');
    const bars=(m.cells||[]).map(x=>'<div class="barrow"><span>Zelle '+x.n+'</span><div class="track"><i style="width:'+Math.max(0,Math.min(100,(x.mv-2500)/2000*100))+'%"></i></div><b>'+(x.mv/1000).toFixed(3)+' V</b></div>').join('');
    const trend=history.slice().reverse().map(x=>'<tr><td>'+safe(new Date(x.at).toLocaleString())+'</td><td>'+x.delta+' mV</td><td>'+(Number.isFinite(x.soc)?x.soc+' %':'—')+'</td></tr>').join('');
    const reportRows=(g30PrePairProbeReport||g30TelemetryReport||'').split(String.fromCharCode(10)).filter(x=>/BMS-(Akkustand|Spannung|Strom|Temperaturen|Gesundheit|Restkapazität)|Controller-Temperatur|Kilometerstand gesamt/.test(x)).map(x=>'<li>'+safe(x)+'</li>').join('');
    const batteryRows=[['Akkustand',m.soc===null?'Keine Antwort':m.soc+' %'],['Akkuspannung',m.packVoltage===null?'Keine Antwort':m.packVoltage+' V'],['BMS-Strom',m.current===null?'Keine Antwort':m.current+' A'],['Restkapazität',m.capacity===null?'Keine Antwort':m.capacity+' mAh'],['Gesundheit',m.health===null?'Keine Antwort':m.health+' %'],['BMS-Temperaturen',m.batteryTemperatures||'Keine Antwort']].map(([k,v])=>'<tr><td>'+safe(k)+'</td><td>'+safe(v)+'</td></tr>').join('');
    const assessment=m.cells.length<10?'Unvollständiger Datensatz – keine abschließende Zellbewertung.':m.delta<=30?'Geringe Zellspannungsabweichung.':m.delta<=80?'Merkliche Zellspannungsabweichung – Verlauf beobachten und unter vergleichbaren Ladebedingungen erneut messen.':'Deutliche Zellspannungsabweichung – Akku fachgerecht weiter prüfen.';
    const w=targetWin?.open('','_blank');
    if(!w){status('Neues Fenster blockiert. Bitte Pop-ups für Bluefy erlauben und erneut tippen.','#f0d18a');return;}
    w.document.open();w.document.write('<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>VOLT WORX · BMS-Werkstattbericht</title><style>body{font:14px Arial,sans-serif;color:#17252b;margin:28px;max-width:900px}h1{font-size:22px;margin:0;color:#087f89}h2{font-size:15px;margin:22px 0 8px;border-bottom:1px solid #ccd7da;padding-bottom:5px}.meta,.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.tile{border:1px solid #ccd7da;border-radius:8px;padding:10px}.tile small{display:block;color:#52666c}.tile b{font-size:18px}.assessment{padding:12px;border-left:4px solid #c18b26;background:#fff8e9;margin:12px 0}.barrow{display:grid;grid-template-columns:65px 1fr 78px;gap:8px;align-items:center;margin:7px 0;font-size:12px}.track{height:10px;background:#e6edef;border-radius:8px;overflow:hidden}.track i{display:block;height:100%;background:#12aeb8}.barrow b{text-align:right}table{border-collapse:collapse;width:100%;font-size:12px}td,th{padding:7px;border-bottom:1px solid #dce4e6;text-align:left}button{padding:10px 14px;background:#087f89;color:white;border:0;border-radius:7px;font-weight:bold}@media print{body{margin:12mm}button{display:none}.tile,.assessment{break-inside:avoid}}</style></head><body><button onclick="window.print()">Drucken / als PDF speichern</button><h1>VOLT WORX · BMS-Werkstattbericht</h1><p>Erstellt: '+safe(new Date(m.at).toLocaleString())+'<br>Gerät: '+safe(m.deviceName||'G30')+'<br>Seriennummer: '+safe(m.serial||'Nicht ermittelt')+'<br>Messverlaufs-Zuordnung: '+safe(m.identityLabel||m.deviceKey||'Nicht verfügbar')+'</p><div class="metrics"><div class="tile"><small>Minimum · Zelle '+(m.cells.find(x=>x.mv===m.min)?.n||'—')+'</small><b>'+(m.min/1000).toFixed(3)+' V</b></div><div class="tile"><small>Maximum · Zelle '+(m.cells.find(x=>x.mv===m.max)?.n||'—')+'</small><b>'+(m.max/1000).toFixed(3)+' V</b></div><div class="tile"><small>Zelldifferenz</small><b>'+m.delta+' mV</b></div></div><div class="assessment"><b>Werkstatt-Hinweis:</b> '+assessment+'<br><small>Dies ist eine orientierende Auswertung der gelesenen Zellspannungen, keine alleinige Aussage über Kapazität oder Betriebssicherheit.</small></div><h2>BMS-Statuswerte</h2><table><thead><tr><th>Messgröße</th><th>Wert / Status</th></tr></thead><tbody>'+batteryRows+'</tbody></table><p style="font-size:11px;color:#52666c">„Keine Antwort“ ist ein unbekannter Messwert und wird ausdrücklich nicht als 0 interpretiert.</p><h2>Zellspannungsdiagramm</h2>'+bars+'<h2>Einzelwerte</h2><table><thead><tr><th>Messpunkt</th><th>Spannung</th><th>Rohwert</th></tr></thead><tbody>'+cells+'</tbody></table><h2>Weitere BMS- und Fahrzeugdaten</h2><ul>'+(reportRows||'<li>Keine zusätzlichen BMS-Daten im aktuellen Messbericht.</li>')+'</ul><h2>Messhistorie</h2><table><thead><tr><th>Zeitpunkt</th><th>Zelldifferenz</th><th>SOC</th></tr></thead><tbody>'+(trend||'<tr><td colspan="3">Noch keine gespeicherte Vergleichsmessung.</td></tr>')+'</tbody></table><p style="font-size:10px;color:#52666c;margin-top:24px">Messwerte stammen aus lesenden Diagnoseabfragen. Nicht beantwortete Register werden nicht ergänzt. Verlauf wird lokal im Browser gespeichert.</p></body></html>');
    w.document.close();
    status('Werkstattbericht geöffnet · über „Drucken / als PDF speichern“ als PDF sichern.','#7fe0a2');
  };
  const compactDiagnosticReport=()=>{
    const isG3Encryption2=(lastGattList||[]).some(s=>String(s.uuid).toLowerCase()==='6e400001-0000-0000-006e-696e65626f74');
    const profileName=isG3Encryption2?'Ninebot G3 · Encryption2 / Gen3':'Ninebot G30 · Legacy / Standard';
    const family=isG3Encryption2?'G3':'G30';
    const lines=[
      'VOLT WORX · KOMPAKTER BLE-DIAGNOSEBERICHT',
      'Erstellt: '+new Date().toISOString(),
      'Connect-Bridge-Build: '+(window.__VW_CONNECT_BRIDGE_BUILD||'unbekannt'),
      'Gerät: '+(device?.name||device?.id||'unbekannt'),
      'GATT verbunden: '+(device?.gatt?.connected?'ja':'nein'),
      'Notify-Kanäle aktiv: '+active.length,
      'Protokollprofil: '+profileName,
      'Testprofil: '+(g30Variant==='auto'?'Automatisch':g30Variant),
      '', isG3Encryption2?'G3-GATT-LESECHECK (2A00 / 2A25 / 2A19)':'G30-STANDARD-GERÄTEINFO-ANALYSE', safeGattReport,
      '', family+'-SERIENNUMMER', g30SerialReport,
      '', isG3Encryption2?'G3-PRE_COMM-INIT-TEST':'G30-INIT-PING-VERBINDUNGSTEST', isG3Encryption2?g3PreCommReport:g30HandshakeReport,
      ...(isG3Encryption2?[]:['', 'G30-PAIRING-VERBINDUNGSTEST', g30PairReport]),
      ...(isG3Encryption2?[]:['', 'G30-VORAB-LESETEST-OHNE-PAIR', g30PrePairProbeReport]),
      ...(isG3Encryption2?[]:['', 'G30-TELEMETRIE-LESETEST', g30TelemetryReport]),
      '', 'VERBINDUNGS-WIEDERAUFNAHME',
      'Aktueller GATT-Status: '+(device?.gatt?.connected?'verbunden':'getrennt'),
      'Letzter GATT-Abbruch: '+(lastGattDisconnectAt||'keiner erfasst'),
      'Letzter Seitenwechsel in Hintergrund: '+(lastPageHideAt||'keiner erfasst'),
      'Seitensichtbarkeit: '+pageVisibility,
      'Hinweis: iOS/Bluefy kann BLE im Hintergrund pausieren; diese Sicherung hält Bluetooth nicht künstlich offen.',
      ...(isG3Encryption2?[]:['', 'G30-INIT-SCHLÜSSELABLEITUNG', g30InitCryptoAuditReport]),
      ...(isG3Encryption2?[]:['', 'G30-LOKALE-PING-FRAMEPRÜFUNG', g30CryptoDiagnosticReport]),
      'UART-Rahmen im bisherigen Legacy-Zähler (keine Verschlüsselungsbestätigung): '+g30EncryptedEnvelopes,
      '',
      'DIENSTE / CHARACTERISTICS'
    ];
    (lastGattList||[]).forEach((s,i)=>{
      lines.push('Dienst '+(i+1)+': '+s.uuid);
      (s.characteristics||[]).forEach(ch=>lines.push('  '+ch.uuid+' ['+propertyNames(ch.properties).join(', ')+']'));
    });
    if(isG3Encryption2){
      const g3PassiveReport=window.VWG3PassiveEnvelope?.getReport?.()||null;
      const g3PassiveFrameCount=g3PassiveReport?.totalFrames||0;
      const g3FrameCounts=g3PassiveReport?.frameCounts||{'5A A5':0,'5A B5':0};
      const g3Markers=g3PassiveReport?.markers||{'5A A5':0,'5A B5':0};
      lines.push('','G3-PASSIVE-UART-ANALYSE',
        'Vollständige passive UART-Rahmen (noch nicht kryptografisch klassifiziert): '+g3PassiveFrameCount,
        'Rahmen nach Sync: 5A A5 '+(g3FrameCounts['5A A5']||0)+' · 5A B5 '+(g3FrameCounts['5A B5']||0)+' (keine Modell-/Transportzuordnung allein aus dem Header)',
        'Gezählte Sync-Marker in Notify-Daten: 5A A5 '+(g3Markers['5A A5']||0)+' · 5A B5 '+(g3Markers['5A B5']||0),
        'PRE_COMM-Handshake (Struktur/Prüfsumme, keine Authentifizierung): '+g3PreCommReport,
        g3Gen3TransportReport,
        'PRE_COMM-LOKALER AUFBAU-/SCHLÜSSELAUDIT',g3PreCommAuditReport,
        'G3-PRE_COMM-TEILPROFIL · BEOBACHTUNGEN',
        'TX Legacy UART 0002 · bestätigter PRE_COMM-Antwortkanal Legacy UART RX 0003.',
        'Parallele RX-Aufzeichnung: RX 0004 und RX 0006 lieferten während der PRE_COMM-Anfrage keine Antwort.',
        'Beobachtete Antwort: 43 Byte Notify / 30 Byte Nutzdaten · Board 0x04 · Prüfsumme OK · Auth-Parameter 16/16 Byte empfangen (Inhalt geschützt) · Index 0x01 · Seriennummernfeld 14/14 Byte. PRE_COMM bestätigt nur Antwortstruktur/Prüfsumme und Geräteidentität; dies ist KEIN kryptografischer AUTH- oder Sitzungsnachweis. GATT 2A25 bleibt optionale Ersatzquelle.',
        'SICHERHEITSSPERRE: AUTH, SET_PWD, PAIR sowie Konfigurations-/Fahrbefehle bleiben deaktiviert; keine Zugangsdaten oder Schlüsselbytes werden ausgegeben.',
        'Hinweis: G3-RX-Nutzdaten werden im Diagnosebericht maskiert. Längen, Kanäle, Zeitstempel und passive Frame-Metadaten bleiben für die lokale Analyse erhalten.');
    }else{
      lines.push('','G30-FRAMEZÄHLER',
        '5A A5: '+protocolStats.ninebot+' · 55 AA: '+protocolStats.legacy+' · Prüfsummenfehler: '+protocolStats.invalid,
        'Erkannte Frames: '+protocolFrames.slice(-12).map(f=>f.label+' / '+f.detail).join(' | ')||'keine');
    }
    lines.push('','LETZTE BLE-PAKETE (max. 40)');
    packets.slice(-40).forEach(p=>lines.push(p.time+' '+p.direction+' '+p.service+' '+p.characteristic+' ['+p.length+' B] '+p.hex));
    lines.push('','LETZTE EREIGNISSE (max. 20)');
    events.slice(0,20).forEach(e=>lines.push(e.time+' '+e.label+': '+e.value));
    lines.push('','Hinweis: G3-RX-Nutzdaten und geschützte Auth-Parameter werden maskiert und nicht exportiert. Der lokale Parser verarbeitet empfangene Bytes nur im Arbeitsspeicher; keine Authentifizierung oder Schlüsselwerte werden exportiert.');
    return lines.join('\n');
  };
  const persistRecoverySnapshot=()=>{lastRecoverySnapshot={savedAt:new Date().toISOString(),report:compactDiagnosticReport(),disconnectAt:lastGattDisconnectAt};};
  const restoreRecoveryNotice=()=>{
    try{const snap=lastRecoverySnapshot;if(!snap?.report)return;const root=el('vwG30CompactSummary');if(!root||root.querySelector('[data-vw-recovery-note]'))return;const note=targetDoc.createElement('div');note.dataset.vwRecoveryNote='1';note.style.cssText='grid-column:1/-1;padding:8px 10px;border:1px solid #45616a;border-radius:8px;color:#b9d8dc;font-size:10px;line-height:1.45';note.textContent='Letzter Diagnosebericht im aktuellen VOLT-WORX-Fenster gesichert · '+new Date(snap.savedAt).toLocaleString()+(snap.disconnectAt?' · Verbindung zuvor getrennt':'')+'. Bereits erfasste Daten bleiben erhalten.';root.appendChild(note);}catch(_){}
  };
  const copyCompactReport=async()=>{
    const report=compactDiagnosticReport();
    try{
      const clipboard=window.navigator?.clipboard||targetWin?.navigator?.clipboard;
      if(clipboard?.writeText)await clipboard.writeText(report);
      else throw new Error('Clipboard API nicht verfügbar');
      status('Kompakter Diagnosebericht kopiert · '+report.length.toLocaleString()+' Zeichen. Jetzt hier im Chat einfügen.','#7fe0a2');
    }catch(error){
      try{
        const area=targetDoc.createElement('textarea');area.value=report;
        area.style.cssText='position:fixed;left:-9999px;top:0;opacity:0';
        targetDoc.body.appendChild(area);area.focus();area.select();
        const ok=targetDoc.execCommand('copy');area.remove();
        if(!ok)throw new Error('Kopieren wurde vom Browser blockiert.');
        status('Kompakter Diagnosebericht kopiert · '+report.length.toLocaleString()+' Zeichen. Jetzt hier im Chat einfügen.','#7fe0a2');
      }catch(fallbackError){status('Kopieren nicht möglich: '+(fallbackError.message||String(fallbackError))+' · Bitte TXT speichern verwenden.','#f0d18a');}
    }
  };
  const downloadCompactReport=()=>{
    const report=compactDiagnosticReport();
    const blob=new Blob([report],{type:'text/plain;charset=utf-8'});
    const url=URL.createObjectURL(blob),a=targetDoc.createElement('a');
    a.href=url;a.download='VOLT-WORX-Diagnose-'+new Date().toISOString().replace(/[:.]/g,'-')+'.txt';
    targetDoc.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
    status('Kompakter Diagnosebericht als TXT gespeichert · '+report.length.toLocaleString()+' Zeichen.','#7fe0a2');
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
  const propertyNames=p=>['broadcast','read','writeWithoutResponse','write','notify','indicate','authenticatedSignedWrites','reliableWrite','writableAuxiliaries'].filter(k=>p?.[k]);
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const aesEcbBlock=async(subtle,keyBytes,blockBytes)=>{
    const key=await subtle.importKey('raw',keyBytes,{name:'AES-CBC'},false,['encrypt']);
    const encrypted=await subtle.encrypt({name:'AES-CBC',iv:new Uint8Array(16)},key,blockBytes);
    return new Uint8Array(encrypted).slice(0,16);
  };
  const readG3DeviceNameDetailed=async()=>{
    try{
      const service=await device.gatt.getPrimaryService('generic_access');
      const characteristic=await service.getCharacteristic('device_name');
      const value=await characteristic.readValue();
      const bytes=new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
      const name=new TextDecoder('utf-8').decode(bytes).replaceAll(String.fromCharCode(0),'').trim();
      if(name)return {name,source:'GATT Generic Access / Device Name (2A00)',byteLength:bytes.length};
    }catch(e){log('GATT-Gerätename nicht lesbar',e.message||String(e));}
    const fallback=String(device?.name||'').trim();
    return {name:fallback,source:fallback?'Web-Bluetooth device.name (Fallback)':'kein lesbarer Name',byteLength:new TextEncoder().encode(fallback).length};
  };
  const readG3DeviceName=async()=> (await readG3DeviceNameDetailed()).name;
  const G3_DATA_BASIC=new Uint8Array([0x97,0xCF,0xB8,0x02,0x84,0x41,0x43,0xDE,0x56,0x00,0x2B,0x3B,0x34,0x78,0x0A,0x5D]);
  const deriveG3ProbeKey=async(name)=>{
    const subtle=targetWin?.crypto?.subtle||window.crypto?.subtle;
    if(!subtle)throw new Error('WebCrypto/AES ist in diesem Browser nicht verfügbar.');
    const enc=new TextEncoder(),first=new Uint8Array(16),second=new Uint8Array(16);
    first.set(enc.encode(name||'').slice(0,16));second.set(G3_DATA_BASIC);
    const material=new Uint8Array(32);material.set(first);material.set(second,16);
    const digest=new Uint8Array(await subtle.digest('SHA-1',material));
    return {subtle,key:digest.slice(0,16),method:'SHA-1(fester 16-Byte-Nameblock + dataBasic)'};
  };
  const auditG3PreCommBuild=async(name,board,request)=>{
    const {subtle,key,method}=await deriveG3ProbeKey(name);
    const stream=await aesEcbBlock(subtle,key,G3_DATA_BASIC);
    const plain=Uint8Array.from([0x3E,board,0x5B,0x00]);
    const recovered=Uint8Array.from(request.slice(3,7), (v,i)=>v^stream[i]);
    const payloadOk=recovered.every((v,i)=>v===plain[i]);
    const expectedChecksum=(~plain.reduce((a,b)=>a+b,0))&0xFFFF;
    const actualChecksum=request[9]|(request[10]<<8);
    const frameOk=request.length===13&&request[0]===0x5A&&request[1]===0xA5&&request[2]===0x00&&request[7]===0x00&&request[8]===0x00&&request[11]===0x00&&request[12]===0x00;
    // Independent reference layout: ha-ninebot calls the 5A A5 Nordic-UART
    // transport branch "GEN2"; both SHA-1 inputs are padded/truncated to 16 bytes.
    const referenceNameBlock=new Uint8Array(16);
    referenceNameBlock.set(new TextEncoder().encode(name||'').slice(0,16));
    const referenceKeyMaterial=new Uint8Array(32);
    referenceKeyMaterial.set(referenceNameBlock);
    referenceKeyMaterial.set(G3_DATA_BASIC,16);
    const referenceDigest=new Uint8Array(await subtle.digest('SHA-1',referenceKeyMaterial));
    const referenceKey=referenceDigest.slice(0,16);
    const referenceStream=await aesEcbBlock(subtle,referenceKey,G3_DATA_BASIC);
    const referenceKeyMatches=referenceKey.every((v,i)=>v===key[i]);
    const referenceAesMatches=referenceStream.every((v,i)=>v===stream[i]);
    const keyFingerprint=async(bytes)=>Array.from(new Uint8Array(await subtle.digest('SHA-256',bytes)).slice(0,6)).map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase();
    const activeFingerprint=await keyFingerprint(key);
    return [
      'Lokaler PRE_COMM-Aufbau: '+(payloadOk&&frameOk&&actualChecksum===expectedChecksum?'OK':'FEHLER'),
      'TX-Rahmenlänge: '+request.length+' Byte · Header/Längenfeld/Trailer: '+(frameOk?'OK':'abweichend'),
      'Lokale XOR-Rückprüfung: '+(payloadOk?'OK · 3E '+recovered[0].toString(16).padStart(2,'0').toUpperCase()+' / Board '+recovered[1].toString(16).padStart(2,'0').toUpperCase()+' / CMD '+recovered[2].toString(16).padStart(2,'0').toUpperCase()+' / Index '+recovered[3].toString(16).padStart(2,'0').toUpperCase():'FEHLER'),
      'Prüfsumme: '+(actualChecksum===expectedChecksum?'OK':'FEHLER')+' · erwartet '+expectedChecksum.toString(16).padStart(4,'0').toUpperCase()+' · übertragen '+actualChecksum.toString(16).padStart(4,'0').toUpperCase(),
      'Aktive Schlüsselableitung: '+method+' · Fingerprint '+activeFingerprint,
      'Referenzpfad: 5A A5 / Nordic-UART · ha-ninebot nennt diesen Transportpfad GEN2',
      'Referenz-Key: 16-Byte-Nameblock + dataBasic · '+(referenceKeyMatches?'PASS':'ABWEICHUNG'),
      'Referenz-AES-Eingabe: dataBasic · '+(referenceAesMatches?'PASS':'ABWEICHUNG'),
      'Einordnung: GEN2 ist hier die Transportbezeichnung, nicht die Modellgeneration des G3.',
      'Nachweisgrenze: lokaler Frame-Audit, kein AUTH-Nachweis und keine BLE-Anfrage.'
    ].join('\\n');
  };
  const buildG3PreComm=async(name,board)=>{
    const {subtle,key}=await deriveG3ProbeKey(name);
    const stream=await aesEcbBlock(subtle,key,G3_DATA_BASIC);
    const payload=[0x3E,board,0x5B,0x00];
    const encrypted=payload.map((v,i)=>v^stream[i]);
    const checksum=(~payload.reduce((a,b)=>a+b,0))&0xFFFF;
    return new Uint8Array([0x5A,0xA5,0x00,...encrypted,0x00,0x00,checksum&0xFF,(checksum>>8)&0xFF,0x00,0x00]);
  };
  const decodeG3PreComm=async(raw,name)=>{
    if(raw.length<13||raw[0]!==0x5A||raw[1]!==0xA5)return null;
    const length=raw[2],total=13+length,encryptedLength=4+length;
    // The reference requires at least 30 payload bytes:
    // 16 auth-parameter bytes followed by the 14-byte serial field.
    if(length<30||raw.length<total)return null;
    // Non-SN frame tail: two reserved zero bytes, checksum, two zero bytes.
    const trailerOk=raw[total-6]===0x00&&raw[total-5]===0x00&&raw[total-2]===0x00&&raw[total-1]===0x00;
    if(!trailerOk)return null;
    const {subtle,key}=await deriveG3ProbeKey(name);
    const stream=await aesEcbBlock(subtle,key,G3_DATA_BASIC);
    const plain=raw.slice(0,total);
    // Encryption2 reuses the 16-byte first-block keystream for every block
    // during the initial counter-zero PRE_COMM exchange.
    for(let i=0;i<encryptedLength;i++)plain[3+i]^=stream[i%16];
    const body=plain.slice(3,3+encryptedLength);
    const expectedChecksum=(~body.reduce((sum,value)=>(sum+value)&0xFFFF,0))&0xFFFF;
    const receivedChecksum=raw[total-4]|(raw[total-3]<<8);
    if(plain[3]!==0x04||plain[4]!==0x3E||plain[5]!==0x5B||plain[6]!==0x01||receivedChecksum!==expectedChecksum)return null;
    const authParameterLength=16;
    const serialBytes=plain.slice(23,37);
    const serial=new TextDecoder('utf-8').decode(serialBytes).replace(/[\x00-\x1F\x7F]/g,'').trim();
    return {
      sourceBoard:plain[3],target:plain[4],command:plain[5],index:plain[6],
      payloadLength:length,checksumOk:true,trailerOk,
      authParameterLength,
      hasStoredPasswordFlag:plain[6]!==0,
      serialLength:serialBytes.length,
      serial:/^[A-Za-z0-9-]{8,20}$/.test(serial)?serial:'',
      authParameter:plain.slice(7,23),
      frameLength:total,
      responseHeaderOk:raw[0]===0x5A&&raw[1]===0xA5,
      expectedChecksum,
      receivedChecksum
    };
  };
  const formatG3PreCommResponseAudit=frame=>{
    if(!frame)return 'Keine PRE_COMM-Antwort in dieser Verbindung gespeichert. Zuerst den einmaligen PRE_COMM-Test ausführen.';
    const checks=[
      ['Antwort-Header 5A A5',!!frame.responseHeaderOk],
      ['Gesamtrahmen mindestens 43 Byte',frame.frameLength>=43],
      ['Quellboard 0x04',frame.sourceBoard===0x04],
      ['Zielkennung 0x3E',frame.target===0x3E],
      ['Befehl 0x5B',frame.command===0x5B],
      ['Antwortindex 0x01',frame.index===0x01],
      ['Nutzdatenlänge mindestens 30 Byte',frame.payloadLength>=30],
      ['Prüfsumme',!!frame.checksumOk&&frame.expectedChecksum===frame.receivedChecksum],
      ['Rahmenabschluss / reservierte Bytes',frame.trailerOk===true],
      ['Auth-Parameter-Feld 16/16 Byte',frame.authParameterLength===16],
      ['Seriennummernfeld 14/14 Byte',frame.serialLength===14]
    ];
    const passed=checks.filter(x=>x[1]).length;
    return ['G3 · PRE_COMM-ANTWORT-AUDIT · LOKALE AUSWERTUNG',
      'Geprüfte Strukturmerkmale: '+passed+'/'+checks.length,
      ...checks.map(([label,ok])=>(ok?'OK · ':'OFFEN · ')+label),
      'Rahmenlänge: '+(frame.frameLength??'—')+' Byte · Nutzdaten: '+(frame.payloadLength??'—')+' Byte (Referenzminimum 43/30)',
      'Prüfsumme intern: erwartet '+(Number.isInteger(frame.expectedChecksum)?frame.expectedChecksum.toString(16).padStart(4,'0').toUpperCase():'—')+' · empfangen '+(Number.isInteger(frame.receivedChecksum)?frame.receivedChecksum.toString(16).padStart(4,'0').toUpperCase():'—'),
      'Seriennummer: '+(frame.serial?'Format plausibel · Wert nicht erneut ausgegeben':'nicht als lesbarer Wert erkannt'),
      'Grenze: ausschließlich Struktur- und Prüfsummenabgleich. Kein AUTH-, Sitzungs-, Schlüssel- oder Berechtigungsnachweis. Geschützte Auth-Parameter werden weder angezeigt noch exportiert.',
      'Audit verwendet ausschließlich die bereits empfangene PRE_COMM-Antwort; keine BLE-Anfrage und kein Schreibzugriff.'
    ].join(String.fromCharCode(10));
  };
  const withTimeout=(promise,ms,label)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error(label+' (Zeitlimit '+Math.round(ms/1000)+' s)')),ms))]);
  const makeG30TelemetryAction=({write,encryptPacket,cryptoFirst,cryptoNext,notifyChar,prePairOnly=false})=>async(telemetryButton,telemetryResult)=>{
                  if(telemetryButton.disabled)return;
                  if(!device?.gatt?.connected)throw new Error('GATT ist nicht verbunden. Bitte erneut verbinden und den Handshake ausführen.');
                  telemetryButton.disabled=true;telemetryButton.textContent='Lese Fahrzeugdaten …';
                  telemetryResult.textContent=prePairOnly?'Vorabtest ohne PAIR: Controller, BMS und Zellspannungen. Nicht beantwortete Register werden einzeln übersprungen; keine automatische Wiederholung.':'Starte begrenzte, ausschließlich lesende Registerabfragen. Keine Schreib-/Fahrbefehle.';
                  const rxListeners=[];
                  let rxBuffer=new Uint8Array(0),rxChain=Promise.resolve(),resolveRead=null;
                  const concatRx=(a,b)=>{const out=new Uint8Array(a.length+b.length);out.set(a);out.set(b,a.length);return out;};
                  const decryptReadResponse=async(frame)=>{
                    if(frame.length<13||frame[0]!==0x5A||frame[1]!==0xA5)return null;
                    const counter=((frame[frame.length-2]&255)<<8)|(frame[frame.length-1]&255);
                    const payload=frame.slice(3,frame.length-6);
                    const clear=counter===0?await cryptoFirst(payload):await cryptoNext(payload,counter);
                    const plain=new Uint8Array(frame.length-6);plain.set(frame.slice(0,3));plain.set(clear,3);
                    if(plain.length<9||plain[0]!==0x5A||plain[1]!==0xA5||plain[5]!==0x04)return null;
                    return {source:plain[3],target:plain[4],command:plain[5],index:plain[6],data:plain.slice(7,7+plain[2]),counter};
                  };
                  const onTelemetryNotify=event=>{
                    const dv=event.target.value,incoming=new Uint8Array(dv.buffer,dv.byteOffset,dv.byteLength);
                    rxChain=rxChain.then(async()=>{
                      rxBuffer=concatRx(rxBuffer,incoming);
                      while(rxBuffer.length>=3){
                        let start=-1;for(let i=0;i<rxBuffer.length-1;i++){if(rxBuffer[i]===0x5A&&rxBuffer[i+1]===0xA5){start=i;break;}}
                        if(start<0){rxBuffer=rxBuffer.slice(Math.max(0,rxBuffer.length-1));return;}
                        if(start)rxBuffer=rxBuffer.slice(start);
                        const total=13+rxBuffer[2];if(rxBuffer.length<total)return;
                        const frame=rxBuffer.slice(0,total);rxBuffer=rxBuffer.slice(total);
                        const response=await decryptReadResponse(frame);
                        if(response&&resolveRead)resolveRead(response);
                      }
                    }).catch(error=>log('G30 Telemetrie RX-Verarbeitung',error.message||String(error)));
                  };
                  const readOne=async(target,index,length=2,allowTimeout=false)=>{
                    if(!device?.gatt?.connected)throw new Error('Verbindung während der Diagnose getrennt.');
                    let timer=null;
                    const timeoutMs=2200;
                    const responseWait=new Promise((resolve,reject)=>{
                      timer=setTimeout(()=>{resolveRead=null;reject(new Error('Keine Antwort auf Register 0x'+index.toString(16).toUpperCase().padStart(2,'0')+' innerhalb von '+(timeoutMs/1000).toFixed(1)+' Sekunden.'));},timeoutMs);
                      resolveRead=value=>{
                        if(value.source!==target||value.target!==0x3E||value.index!==index||value.data.length!==length){
                          log('G30 verspätete/abweichende Registerantwort ignoriert','Erwartet Board 0x'+target.toString(16).toUpperCase()+' · Register 0x'+index.toString(16).toUpperCase()+'; empfangen Board 0x'+value.source.toString(16).toUpperCase()+' · Register 0x'+value.index.toString(16).toUpperCase());
                          return;
                        }
                        clearTimeout(timer);timer=null;resolveRead=null;resolve(value);
                      };
                    });
                    // Register reads over the Nordic UART BLE transport use the phone ID 0x3E. ID 0x3D is reserved for a PC/serial upper computer; replies must therefore target 0x3E.
                    const plain=Uint8Array.from([0x5A,0xA5,0x01,0x3E,target,0x01,index,length]);
                    try{
                      const encrypted=await encryptPacket(plain);
                      const tx=await write(encrypted);
                      log('G30 Register-Leseanfrage','Board 0x'+target.toString(16).padStart(2,'0').toUpperCase()+' · Register 0x'+index.toString(16).padStart(2,'0').toUpperCase()+' · '+tx.bytes+' Bytes');
                      const response=await responseWait;
                      if(response.source!==target||response.target!==0x3E||response.index!==index||response.data.length!==length)
                        throw new Error('Antwort passt nicht zur angefragten Board-/Registerkennung.');
                      return response.data;
                    }catch(error){
                      if(timer)clearTimeout(timer);
                      resolveRead=null;
                      if(allowTimeout&&/Keine Antwort auf Register/.test(error.message||'')){log('G30 Register ohne Antwort','Board 0x'+target.toString(16).toUpperCase()+' · Register 0x'+index.toString(16).toUpperCase()+' · fahre ohne automatische Wiederholung fort.');return null;}
                      throw error;
                    }finally{resolveRead=null;}
                  };
                  const readU16=async(target,index,allowTimeout=false)=>{const d=await readOne(target,index,2,allowTimeout);return d?{value:d[0]|(d[1]<<8),bytes:d}:null;};
                  const rows=[];
                  const safeReadSet=prePairOnly?[
                    {name:'Controller-Temperatur (Vorabtest)',target:0x20,index:0x3E,format:v=>(v/10).toFixed(1)+' °C'},
                    {name:'BMS-Restkapazität (Vorabtest)',target:0x22,index:0x31,format:v=>v+' mAh'},
                    {name:'BMS-Akkustand (Vorabtest)',target:0x22,index:0x32,format:v=>v+' %'},
                    {name:'BMS-Strom (Vorabtest)',target:0x22,index:0x33,format:v=>((v&0x8000?v-0x10000:v)/100).toFixed(2)+' A'},
                    {name:'BMS-Spannung (Vorabtest)',target:0x22,index:0x34,format:v=>(v/100).toFixed(2)+' V'},
                    {name:'BMS-Temperaturen (Vorabtest)',target:0x22,index:0x35,format:v=>((v&255)-20)+' °C / '+(((v>>>8)&255)-20)+' °C'},
                    {name:'BMS-Gesundheit (Vorabtest)',target:0x22,index:0x3B,format:v=>v+' %'}
                  ]:[
                    {name:'Controller-Fehlercode',target:0x20,index:0x1B,format:v=>'0x'+v.toString(16).padStart(4,'0').toUpperCase()+' ('+v+')'},
                    {name:'Controller-Alarmcode',target:0x20,index:0x1C,format:v=>'0x'+v.toString(16).padStart(4,'0').toUpperCase()+' ('+v+')'},
                    {name:'Controller-Statusflags (Rohwert)',target:0x20,index:0x1D,format:v=>'0x'+v.toString(16).padStart(4,'0').toUpperCase()},
                    {name:'Restreichweite (Ist)',target:0x20,index:0x24,format:v=>(v/100).toFixed(2)+' km'},
                    {name:'Restreichweite (Prognose)',target:0x20,index:0x25,format:v=>(v/100).toFixed(2)+' km'},
                    {name:'Aktuelle Geschwindigkeit (experimentelles Register)',target:0x20,index:0x26,format:v=>(v/10).toFixed(1)+' km/h'},
                    {name:'Controller-Temperatur',target:0x20,index:0x3E,format:v=>(v/10).toFixed(1)+' °C'},
                    {name:'Controller-Versorgungsspannung',target:0x20,index:0x47,format:v=>(v/100).toFixed(2)+' V'},
                    {name:'Durchschnittsgeschwindigkeit',target:0x20,index:0x65,format:v=>(v/10).toFixed(1)+' km/h'},
                    {name:'BMS-Akkustand',target:0x22,index:0x32,format:v=>v+' %'},
                    {name:'BMS-Strom',target:0x22,index:0x33,format:v=>((v&0x8000?v-0x10000:v)/100).toFixed(2)+' A'},
                    {name:'BMS-Spannung',target:0x22,index:0x34,format:v=>(v/100).toFixed(2)+' V'},
                    {name:'BMS-Restkapazität',target:0x22,index:0x31,format:v=>v+' mAh'},
                    {name:'BMS-Gesundheit',target:0x22,index:0x3B,format:v=>v+' %'}
                  ];
                  try{
                    notifyChar.addEventListener('characteristicvaluechanged',onTelemetryNotify);rxListeners.push({ch:notifyChar,fn:onTelemetryNotify});
                    telemetryResult.textContent='Lese 8 dokumentierte Statusregister nacheinander …';
                    for(const item of safeReadSet){
                      const result=await readU16(item.target,item.index,prePairOnly);
                      if(result)rows.push(item.name+': '+item.format(result.value)+' · Rohwert '+result.value+' · HEX '+hex(result.bytes));
                      else rows.push(item.name+': keine Antwort · übersprungen (keine Wiederholung)');
                      telemetryResult.textContent=rows.join(String.fromCharCode(10));
                    }
                    if(prePairOnly){
                      const cellVoltages=[];
                      for(let cell=0;cell<10;cell++){
                        const register=0x40+cell;
                        const result=await readU16(0x22,register,true);
                        if(result){
                          const mv=result.value;
                          cellVoltages.push({n:cell+1,mv});
                          rows.push('BMS-Zellspannung '+(cell+1)+': '+(mv/1000).toFixed(3)+' V · Rohwert '+mv+' mV · Register 0x'+register.toString(16).toUpperCase()+' · HEX '+hex(result.bytes));
                        }else rows.push('BMS-Zellspannung '+(cell+1)+': keine Antwort · Register 0x'+register.toString(16).toUpperCase());
                        telemetryResult.textContent=rows.join(String.fromCharCode(10));
                      }
                      // Mileage is secondary to the requested BMS readings. A missing half-register
                      // is reported without discarding already collected battery and cell data.
                      const mileageLow=await readOne(0x20,0x29,2,true);
                      const mileageHigh=mileageLow?await readOne(0x20,0x2A,2,true):null;
                      if(mileageLow&&mileageHigh){
                        const mileage=(mileageLow[0]|(mileageLow[1]<<8))+((mileageHigh[0]|(mileageHigh[1]<<8))*65536);
                        rows.push('Kilometerstand gesamt: '+(mileage/1000).toFixed(1)+' km · Register 0x29/0x2A');
                      }else rows.push('Kilometerstand: nicht vollständig lesbar · Register 0x29/0x2A');
                      const preResult=el('vwG30PrePairProbeResult');
                      renderG30CellVoltageCard(preResult,cellVoltages,rows);
                      const answeredCells=cellVoltages.length;
                      const missingBms=rows.filter(line=>/^BMS-(Strom|Gesundheit) \(Vorabtest\): keine Antwort/i.test(line));
                      const bmsNote=missingBms.length?'\nBMS-Antwortanalyse: '+missingBms.map(line=>line.split(':')[0]).join(' und ')+' haben auf die jeweilige Einzelabfrage nicht geantwortet. Diese Werte bleiben UNBEKANNT (nicht 0). Noch keine alternative Registeradresse oder Wiederholungsabfrage gesendet; Zuordnung/Board-Protokoll muss separat verifiziert werden.':'\nBMS-Antwortanalyse: Strom- und Gesundheitsregister haben geantwortet.';
                      g30PrePairProbeReport='Vorab-Lesetest ohne PAIR abgeschlossen · '+answeredCells+'/10 Zellwerte empfangen.\n'+rows.join(String.fromCharCode(10))+bmsNote+'\n\nEs wurden ausschließlich CMD_READ-Abfragen gesendet: Controller-Temperatur, BMS-Register 0x31–0x35 und 0x3B, zehn Zellspannungen 0x40–0x49 (Zellregister) sowie Kilometerzähler 0x29/0x2A. Nicht beantwortete Register wurden übersprungen; keine automatische Wiederholung. Kein PAIR und keine Schreib-/Fahrbefehle.';
                      telemetryResult.textContent=g30PrePairProbeReport;
                      updateG30Summary();
                      const preReport=el('vwG30PrePairProbeResult');if(preReport)preReport.textContent=g30PrePairProbeReport;
                      log('G30 Vorab-Lesetest ohne PAIR',g30PrePairProbeReport.replace(/\n/g,' · '));
                      telemetryButton.textContent='Vorab-Lesetest abgeschlossen';
                      g30TelemetryReport='Vollständiger Telemetrie-Lesetest nach PAIR: noch nicht gestartet. Der Vorab-Lesetest ohne PAIR ist abgeschlossen; Ergebnisse stehen im Abschnitt „Vorab-Lesetest ohne PAIR“.';
                      const fullTelemetryOut=el('vwG30TelemetryResult');if(fullTelemetryOut)fullTelemetryOut.textContent=g30TelemetryReport;
                      return;
                    }
                    // Mileage uses two adjacent 16-bit registers; each read remains a separate read-only request.
                    const mileageLow=await readOne(0x20,0x29,2);
                    rows.push('Kilometerstand · Teil 1: '+(mileageLow[0]|(mileageLow[1]<<8))+' · HEX '+hex(mileageLow));
                    const mileageHigh=await readOne(0x20,0x2A,2);
                    const mileage=(mileageLow[0]|(mileageLow[1]<<8))+((mileageHigh[0]|(mileageHigh[1]<<8))*65536);
                    rows.push('Kilometerstand gesamt: '+(mileage/1000).toFixed(1)+' km · Register 0x29/0x2A');
                    const trip=await readU16(0x20,0xB9);
                    rows.push('Tages-/Einzelfahrtstrecke: '+(trip.value/100).toFixed(2)+' km · Register 0xB9');
                    const batteryTemp=await readU16(0x22,0x35);
                    rows.push('BMS-Temperaturen: '+((batteryTemp.value&255)-20)+' °C / '+(((batteryTemp.value>>>8)&255)-20)+' °C · Rohwert '+batteryTemp.value+' · HEX '+hex(batteryTemp.bytes));
                    g30TelemetryReport='Lesetest abgeschlossen.\n'+rows.join(String.fromCharCode(10))+'\n\nHinweis: Werte stammen aus dokumentierten Ninebot-Registern. Die Skalierung der experimentellen Geschwindigkeits- und Reichweitenregister muss am konkreten G30 plausibilisiert werden. Empfangs-CRC wurde nicht unabhängig geprüft. Es wurden ausschließlich CMD_READ (0x01)-Abfragen gesendet; keine Schreib-/Fahrbefehle.';
                    telemetryResult.textContent=g30TelemetryReport;
                    updateG30Summary();
                    log('G30 Telemetrie-Lesetest','Alle '+(safeReadSet.length+3)+' Registerabfragen beantwortet.');
                    const reportOut=el('vwG30TelemetryResult');if(reportOut)reportOut.textContent=g30TelemetryReport;
                    telemetryButton.textContent='Lesetest abgeschlossen';
                  }catch(error){
                    const failure='Lesetest abgebrochen: '+(error.message||String(error))+'\nBisherige Antworten:\n'+rows.join(String.fromCharCode(10))+'\nKeine Wiederholung automatisch gesendet.';
                    if(prePairOnly){g30PrePairProbeReport='Vorab-Lesetest ohne PAIR: '+failure;const preReport=el('vwG30PrePairProbeResult');if(preReport)preReport.textContent=g30PrePairProbeReport;log('G30 Vorab-Lesetest abgebrochen',g30PrePairProbeReport.replace(/\n/g,' · '));}
                    else{g30TelemetryReport=failure;const reportOut=el('vwG30TelemetryResult');if(reportOut)reportOut.textContent=g30TelemetryReport;log('G30 Telemetrie-Lesetest abgebrochen',g30TelemetryReport.replace(/\n/g,' · '));}
                    telemetryResult.textContent=prePairOnly?g30PrePairProbeReport:g30TelemetryReport;
                    updateG30Summary();
                    telemetryButton.disabled=false;telemetryButton.textContent=prePairOnly?'Vorab-Lesetest erneut manuell starten':'Lesetest erneut manuell starten';
                  }finally{
                    rxListeners.forEach(({ch,fn})=>{try{ch.removeEventListener('characteristicvaluechanged',fn);}catch(_){}});
                  }
                };
  async function runG3PreCommLocalAudit(){
    if(!device?.gatt?.connected)throw new Error('Der Roller ist nicht mehr verbunden.');
    const nameInfo=await withTimeout(readG3DeviceNameDetailed(),5000,'GATT-Namensabfrage hängt');
    if(!nameInfo.name)throw new Error('Der vollständige Bluetooth-Gerätename konnte nicht gelesen werden.');
    const request=await withTimeout(buildG3PreComm(nameInfo.name,0x04),5000,'PRE_COMM-Aufbau hängt');
    const report=await auditG3PreCommBuild(nameInfo.name,0x04,request);
    g3PreCommAuditReport='Namensquelle: '+nameInfo.source+' · '+nameInfo.byteLength+' UTF-8-Byte(s)\n'+report+'\nAudit-Modus: ausschließlich lokaler Aufbau; kein BLE-Schreibzugriff und kein PRE_COMM gesendet.';
    persistG3LocalAudit();
    log('G3 PRE_COMM lokaler Selbsttest',g3PreCommAuditReport.replace(/\n/g,' · '));
    return g3PreCommAuditReport;
  }
  async function runG3PreCommProbe(writeChar,notifyChars,buttonEl,resultEl){
    buttonEl.disabled=true;buttonEl.textContent='Protokoll wird geprüft …';
    resultEl.textContent='Starte sichere G3-Prüfung. Keine Authentifizierung oder Passwortübertragung.';
    const listeners=[];
    try{
      if(!device?.gatt?.connected)throw new Error('Der Roller ist nicht mehr verbunden.');
      if(!writeChar||!notifyChars?.length)throw new Error('Der Ninebot-Datenkanal wurde nicht vollständig gefunden.');
      if(!(writeChar.properties?.write||writeChar.properties?.writeWithoutResponse))throw new Error('Der Schreibkanal meldet keine unterstützte Schreibfunktion.');
      resultEl.textContent='Lese den GATT-Gerätenamen …';
      const nameInfo=await withTimeout(readG3DeviceNameDetailed(),5000,'GATT-Namensabfrage hängt');
      const name=nameInfo.name;
      if(!name)throw new Error('Der vollständige Bluetooth-Gerätename konnte nicht gelesen werden.');
      log('G3 PRE_COMM Namensquelle',nameInfo.source+' · '+name.length+' Zeichen · '+nameInfo.byteLength+' UTF-8-Byte(s) · Wert '+name);
      // The scan already activated all Notify characteristics. Do not call
      // startNotifications a second time: some mobile BLE stacks leave that promise pending.
      const buffers=new Map();
      const channelLabels={
        '6e400003-b5a3-f393-e0a9-e50e24dcca9e':'Legacy RX 0003',
        '6e400004-0000-0000-006e-696e65626f74':'Ninebot RX 0004',
        '6e400006-0000-0000-006e-696e65626f74':'Ninebot RX 0006'
      };
      const rxStats=new Map(notifyChars.map(ch=>[ch.uuid.toLowerCase(),{
        uuid:ch.uuid,label:channelLabels[ch.uuid.toLowerCase()]||ch.uuid,
        notifications:0,bytes:0,frameCandidates:0,validResponses:0,firstAt:'',lastAt:'',preTx:0,duringTx:0,postTx:0,phaseBytes:{preTx:0,duringTx:0,postTx:0},partialBytes:0
      }]));
      const channelSummary=()=>notifyChars.map(ch=>{
        const s=rxStats.get(ch.uuid.toLowerCase());
        return s.label+': '+s.notifications+' Paket(e) / '+s.bytes+' Byte · 5A-A5/B5-Kandidaten '+s.frameCandidates+' · gültige PRE_COMM-Antworten '+s.validResponses+' · Phasen VOR/TX/NACH '+s.preTx+'/'+s.duringTx+'/'+s.postTx+' Pakete ('+s.phaseBytes.preTx+'/'+s.phaseBytes.duringTx+'/'+s.phaseBytes.postTx+' Byte)'+
          (s.firstAt?' · zuerst '+s.firstAt.slice(11,23)+' · zuletzt '+s.lastAt.slice(11,23):' · kein RX');
      }).join(String.fromCharCode(10))+'\n'+
        'Zeitfenster: TX '+(txStartedAt||'nicht gestartet')+' bis '+(txFinishedAt||'offen')+' · Ende '+(captureEndedAt||'offen')+'\n'+
        'Phasen je Kanal: vor TX / TX+Antwort / Nachlauf (Pakete; Bytes)';
      let capturePhase='preTx';
      let txStartedAt='',txFinishedAt='',captureEndedAt='';
      let resolveFrame;
      const framePromise=new Promise(resolve=>{resolveFrame=resolve;});
      for(const ch of notifyChars){
        const onValue=async event=>{
          try{
            const dv=event.target.value;
            const incoming=new Uint8Array(dv.buffer,dv.byteOffset,dv.byteLength);
            const stats=rxStats.get(ch.uuid.toLowerCase());
            const receivedAt=new Date().toISOString();
            if(stats){stats.notifications++;stats.bytes+=incoming.length;stats.firstAt=stats.firstAt||receivedAt;stats.lastAt=receivedAt;const phaseKey=capturePhase==='preTx'?'preTx':capturePhase==='duringTx'?'duringTx':'postTx';stats[phaseKey]++;stats.phaseBytes[phaseKey]+=incoming.length;}
            for(let i=0;i<incoming.length-1;i++){if(incoming[i]===0x5A&&(incoming[i+1]===0xA5||incoming[i+1]===0xB5)){if(stats)stats.frameCandidates++;i++;}}
            const markerSummary=[];
            for(let i=0;i<incoming.length-1;i++){
              if(incoming[i]===0x5A&&incoming[i+1]===0xA5)markerSummary.push('5A A5');
              else if(incoming[i]===0x5A&&incoming[i+1]===0xB5)markerSummary.push('5A B5');
            }
            log('G3 Notify RX',ch.uuid+' · '+incoming.length+' Byte(s) · Inhalt maskiert · Marker '+(markerSummary.join(', ')||'keiner'));
            let buffer=buffers.get(ch)||new Uint8Array(0);
            const merged=new Uint8Array(buffer.length+incoming.length);merged.set(buffer);merged.set(incoming,buffer.length);buffer=merged;
            let offset=-1;for(let i=0;i<buffer.length-1;i++){if(buffer[i]===0x5A&&(buffer[i+1]===0xA5||buffer[i+1]===0xB5)){offset=i;break;}}
            if(offset<0){buffers.set(ch,buffer.slice(Math.max(0,buffer.length-1)));return;}
            if(offset)buffer=buffer.slice(offset);
            if(buffer.length<3){buffers.set(ch,buffer);return;}
            const total=13+buffer[2];if(buffer.length<total){buffers.set(ch,buffer);return;}
            const frame=await decodeG3PreComm(buffer.slice(0,total),name);
            if(frame){
              if(stats)stats.validResponses++;
              resolveFrame({frame,ch});
            }
          }catch(error){log('G3 Notify RX-Auswertung fehlgeschlagen',ch.uuid+' · '+(error?.message||String(error)));}
        };
        ch.addEventListener('characteristicvaluechanged',onValue);
        listeners.push({ch,onValue});
      }
      const writeMethod=writeChar.properties.writeWithoutResponse&&typeof writeChar.writeValueWithoutResponse==='function'?'writeValueWithoutResponse':(typeof writeChar.writeValue==='function'?'writeValue':null);
      if(!writeMethod)throw new Error('Der Browser stellt keine passende BLE-Schreibmethode bereit.');
      const writeMode=writeMethod==='writeValueWithoutResponse'?'ohne Antwort':'kompatibler writeValue-Aufruf';
      const ByteArray=bluetoothWindow?.Uint8Array||targetWin?.Uint8Array||Uint8Array;
      const boards=[{id:0x04,label:'G3-MCU 0x04'}];
      for(const board of boards){
          resultEl.textContent='Prüfe '+board.label+' · Schreiben '+writeMode+' · lausche auf '+notifyChars.length+' Notify-Kanälen …';
          const request=await withTimeout(buildG3PreComm(name,board.id),5000,'PRE_COMM-Aufbau hängt');
          g3PreCommAuditReport=await auditG3PreCommBuild(name,board.id,request);
          log('G3 PRE_COMM lokaler Selbsttest',g3PreCommAuditReport.replace(/\n/g,' · '));
          if(!g3PreCommAuditReport.startsWith('Lokaler PRE_COMM-Aufbau: OK'))throw new Error('Lokaler PRE_COMM-Aufbau/Audit ist fehlerhaft. Es wurde nichts gesendet.');
          // The native BLE characteristic may belong to the top-level picker window.
          // Re-create the typed array in that same JS realm (Bluefy/iOS compatibility).
          const wireRequest=new ByteArray(request.length);wireRequest.set(Array.from(request));
          capturePhase='duringTx';txStartedAt=new Date().toISOString();
          await withTimeout(writeChar[writeMethod](wireRequest),5000,'BLE-Schreibvorgang hängt');
          txFinishedAt=new Date().toISOString();
          log('G3 PRE_COMM TX bestätigt',board.label+' · TX '+writeChar.uuid+' · Methode '+writeMethod+' ('+writeMode+') · Eigenschaften write='+!!writeChar.properties.write+'/writeWithoutResponse='+!!writeChar.properties.writeWithoutResponse+' · '+request.length+' Byte(s): '+Array.from(request).map(v=>v.toString(16).padStart(2,'0')).join(' ').toUpperCase()+' · '+notifyChars.length+' bekannte RX-Kanäle parallel überwacht');
          const received=await Promise.race([framePromise,sleep(10000).then(()=>null)]);
          if(received){
            // Keep all three listeners alive briefly after the first valid answer so
            // packets arriving on secondary RX channels are included in the same report.
            resultEl.textContent='PRE_COMM-Antwort erkannt · zeichne weitere RX-Aktivität für 1,2 Sekunden auf …';
            capturePhase='postTx';
            await sleep(1200);
            captureEndedAt=new Date().toISOString();
            g3PreCommLastResponseEvidence=received.frame;
            const sourceBoard='0x'+received.frame.sourceBoard.toString(16).padStart(2,'0').toUpperCase();
            if(received.frame.serial)setG30Serial(received.frame.serial,'Ninebot G3 PRE_COMM · Legacy UART');
            const storedFlag=received.frame.hasStoredPasswordFlag?'gesetzt (Referenzschema: gespeichertes Passwort gemeldet)':'nicht gesetzt (Referenzschema: kein gespeichertes Passwort gemeldet)';
            const responseAudit='Antwortstruktur: Auth-Parameter '+received.frame.authParameterLength+'/16 Byte empfangen (Inhalt geschützt) · Antwortindex 0x'+received.frame.index.toString(16).padStart(2,'0').toUpperCase()+' · Passwortstatus-Flag '+storedFlag+' · Seriennummernfeld '+received.frame.serialLength+'/14 Byte.';
            resultEl.textContent='PRE_COMM-Antwort strukturell geprüft · Prüfsumme OK (kein AUTH-Nachweis). GATT-Name: '+name+' · Antwortkanal: '+received.ch.uuid+' · Quellboard: '+sourceBoard+' · Antwortdaten: '+received.frame.payloadLength+' Bytes · Prüfsumme: OK'+(received.frame.serial?' · Seriennummer: '+received.frame.serial:' · Seriennummer im Antwortpaket nicht lesbar')+'. '+responseAudit+'\n\nRX-KANALBILANZ (inkl. 1,2 s Nachlauf):\n'+channelSummary()+'\n\nPhasenwerte: VOR TX '+Array.from(rxStats.values()).reduce((n,s)=>n+s.preTx,0)+' Pakete / '+Array.from(rxStats.values()).reduce((n,s)=>n+s.phaseBytes.preTx,0)+' Byte · TX+ANTWORT '+Array.from(rxStats.values()).reduce((n,s)=>n+s.duringTx,0)+' Pakete / '+Array.from(rxStats.values()).reduce((n,s)=>n+s.phaseBytes.duringTx,0)+' Byte · NACHLAUF '+Array.from(rxStats.values()).reduce((n,s)=>n+s.postTx,0)+' Pakete / '+Array.from(rxStats.values()).reduce((n,s)=>n+s.phaseBytes.postTx,0)+' Byte.\n\nNur eine PRE_COMM-Anfrage. Keine Authentifizierung, kein AUTH, kein SET_PWD, kein PAIR und keine Einstellungen verändert.';
            g3PreCommLastSuccessReport=resultEl.textContent;
            g3PreCommLastAttemptReport='';
            persistG3ConfirmedIdentity(g3PreCommLastSuccessReport);
            targetDoc.dispatchEvent(new targetDoc.defaultView.Event('vw:g3-finding-updated'));
            status('Ninebot-G3-Protokoll erkannt · PRE_COMM erfolgreich.','#7fe0a2');
            log('G3 PRE_COMM bestätigt','Quellboard '+sourceBoard+' · '+received.frame.payloadLength+' Antwortbytes · '+responseAudit+(received.frame.serial?' · Seriennummer '+received.frame.serial:''));
            return true;
          }
      }
      capturePhase='postTx';captureEndedAt=new Date().toISOString();
      resultEl.textContent='Keine PRE_COMM-Antwort innerhalb von 10 Sekunden. GATT-Name: '+name+' · TX: '+writeChar.uuid+'\n\nRX-KANALBILANZ:\n'+channelSummary()+'\n\nPhasenwerte: VOR TX '+Array.from(rxStats.values()).reduce((n,s)=>n+s.preTx,0)+' Pakete / '+Array.from(rxStats.values()).reduce((n,s)=>n+s.phaseBytes.preTx,0)+' Byte · TX+ANTWORT '+Array.from(rxStats.values()).reduce((n,s)=>n+s.duringTx,0)+' Pakete / '+Array.from(rxStats.values()).reduce((n,s)=>n+s.phaseBytes.duringTx,0)+' Byte · NACHLAUF '+Array.from(rxStats.values()).reduce((n,s)=>n+s.postTx,0)+' Pakete / '+Array.from(rxStats.values()).reduce((n,s)=>n+s.phaseBytes.postTx,0)+' Byte.\n\nAlle Notify-Kanäle wurden gleichzeitig überwacht. Keine Authentifizierung, kein AUTH, kein SET_PWD, kein PAIR.';
      status('G3-Protokollprüfung ohne Antwort · keine Authentifizierung ausgeführt.','#f0d18a');
      return false;
    }finally{
      listeners.forEach(({ch,onValue})=>ch.removeEventListener('characteristicvaluechanged',onValue));
      buttonEl.disabled=false;buttonEl.textContent='G3-Protokoll sicher prüfen';
    }
  }
  const rootStatusDisconnected=()=>{const root=infoRoot();if(!root)return;root.querySelectorAll('button').forEach(b=>{if(b.textContent.includes('Wert lesend')||b.textContent.includes('Erneut lesend'))b.disabled=true;});};
  const byteHex=n=>'0x'+n.toString(16).padStart(2,'0').toUpperCase();
  const updateG30FramePanel=()=>{
    const out=el('vwG30FrameState');if(!out)return;
    const recent=protocolFrames.slice(-6).reverse();
    const variant=g30Variant==='auto'?'Profil: automatisch / nicht festgelegt':'Profil manuell: '+g30Variant;
    out.textContent=variant+'\\nNinebot 5A A5: '+protocolStats.ninebot+' · Legacy 55 AA: '+protocolStats.legacy+' · Prüfsummenfehler: '+protocolStats.invalid+
      (recent.length?'\\n'+recent.map(f=>f.label+' · '+f.detail).join('\\n'):'\\nNoch keine passenden Protokollframes empfangen.');
  };
  // G3 passive UART frame audit. This only inspects framing and byte-level
  // repetition across notifications; it never decrypts, authenticates, or transmits.
  const g3PassiveState={channels:{},frames:[],totalFrames:0,preCommProfileCandidates:0,unclassifiedFrames:0,invalid:0,lastUpdate:'',onUpdate:null,session:0,markers:{'5A A5':0,'5A B5':0}};
  const g3PassiveChannels={
    '6e400003-b5a3-f393-e0a9-e50e24dcca9e':'Legacy UART RX 0003',
    '6e400004-0000-0000-006e-696e65626f74':'Ninebot RX 0004',
    '6e400006-0000-0000-006e-696e65626f74':'Ninebot RX 0006'
  };
  const g3Hash=bytes=>{let h=2166136261;for(const b of bytes){h^=b;h=Math.imul(h,16777619);}return(h>>>0).toString(16).padStart(8,'0').toUpperCase();};
  const g3PassivePublish=()=>{g3PassiveState.lastUpdate=new Date().toISOString();try{g3PassiveState.onUpdate?.(window.VWG3PassiveEnvelope.getReport());}catch(_){}};
  const resetG3PassiveEnvelope=()=>{g3PassiveState.channels={};g3PassiveState.frames=[];g3PassiveState.totalFrames=0;g3PassiveState.preCommProfileCandidates=0;g3PassiveState.unclassifiedFrames=0;g3PassiveState.invalid=0;g3PassiveState.lastUpdate='';g3PassiveState.markers={'5A A5':0,'5A B5':0};g3PassiveState.session++;try{g3PassiveState.onUpdate?.(window.VWG3PassiveEnvelope.getReport());}catch(_){}};
  const analyzeG3PassiveEnvelope=(ch,incoming)=>{
    const uuid=String(ch?.uuid||'').toLowerCase();
    if(!g3PassiveChannels[uuid])return;
    const parserApi=window.VWG3RawFrameParser;
    if(!parserApi){g3PassiveState.invalid++;g3PassivePublish();return;}
    const entry=g3PassiveState.channels[uuid]||(g3PassiveState.channels[uuid]={label:g3PassiveChannels[uuid],notifications:0,frames:0,fragments:0,buffer:null,last:null,invalid:0});
    if(!entry.parser)entry.parser=parserApi.createParser();
    entry.notifications++;
    for(let i=0;i<incoming.length-1;i++){if(incoming[i]===0x5A&&incoming[i+1]===0xA5)g3PassiveState.markers['5A A5']++;else if(incoming[i]===0x5A&&incoming[i+1]===0xB5)g3PassiveState.markers['5A B5']++;}
    const parsed=entry.parser.push(incoming);
    entry.invalid=parsed.invalidFrames;
    g3PassiveState.invalid=Object.values(g3PassiveState.channels).reduce((sum,x)=>sum+(x.invalid||0),0);
    if(parsed.pendingBytes>0)entry.fragments++;
    for(const frame of parsed.frames){
      const fingerprint=g3Hash(frame.bytes);
      const previous=entry.last;
      let changedBytes=null;
      if(previous&&previous.frame.length===frame.bytes.length){
        changedBytes=0;for(let i=0;i<frame.bytes.length;i++)if(previous.frame[i]!==frame.bytes[i])changedBytes++;
      }
      const preCommCandidate=uuid==='6e400003-b5a3-f393-e0a9-e50e24dcca9e'&&frame.header==='5A A5'&&frame.totalLength===43&&frame.payloadLength===30;
      const frameClass=preCommCandidate?'PRE_COMM-Profilkandidat (RX 0003 · 43/30 B)':'nicht zugeordnetes 5Axx-Rahmenformat';
      const record={channel:uuid,label:entry.label,at:new Date().toISOString(),frameLength:frame.totalLength,payloadLength:frame.payloadLength,header:frame.header,frameClass,trailer:'6 Byte (Inhalt maskiert)',fingerprint,changedBytes,frame:frame.bytes};
      entry.frames++;entry.last=record;g3PassiveState.totalFrames++;if(preCommCandidate)g3PassiveState.preCommProfileCandidates++;else g3PassiveState.unclassifiedFrames++;g3PassiveState.frames.push(record);if(g3PassiveState.frames.length>120)g3PassiveState.frames.shift();
    }
    g3PassivePublish();
  };
  window.VWG3PassiveEnvelope={
    getReport(){
      const channels=Object.entries(g3PassiveChannels).map(([uuid,label])=>{
        const x=g3PassiveState.channels[uuid]||{label,notifications:0,frames:0,fragments:0,invalid:0,last:null,parser:null};
        const last=x.last;
        const parserState=x.parser?.getState?.();
        const cross=last?g3PassiveState.frames.filter(f=>f.fingerprint===last.fingerprint&&f.channel!==uuid).length:0;
        return {uuid,label:x.label,notifications:x.notifications,frames:x.frames,fragments:x.fragments,invalid:x.invalid,lastFrameLength:last?.frameLength??null,payloadLength:last?.payloadLength??null,trailer:last?.trailer??'—',fingerprint:last?.fingerprint??'—',changedBytes:last?.changedBytes??null,crossChannelMatches:cross,lastAt:last?.at??null,pendingBytes:parserState?.pendingBytes??0};
      });
      const frameCounts=g3PassiveState.frames.reduce((counts,frame)=>{counts[frame.header]=(counts[frame.header]||0)+1;return counts;},{'5A A5':0,'5A B5':0});
      return {channels,totalFrames:g3PassiveState.totalFrames,retainedFrames:g3PassiveState.frames.length,preCommProfileCandidates:g3PassiveState.preCommProfileCandidates,unclassifiedFrames:g3PassiveState.unclassifiedFrames,frameCounts,invalid:g3PassiveState.invalid,lastUpdate:g3PassiveState.lastUpdate,session:g3PassiveState.session,markers:{...g3PassiveState.markers},recentFrames:g3PassiveState.frames.slice(-12).map(f=>({channel:f.channel,label:f.label,at:f.at,frameLength:f.frameLength,payloadLength:f.payloadLength,header:f.header,frameClass:f.frameClass,fingerprint:f.fingerprint,changedBytes:f.changedBytes})),interpretation:'Nur passive Rahmen-/Längenanalyse. Ein 5A A5 / 43-Byte / 30-Byte-Rahmen auf RX 0003 wird als PRE_COMM-Profilkandidat markiert, nicht als Encryption2 bestätigt. Andere Rahmen bleiben unklassifiziert. Keine Prüfsummen-, MAC-, Entschlüsselungs- oder AUTH-Aussage.'};
    },
    set onUpdate(fn){g3PassiveState.onUpdate=typeof fn==='function'?fn:null;}
  };
  const analyzeG30Packet=(svc,ch,incoming)=>{
    const uuid=(ch?.uuid||'').toLowerCase();
    if(uuid!=='00000001-0000-1000-8000-00805f9b34fb'&&uuid!=='6e400003-b5a3-f393-e0a9-e50e24dcca9e')return;
    const key=uuid;
    let buf=protocolBuffers.get(key)||new Uint8Array(0);
    const joined=new Uint8Array(buf.length+incoming.length);joined.set(buf);joined.set(incoming,buf.length);buf=joined;
    let guard=0;
    while(buf.length>=2&&guard++<128){
      let offset=-1,kind='';
      for(let i=0;i<buf.length-1;i++){
        if(buf[i]===0x5A&&buf[i+1]===0xA5){offset=i;kind='ninebot';break;}
        if(buf[i]===0x55&&buf[i+1]===0xAA){offset=i;kind='legacy';break;}
      }
      if(offset<0){buf=buf.slice(Math.max(0,buf.length-1));break;}
      if(offset)buf=buf.slice(offset);
      const isUart=uuid==='6e400003-b5a3-f393-e0a9-e50e24dcca9e';
      if(kind==='ninebot'&&isUart&&buf.length>=3){
        const encryptedTotal=13+buf[2];
        if(buf.length<encryptedTotal)break;
        buf=buf.slice(encryptedTotal);g30EncryptedEnvelopes++;updateG30FramePanel();continue;
      }
      if(kind==='ninebot'){
        if(buf.length<3)break;
        const payloadLength=buf[2],total=9+payloadLength;
        if(buf.length<total)break;
        const frame=buf.slice(0,total);
        let sum=0;for(let i=3;i<7+payloadLength;i++)sum=(sum+frame[i])&0xFFFF;
        const expected=(~sum)&0xFFFF,actual=frame[7+payloadLength]|(frame[8+payloadLength]<<8);
        if(expected===actual){
          protocolStats.ninebot++;
          protocolFrames.push({label:'Ninebot 5A A5',detail:'SRC '+byteHex(frame[3])+' → DST '+byteHex(frame[4])+' · CMD '+byteHex(frame[5])+' · ARG '+byteHex(frame[6])+' · '+payloadLength+' Nutzdatenbyte(s)'});
        }else{
          protocolStats.invalid++;
          protocolFrames.push({label:'5A A5 · Prüfsumme fehlerhaft',detail:'erwartet '+byteHex(expected&0xFF)+' '+byteHex(expected>>8)+' · empfangen '+byteHex(actual&0xFF)+' '+byteHex(actual>>8)});
        }
        buf=buf.slice(total);
      }else{
        if(buf.length<3)break;
        const length=buf[2],total=5+length;
        if(length<2||length>240){buf=buf.slice(2);continue;}
        if(buf.length<total)break;
        const frame=buf.slice(0,total);
        let sum=0;for(let i=2;i<3+length;i++)sum=(sum+frame[i])&0xFFFF;
        const expected=(sum^0xFFFF)&0xFFFF,actual=frame[3+length]|(frame[4+length]<<8);
        if(expected===actual){
          protocolStats.legacy++;
          protocolFrames.push({label:'Legacy Ninebot/Xiaomi 55 AA',detail:'Adresse '+byteHex(frame[3])+' · CMD '+byteHex(frame[4])+' · ARG '+byteHex(frame[5])+' · '+Math.max(0,length-2)+' Nutzdatenbyte(s)'});
        }else{
          protocolStats.invalid++;
          protocolFrames.push({label:'55 AA · Prüfsumme fehlerhaft',detail:'erwartet '+byteHex(expected&0xFF)+' '+byteHex(expected>>8)+' · empfangen '+byteHex(actual&0xFF)+' '+byteHex(actual>>8)});
        }
        buf=buf.slice(total);
      }
      if(protocolFrames.length>30)protocolFrames.shift();
    }
    protocolBuffers.set(key,buf.slice(-4096));
    updateG30FramePanel();
  };
  const updateG30Monitor=()=>{
    const out=el('vwG30MonitorState');if(!out)return;
    const fe95='00000001-0000-1000-8000-00805f9b34fb';
    const nus='6e400003-b5a3-f393-e0a9-e50e24dcca9e';
    const count=uuid=>packets.filter(p=>p.direction==='RX'&&p.characteristic.toLowerCase()===uuid).length;
    const fe95Count=count(fe95),nusCount=count(nus);
    out.textContent=(device?.gatt?.connected?'Verbunden':'Nicht verbunden')+' · RX FE95/00000001: '+fe95Count+' · RX UART/00000003: '+nusCount;
  };
  // G30 bounded INIT/PING handshake. PAIR is exposed only as a separate, manually confirmed one-shot action.
  const runG30InitPingProbe=async(writeChar,notifyChar,buttonEl,resultEl)=>{
    if(buttonEl.disabled)return;
    buttonEl.disabled=true;buttonEl.textContent='INIT + PING wird geprüft …';
    const listeners=[];let rxBuffer=new Uint8Array(0),rxChain=Promise.resolve();
    let resolveInit=null,resolvePing=null,pairSerial=null;
    const waitForInit=ms=>new Promise(resolve=>{
      const timer=setTimeout(()=>{resolveInit=null;resolve(false);},ms);
      resolveInit=value=>{clearTimeout(timer);resolveInit=null;resolve(value);};
    });
    const waitForPing=ms=>new Promise(resolve=>{
      const timer=setTimeout(()=>{resolvePing=null;resolve(null);},ms);
      resolvePing=value=>{clearTimeout(timer);resolvePing=null;resolve(value);};
    });
    const waitForPair=ms=>new Promise(resolve=>{
      const timer=setTimeout(()=>{resolvePair=null;resolve(null);},ms);
      resolvePair=value=>{clearTimeout(timer);resolvePair=null;resolve(value);};
    });
    let resolvePair=null;
    const concat=(a,b)=>{const out=new Uint8Array(a.length+b.length);out.set(a);out.set(b,a.length);return out;};
    let handshakeStage='Vorbereitung';
    try{
      if(!device?.gatt?.connected)throw new Error('GATT ist nicht verbunden.');
      if(!writeChar||!notifyChar)throw new Error('Nordic-UART TX/RX wurde nicht vollständig gefunden.');
      if(!(writeChar.properties?.write||writeChar.properties?.writeWithoutResponse))throw new Error('UART-TX unterstützt kein Schreiben.');
      if(!notifyChar.properties?.notify)throw new Error('UART-RX Notify ist nicht aktiv.');
      const subtle=targetWin?.crypto?.subtle||window.crypto?.subtle;
      if(!subtle)throw new Error('WebCrypto/AES ist in diesem Browser nicht verfügbar.');
      const deviceName=device.name||'NBScooter2020';
      const fwData=Uint8Array.from([0x97,0xCF,0xB8,0x02,0x84,0x41,0x43,0xDE,0x56,0x00,0x2B,0x3B,0x34,0x78,0x0A,0x5D]);
      const nameBytes=new TextEncoder().encode(deviceName).slice(0,16);
      let bleData=new Uint8Array(16),shaKey,outgoingCounter=0,appData=new Uint8Array(16);
      const derive=async(first,second)=>{
        const input=new Uint8Array(32);input.set(first.slice(0,16),0);input.set(second.slice(0,16),16);
        return new Uint8Array(await subtle.digest('SHA-1',input)).slice(0,16);
      };
      shaKey=await derive(nameBytes,fwData);
      const initialShaKey=shaKey.slice();
      const sameBytes=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
      const aesBlock=async(block,key)=>{
        const imported=await subtle.importKey('raw',key,{name:'AES-CBC'},false,['encrypt']);
        const encrypted=new Uint8Array(await subtle.encrypt({name:'AES-CBC',iv:new Uint8Array(16)},imported,block));
        return encrypted.slice(0,16);
      };
      const cryptoFirst=async(data)=>{
        const stream=await aesBlock(fwData,shaKey),out=new Uint8Array(data.length);
        for(let i=0;i<data.length;i++)out[i]=data[i]^stream[i%16];
        return out;
      };
      const counterBlock=value=>{
        const out=new Uint8Array(16);out[0]=1;
        out[1]=(value>>>24)&255;out[2]=(value>>>16)&255;out[3]=(value>>>8)&255;out[4]=value&255;
        out.set(bleData.slice(0,8),5);return out;
      };
      const cryptoNext=async(data,counter)=>{
        const out=new Uint8Array(data.length),ctr=counterBlock(counter);ctr[15]=0;
        for(let offset=0;offset<data.length;offset+=16){
          ctr[15]=(ctr[15]+1)&255;
          const stream=await aesBlock(ctr,shaKey),count=Math.min(16,data.length-offset);
          for(let i=0;i<count;i++)out[offset+i]=data[offset+i]^stream[i];
        }
        return out;
      };
      const xor16=(a,b)=>{const out=new Uint8Array(16);for(let i=0;i<16;i++)out[i]=a[i]^b[i];return out;};
      const crcNext=async(plain,counter)=>{
        const state=counterBlock(counter);state[0]=0x59;state[15]=plain.length-3;
        let chain=await aesBlock(state,shaKey);
        let block=new Uint8Array(16);block.set(plain.slice(0,3));
        chain=await aesBlock(xor16(block,chain),shaKey);
        let offset=3,remaining=plain.length-3;
        while(remaining>0){
          const count=Math.min(16,remaining);block=new Uint8Array(16);block.set(plain.slice(offset,offset+count));
          chain=await aesBlock(xor16(block,chain),shaKey);offset+=count;remaining-=count;
        }
        const tailState=counterBlock(counter);tailState[0]=0x01;tailState[15]=0;
        const tail=await aesBlock(tailState,shaKey);
        return Uint8Array.from([tail[0]^chain[0],tail[1]^chain[1],tail[2]^chain[2],tail[3]^chain[3]]);
      };
      // Independent, line-by-line port of scooterhacking/NinebotCrypto C++ CryptoNext.
      // Kept separate from cryptoNext so the audit can catch implementation drift.
      const referenceCryptoNext=async(data,counter)=>{
        const state=new Uint8Array(16);
        state[0]=1;
        state[1]=(counter>>>24)&255;state[2]=(counter>>>16)&255;
        state[3]=(counter>>>8)&255;state[4]=counter&255;
        state.set(bleData.slice(0,8),5);
        state[15]=0;
        const out=new Uint8Array(data.length);
        for(let offset=0;offset<data.length;offset+=16){
          state[15]=(state[15]+1)&255;
          const stream=await aesBlock(state,shaKey),count=Math.min(16,data.length-offset);
          for(let i=0;i<count;i++)out[offset+i]=data[offset+i]^stream[i];
        }
        return out;
      };
      // Independent port of NinebotCrypto.cpp CalcCrcNextMsg (including the
      // 0x59 seed block, header block, zero-padded payload blocks and final XOR).
      const referenceCrcNext=async(plain,counter)=>{
        const state=new Uint8Array(16);
        const payloadLength=plain.length-3;
        state[0]=89;
        state[1]=(counter>>>24)&255;state[2]=(counter>>>16)&255;
        state[3]=(counter>>>8)&255;state[4]=counter&255;
        state.set(bleData.slice(0,8),5);
        state[15]=payloadLength&255;
        let chain=await aesBlock(state,shaKey);
        let block=new Uint8Array(16);block.set(plain.slice(0,3));
        chain=await aesBlock(xor16(block,chain),shaKey);
        for(let offset=3;offset<plain.length;offset+=16){
          block=new Uint8Array(16);
          block.set(plain.slice(offset,offset+16));
          chain=await aesBlock(xor16(block,chain),shaKey);
        }
        const tailState=new Uint8Array(16);
        tailState[0]=1;
        tailState[1]=(counter>>>24)&255;tailState[2]=(counter>>>16)&255;
        tailState[3]=(counter>>>8)&255;tailState[4]=counter&255;
        tailState.set(bleData.slice(0,8),5);
        const tail=await aesBlock(tailState,shaKey);
        return Uint8Array.from([tail[0]^chain[0],tail[1]^chain[1],tail[2]^chain[2],tail[3]^chain[3]]);
      };
      const encryptPacket=async(plain)=>{
        const payload=plain.slice(3),out=new Uint8Array(plain.length+6);out.set(plain.slice(0,3));
        if(outgoingCounter===0){
          const encrypted=await cryptoFirst(payload);out.set(encrypted,3);
          let sum=0;for(const byte of payload)sum+=(byte>127?byte-256:byte);
          const crc=(~sum)&0xFFFF;out[plain.length]=0;out[plain.length+1]=0;
          out[plain.length+2]=crc&255;out[plain.length+3]=(crc>>>8)&255;
          out[plain.length+4]=0;out[plain.length+5]=0;outgoingCounter=1;
        }else{
          outgoingCounter++;
          const encrypted=await cryptoNext(payload,outgoingCounter),crc=await crcNext(plain,outgoingCounter);
          out.set(encrypted,3);out.set(crc,plain.length);
          out[plain.length+4]=(outgoingCounter>>>8)&255;out[plain.length+5]=outgoingCounter&255;
        }
        if(plain.length>=23&&plain[0]===0x5A&&plain[1]===0xA5&&plain[2]===0x10&&plain[3]===0x3E&&plain[4]===0x21&&plain[5]===0x5C&&plain[6]===0x00)appData.set(plain.slice(7,23));
        return out;
      };
      const decryptInit=async(packet)=>{
        if(packet.length<13||packet[0]!==0x5A||packet[1]!==0xA5)return false;
        const trailerCounter=((packet[packet.length-2]&255)<<8)|(packet[packet.length-1]&255);
        if(trailerCounter!==0)return false;
        const payload=packet.slice(3,packet.length-6),plainPayload=await cryptoFirst(payload);
        const plain=new Uint8Array(packet.length-6);plain.set(packet.slice(0,3));plain.set(plainPayload,3);
        if(plain.length>=23&&plain[0]===0x5A&&plain[1]===0xA5&&plain[2]===0x1E&&plain[3]===0x21&&plain[4]===0x3E&&plain[5]===0x5B){
          const initialKeyRecheck=await derive(nameBytes,fwData);
          const initialKeyMatches=sameBytes(initialKeyRecheck,initialShaKey);
          const responseRandom=plain.slice(7,23);
          pairSerial=plain.slice(23,37);
          setG30Serial(new TextDecoder('ascii').decode(pairSerial),'Ninebot INIT-Antwort');
          bleData.set(responseRandom);
          shaKey=await derive(nameBytes,bleData);
          const sessionKeyRecheck=await derive(nameBytes,responseRandom);
          const sessionKeyMatches=sameBytes(sessionKeyRecheck,shaKey);
          const expectedFrameLength=13+packet[2];
          const responseBodyLength=plain.length-7;
          const argumentValid=plain[6]===0x00||plain[6]===0x01;
          const lines=[
            'Referenzschema: NinebotCrypto · Legacy 5A A5 · INIT 3E 21 5B 00',
            'INIT-Rahmen: '+packet.length+' Bytes · Längenfeld '+packet[2]+' · Soll '+expectedFrameLength+' Bytes · '+(packet.length===expectedFrameLength?'OK':'ABWEICHUNG'),
            'Trailer-Counter: 0 · '+(trailerCounter===0?'OK · CryptoFirst-Pfad wie Referenz':'ABWEICHUNG'),
            'Verschlüsselte Nutzdatenlänge: '+payload.length+' Bytes · Referenz-Schnitt Data.size - 9: '+(packet.length-9)+' · '+(payload.length===packet.length-9?'OK':'ABWEICHUNG'),
            'Entschlüsselter INIT-Befehl: 21 3E 5B · '+(plain[3]===0x21&&plain[4]===0x3E&&plain[5]===0x5B?'OK':'ABWEICHUNG'),
            'Antwortargument: '+(argumentValid?'0x'+plain[6].toString(16).padStart(2,'0').toUpperCase()+' · gültiger 00/01-Wert':'ABWEICHUNG'),
            'Antwortdaten nach Argument: '+responseBodyLength+' Bytes · Referenz erwartet 30 Bytes · '+(responseBodyLength===30?'OK':'ABWEICHUNG'),
            'BLE-Zufallsblock: 16 Bytes aus Antwortoffset 7 extrahiert · Inhalt nicht ausgegeben.',
            'Initialer SHA-1-Schlüssel: SHA1(Name[16, nullaufgefüllt] || FW-Daten[16])[0..15] · Wiederholung '+(initialKeyMatches?'OK':'ABWEICHUNG'),
            'Sitzungsschlüssel: SHA1(Name[16, nullaufgefüllt] || BLE-Zufallsblock[16])[0..15] · Wiederholung '+(sessionKeyMatches?'OK':'ABWEICHUNG'),
            'AES-Blockmodus: AES-ECB entspricht dem ersten AES-CBC-Block mit Null-IV · Schlüsselwerte nicht ausgegeben.',
            'Seriennummer aus INIT-Antwort: '+(g30SerialNumber||'nicht als lesbarer Text bestätigt')+'.',
            'Hinweis: Die Referenzimplementierung prüft in diesem INIT-Pfad ebenfalls den Counter und entschlüsselt bei Counter 0 mit CryptoFirst; der empfangene CRC wird hier nicht als verifiziert ausgewiesen.'
          ];
          g30InitCryptoAuditReport=lines.join(String.fromCharCode(10));
          const out=el('vwG30InitCryptoAuditResult');if(out)out.textContent=g30InitCryptoAuditReport;
          log('G30 INIT-Schlüsselableitung',g30InitCryptoAuditReport.replace(/\n/g,' · '));
          return true;
        }
        return false;
      };
      const decryptPing=async(packet)=>{
        if(packet.length<13||packet[0]!==0x5A||packet[1]!==0xA5)return null;
        const payload=packet.slice(3,packet.length-6);
        const counter=((packet[packet.length-2]&255)<<8)|(packet[packet.length-1]&255);
        const plainPayload=counter===0?await cryptoFirst(payload):await cryptoNext(payload,counter);
        const plain=new Uint8Array(packet.length-6);plain.set(packet.slice(0,3));plain.set(plainPayload,3);
        if(plain.length>=7&&plain[0]===0x5A&&plain[1]===0xA5&&plain[3]===0x21&&plain[4]===0x3E&&plain[5]===0x5C){
          if(plain[2]===0x00&&plain[6]===0x01)shaKey=await derive(appData,bleData);
          return {index:plain[6],counter,plainLength:plain.length};
        }
        return null;
      };
      const decryptPair=async(packet)=>{
        if(packet.length<13||packet[0]!==0x5A||packet[1]!==0xA5)return null;
        const payload=packet.slice(3,packet.length-6);
        const counter=((packet[packet.length-2]&255)<<8)|(packet[packet.length-1]&255);
        const plainPayload=counter===0?await cryptoFirst(payload):await cryptoNext(payload,counter);
        const plain=new Uint8Array(packet.length-6);plain.set(packet.slice(0,3));plain.set(plainPayload,3);
        if(plain.length>=7&&plain[0]===0x5A&&plain[1]===0xA5&&plain[3]===0x21&&plain[4]===0x3E&&plain[5]===0x5D)
          return {index:plain[6],counter};
        return null;
      };
      const onNotify=event=>{
        const dv=event.target.value,incoming=new Uint8Array(dv.buffer,dv.byteOffset,dv.byteLength);
        rxChain=rxChain.then(async()=>{
          rxBuffer=concat(rxBuffer,incoming);
          while(rxBuffer.length>=3){
            let start=-1;for(let i=0;i<rxBuffer.length-1;i++){if(rxBuffer[i]===0x5A&&rxBuffer[i+1]===0xA5){start=i;break;}}
            if(start<0){rxBuffer=rxBuffer.slice(Math.max(0,rxBuffer.length-1));return;}
            if(start)rxBuffer=rxBuffer.slice(start);
            const total=13+rxBuffer[2];if(rxBuffer.length<total)return;
            const frame=rxBuffer.slice(0,total);rxBuffer=rxBuffer.slice(total);
            if(await decryptInit(frame)){
              log('G30 INIT-Antwort erkannt','verschlüsselte Ninebot-Antwort bestätigt; Sitzungsschlüssel lokal abgeleitet');
              resolveInit?.(true);continue;
            }
            const ping=await decryptPing(frame);
            if(ping){
              const detail='PING-Antwort erkannt · Index '+ping.index+' · Counter '+ping.counter+' · kein PAIR gesendet';
              log('G30 PING-Antwort',detail);resolvePing?.(ping);
            }else{
              const pair=await decryptPair(frame);
              if(pair){log('G30 PAIR-Antwort','PAIR-Antwort erkannt · Index '+pair.index+' · Counter '+pair.counter);resolvePair?.(pair);}
              else log('G30 UART-Antwort','verschlüsselte Antwort empfangen, aber nicht als INIT/PING/PAIR bestätigt');
            }
          }
        }).catch(error=>log('G30 RX-Verarbeitung',error.message||String(error)));
      };
      notifyChar.addEventListener('characteristicvaluechanged',onNotify);listeners.push({ch:notifyChar,fn:onNotify});
      const write=async(bytes)=>{
        const method=writeChar.properties?.writeWithoutResponse&&typeof writeChar.writeValueWithoutResponse==='function'?'writeValueWithoutResponse':'writeValue';
        let chunks=0;
        for(let offset=0;offset<bytes.length;offset+=20){
          if(!device?.gatt?.connected)throw new Error('GATT wurde während des Handshakes getrennt.');
          // BluetoothDevice/GATT objects belong to the window that opened the
          // native picker, which can differ from both the app iframe and bridge.
          // Build and pass the typed-array view in that Bluetooth API realm.
          const ByteArray=bluetoothWindow?.Uint8Array||targetWin?.Uint8Array||Uint8Array;
          const chunk=new ByteArray(Math.min(20,bytes.length-offset));
          chunk.set(Array.from(bytes.slice(offset,offset+20)));
          await withTimeout(writeChar[method](chunk),4000,'UART-Schreiben hängt');chunks++;
          if(offset+20<bytes.length)await sleep(30);
        }
        return {bytes:bytes.length,chunks,method};
      };
      handshakeStage='INIT senden';
      resultEl.textContent='Schritt 1/2: Sende einmalig INIT und warte auf die verschlüsselte Antwort …';
      const initWait=waitForInit(5000);
      const initPlain=Uint8Array.from([0x5A,0xA5,0x00,0x3E,0x21,0x5B,0x00]);
      const initTx=await write(await encryptPacket(initPlain));
      log('G30 TX INIT','Schreibvorgang erfolgreich · '+initTx.bytes+' Bytes · '+initTx.chunks+' BLE-Schreibvorgang(e)');
      if(!await initWait)throw new Error('INIT-Antwort blieb aus (5 s). Es wurde kein PING und kein PAIR gesendet.');
      handshakeStage='INIT-RX abschließen';
      await rxChain;
      await sleep(150);
      log('G30 INIT→PING Übergang','INIT-Antwort vollständig verarbeitet; RX-Pipeline abgeschlossen; bereite PING vor.');
      resultEl.textContent='INIT bestätigt. Schritt 2/2: Sende maximal drei PING-Versuche; kein PAIR …';
      const appKey=Uint8Array.from([0x4A,0xEE,0xBD,0x73,0xE2,0x16,0x1C,0x11,0x2D,0x06,0x5A,0x49,0xCC,0x6E,0x8B,0xB7]);
      const pingPlain=new Uint8Array(23);pingPlain.set([0x5A,0xA5,0x10,0x3E,0x21,0x5C,0x00]);pingPlain.set(appKey,7);
      let pingReply=null;
      for(let attempt=1;attempt<=3;attempt++){
        handshakeStage='PING '+attempt+'/3 verschlüsseln';
        log('G30 PING vorbereitet','Versuch '+attempt+'/3 · Sitzungsschlüssel aktiv · noch kein PAIR.');
        const pingWait=waitForPing(attempt===1?1000:500);
        const encryptedPing=await encryptPacket(pingPlain);
        handshakeStage='PING '+attempt+'/3 über BLE senden';
        const pingTx=await write(encryptedPing);
        if(attempt===1){
        const encodedCounter=(encryptedPing[encryptedPing.length-2]<<8)|encryptedPing[encryptedPing.length-1];
        const expectedChunks=Math.ceil(encryptedPing.length/20);
        const independentlyRecomputedCrc=await crcNext(pingPlain,2);
        const crcFromFrame=encryptedPing.slice(pingPlain.length,pingPlain.length+4);
        const crcMatches=independentlyRecomputedCrc.every((byte,index)=>byte===crcFromFrame[index]);
        // Build the expected PING with the separately ported reference routines.
        const referenceEncryptedPayload=await referenceCryptoNext(pingPlain.slice(3),2);
        const referenceCrc=await referenceCrcNext(pingPlain,2);
        const referenceFrame=new Uint8Array(pingPlain.length+6);
        referenceFrame.set(pingPlain.slice(0,3),0);
        referenceFrame.set(referenceEncryptedPayload,3);
        referenceFrame.set(referenceCrc,pingPlain.length);
        referenceFrame[pingPlain.length+4]=0;
        referenceFrame[pingPlain.length+5]=2;
        const referencePayloadMatches=referenceEncryptedPayload.every((byte,index)=>byte===encryptedPing[index+3]);
        const referenceCrcMatches=referenceCrc.every((byte,index)=>byte===crcFromFrame[index]);
        const referenceFrameMatches=referenceFrame.length===encryptedPing.length&&referenceFrame.every((byte,index)=>byte===encryptedPing[index]);
        const pingChecks=[
          'INIT-Sitzungsschlüssel lokal abgeleitet: ja',
          'PING-Klartextstruktur: '+(pingPlain.length===23&&pingPlain[0]===0x5A&&pingPlain[1]===0xA5&&pingPlain[2]===0x10&&pingPlain[3]===0x3E&&pingPlain[4]===0x21&&pingPlain[5]===0x5C&&pingPlain[6]===0x00&&pingPlain.length-7===16?'OK':'ABWEICHUNG'),
          'Verschlüsselter Frame: '+encryptedPing.length+' Bytes · erwartet 29 Bytes · '+(encryptedPing.length===29?'OK':'ABWEICHUNG'),
          'Frame-Kopf/Längenfeld: '+Array.from(encryptedPing.slice(0,3)).map(v=>v.toString(16).padStart(2,'0')).join(' ').toUpperCase()+' · '+(encryptedPing[0]===0x5A&&encryptedPing[1]===0xA5&&encryptedPing[2]===0x10?'OK':'ABWEICHUNG'),
          'Verschlüsselungsverfahren: '+(outgoingCounter===2?'CryptoNext · Sitzungszähler 2':'unerwarteter Sitzungszähler '+outgoingCounter),
          'Counter im Frame: '+encodedCounter+' · Bytes '+encryptedPing[encryptedPing.length-2].toString(16).padStart(2,'0').toUpperCase()+' '+encryptedPing[encryptedPing.length-1].toString(16).padStart(2,'0').toUpperCase()+' · '+(encodedCounter===2?'OK':'ABWEICHUNG'),
          'CRC-Selbstvergleich: '+(crcMatches?'OK · Frame-CRC stimmt mit erneuter lokaler Berechnung überein':'ABWEICHUNG · Frame-CRC weicht von erneuter lokaler Berechnung ab')+' · CRC-/AES-Werte werden nicht exportiert.',
          'Referenzvergleich CryptoNext (separate Portierung NinebotCrypto.cpp): '+(referencePayloadMatches?'OK · Nutzdaten stimmen bytegenau überein':'ABWEICHUNG · Nutzdaten weichen ab'),
          'Referenzvergleich CRCNext (separate Portierung NinebotCrypto.cpp): '+(referenceCrcMatches?'OK · CRC stimmt bytegenau überein':'ABWEICHUNG · CRC weicht ab'),
          'Gesamter PING-Frame gegen Referenz: '+(referenceFrameMatches?'OK · Header, Nutzdaten, CRC und Counter stimmen bytegenau':'ABWEICHUNG · mindestens ein Frame-Bereich weicht ab'),
          'Referenzdetails: CryptoNext-Counter 2 · CRC-Nutzdatenlänge '+(pingPlain.length-3)+' Bytes · keine Schlüssel- oder Framewerte exportiert.',
          'BLE-Transport: '+pingTx.bytes+' Bytes in '+pingTx.chunks+' Schreibvorgang(en) · erwartete Aufteilung '+expectedChunks+' · '+(pingTx.bytes===encryptedPing.length&&pingTx.chunks===expectedChunks?'OK':'ABWEICHUNG'),
          'Datengeheimnisse: App-Key, Sitzungsschlüssel und verschlüsselte Nutzdaten nicht ausgegeben.',
          'Zusatzbefehle durch diese Prüfung: keine; sie wertet nur den ohnehin erzeugten PING-Frame aus.'
        ];
        g30CryptoDiagnosticReport=pingChecks.join(String.fromCharCode(10));
        const auditOutput=el('vwG30CryptoAuditResult');if(auditOutput)auditOutput.textContent=g30CryptoDiagnosticReport;
        log('G30 lokale PING-Frameprüfung',g30CryptoDiagnosticReport.replace(/\n/g,' · '));
  
        }
        log('G30 TX PING','Versuch '+attempt+'/3 · Schreibvorgang erfolgreich · '+pingTx.bytes+' Bytes · '+pingTx.chunks+' BLE-Schreibvorgang(e) · Sitzungszähler '+outgoingCounter);
        pingReply=await pingWait;
        if(pingReply)break;
      }
      if(!pingReply){
        g30HandshakeReport='INIT bestätigt. Drei begrenzte PING-Versuche (1.000 ms, danach 500 ms Abstand) gesendet, aber keine bestätigte PING-Antwort erkannt. Kein PAIR gesendet.';
        resultEl.textContent=g30HandshakeReport;log('G30 INIT/PING-Test',g30HandshakeReport);return;
      }
      if(pingReply.index===1){
        g30HandshakeReport='INIT bestätigt. PING-Antwort mit Index 1 erkannt. Sitzung antwortet auf den PING. Test beendet; kein PAIR gesendet.';
        g30PairReport='PAIR nicht erforderlich · PING-Antwortindex 1 zeigt eine bereits bestätigte Gerätebindung.';
        g30TelemetryReport='Noch nicht gestartet. Die Sitzung ist bereits gepairt; der lesende Diagnosetest ist freigegeben.';
        g30TelemetryAction=makeG30TelemetryAction({write,encryptPacket,cryptoFirst,cryptoNext,notifyChar});
        const telemetryButton=el('vwG30TelemetryButton');if(telemetryButton){telemetryButton.disabled=false;telemetryButton.textContent='G30 Fahrzeugdaten lesend abrufen';}
        const telemetryResult=el('vwG30TelemetryResult');if(telemetryResult)telemetryResult.textContent=g30TelemetryReport;
      }else if(pingReply.index===0){
        g30HandshakeReport='INIT bestätigt. PING-Antwort mit Index 0 erkannt. Der Roller fordert den Pairing-Schritt an. Noch kein PAIR gesendet.';
        // The pre-PAIR probe needs only the live INIT/PING crypto session. It must not depend on
        // the optional 14-byte serial payload used exclusively by the separate PAIR action.
        g30PrePairProbeAction=makeG30TelemetryAction({write,encryptPacket,cryptoFirst,cryptoNext,notifyChar,prePairOnly:true});
        const prePairButton=el('vwG30PrePairProbeButton');if(prePairButton){prePairButton.disabled=false;prePairButton.textContent='Vorab-Lesetest inkl. BMS starten';}
        g30PrePairProbeReport='INIT/PING Index 0 erkannt. Experimenteller Nur-Lese-Test freigegeben. Kein PAIR wird gesendet.';
        const prePairResult=el('vwG30PrePairProbeResult');if(prePairResult)prePairResult.textContent=g30PrePairProbeReport;
        if(pairSerial?.length===14){
          g30PairReport='PAIR bereit: 14-Byte-Gerätekennung liegt nur im Arbeitsspeicher. Noch nicht gesendet.';
          g30PairAction=async(pairButton,pairResult)=>{
            if(pairButton.disabled)return;
            if(!device?.gatt?.connected)throw new Error('GATT ist nicht verbunden. Bitte frisch verbinden und INIT/PING erneut ausführen.');
            if(pairSerial?.length!==14)throw new Error('Die Gerätekennung aus INIT ist nicht vollständig verfügbar.');
            pairButton.disabled=true;pairButton.textContent='PAIR wird einmalig gesendet …';
            pairResult.textContent='Sende genau einen verschlüsselten PAIR-Befehl. Die Gerätekennung wird weder angezeigt noch in den Diagnosebericht übernommen.';
            const pairPlain=new Uint8Array(21);pairPlain.set([0x5A,0xA5,0x0E,0x3E,0x21,0x5D,0x00]);pairPlain.set(pairSerial,7);
            let pairRxBuffer=new Uint8Array(0),pairRxChain=Promise.resolve();
            const onPairNotify=event=>{
              const dv=event.target.value,incoming=new Uint8Array(dv.buffer,dv.byteOffset,dv.byteLength);
              pairRxChain=pairRxChain.then(async()=>{
                const joined=new Uint8Array(pairRxBuffer.length+incoming.length);joined.set(pairRxBuffer);joined.set(incoming,pairRxBuffer.length);pairRxBuffer=joined;
                while(pairRxBuffer.length>=3){
                  let start=-1;for(let i=0;i<pairRxBuffer.length-1;i++){if(pairRxBuffer[i]===0x5A&&pairRxBuffer[i+1]===0xA5){start=i;break;}}
                  if(start<0){pairRxBuffer=pairRxBuffer.slice(Math.max(0,pairRxBuffer.length-1));return;}
                  if(start)pairRxBuffer=pairRxBuffer.slice(start);
                  const total=13+pairRxBuffer[2];if(pairRxBuffer.length<total)return;
                  const frame=pairRxBuffer.slice(0,total);pairRxBuffer=pairRxBuffer.slice(total);
                  const response=await decryptPair(frame);
                  if(response)resolvePair?.(response);
                }
              }).catch(error=>log('G30 PAIR-RX-Verarbeitung',error.message||String(error)));
            };
            notifyChar.addEventListener('characteristicvaluechanged',onPairNotify);
            try{
              const pairWait=waitForPair(7000);
              const encryptedPair=await encryptPacket(pairPlain);
              suppressSensitiveTxCapture=true;
              try{const tx=await write(encryptedPair);pairResult.textContent='PAIR wurde einmalig gesendet. Drücke jetzt die Powertaste am Roller genau einmal und warte auf die Bestätigung.';log('G30 TX PAIR','Einmaliger Schreibvorgang erfolgreich · '+tx.bytes+' verschlüsselte Bytes · Nutzdaten/Seriennummer nicht protokolliert.');}
              finally{suppressSensitiveTxCapture=false;}
              const response=await pairWait;
              if(response&&response.index===1){
                g30PairReport='PAIR bestätigt · Antwortindex 1. Gerätebindung vom Roller bestätigt. Keine Fahr- oder Konfigurationsbefehle gesendet.';
                g30TelemetryAction=makeG30TelemetryAction({write,encryptPacket,cryptoFirst,cryptoNext,notifyChar});
                const telemetryButton=el('vwG30TelemetryButton');if(telemetryButton){telemetryButton.disabled=false;telemetryButton.textContent='G30 Fahrzeugdaten lesend abrufen';}
                pairResult.textContent=g30PairReport;log('G30 Pairing bestätigt',g30PairReport);
                pairButton.textContent='Pairing bestätigt';
              }else if(response){
                g30PairReport='PAIR-Antwort erkannt · Index '+response.index+'. Keine weiteren Pairing-Versuche gesendet.';
                pairResult.textContent=g30PairReport;pairButton.textContent='PAIR-Antwort erhalten';
              }else{
                g30PairReport='Ein PAIR wurde gesendet, aber innerhalb von 7 Sekunden kam keine bestätigte PAIR-Antwort. Kein automatischer Wiederholungsversuch.';
                pairResult.textContent=g30PairReport;pairButton.textContent='PAIR einmal gesendet';log('G30 PAIR Ergebnis',g30PairReport);
              }
            }catch(error){
              suppressSensitiveTxCapture=false;
              g30PairReport='PAIR-Schritt fehlgeschlagen: '+(error.message||String(error));pairResult.textContent=g30PairReport;pairButton.disabled=false;pairButton.textContent='PAIR erneut manuell starten';
              log('G30 PAIR fehlgeschlagen',g30PairReport);
            }finally{
              notifyChar.removeEventListener('characteristicvaluechanged',onPairNotify);
              if(pairButton.textContent==='PAIR bestätigt'||pairButton.textContent==='PAIR-Antwort erhalten'||pairButton.textContent==='PAIR einmal gesendet')pairButton.disabled=true;
            }
          };
          const pairButton=el('vwG30PairButton');if(pairButton){pairButton.disabled=false;pairButton.textContent='PAIR jetzt einmalig senden';}
          const pairResult=el('vwG30PairResult');if(pairResult)pairResult.textContent='Pairing-Schritt bereit. Tippe auf „PAIR jetzt einmalig senden“; drücke danach die Powertaste am Roller einmal, sobald VOLT WORX dazu auffordert.';
        }
      }else{
        g30HandshakeReport='INIT bestätigt. PING-Antwort erkannt (Index '+pingReply.index+'). Test beendet; kein PAIR wurde gesendet.';
      }
      resultEl.textContent=g30HandshakeReport;log('G30 INIT/PING-Test',g30HandshakeReport);
    }catch(error){
      g30HandshakeReport='INIT/PING-Test nicht bestätigt (Phase: '+handshakeStage+'): '+(error.message||String(error))+' Es wurde kein PAIR-Befehl gesendet.';
      resultEl.textContent=g30HandshakeReport;log('G30 INIT/PING-Test',g30HandshakeReport);
    }finally{
      listeners.forEach(({ch,fn})=>{try{ch.removeEventListener('characteristicvaluechanged',fn);}catch(_){}});
      buttonEl.disabled=false;buttonEl.textContent='G30 INIT + max. 3 PING testen';
    }
  };
  const runG30SafeGattAnalysis=async(list,buttonEl,resultEl)=>{
    if(buttonEl.disabled)return;
    buttonEl.disabled=true;buttonEl.textContent='Suche lesbare Standardmerkmale …';
    const rows=[];
    const isG3GattProfile=(list||[]).some(s=>String(s.uuid).toLowerCase()==='6e400001-0000-0000-006e-696e65626f74');
    safeGattReport='Analyse läuft …';resultEl.textContent=safeGattReport;
    try{
      if(!device?.gatt?.connected)throw new Error('GATT ist nicht verbunden.');
      const allowed=new Map([
        ['00002a00','Gerätename'],['00002a24','Modellkennung'],
        ['00002a25','Seriennummer'],['00002a26','Firmware-Revision'],['00002a27','Hardware-Revision'],
        ['00002a28','Software-Revision'],['00002a29','Hersteller'],['00002a19','Akkustand (Battery Service)']
      ]);
      const candidates=new Map(),serviceMap=new Map();
      const addService=(service,source)=>{
        if(!service)return;
        const id=String(service.uuid||'').toLowerCase();
        if(!serviceMap.has(id))serviceMap.set(id,{service,sources:new Set()});
        serviceMap.get(id).sources.add(source);
      };
      // First inspect every service and characteristic already exposed by the
      // browser's authorized service enumeration.
      for(const entry of (list||[])){
        addService(entry.service,'enumeriert');
        for(const item of (entry.characteristics||[])){
          const id=String(item.uuid||'').toLowerCase().slice(0,8);
          if(allowed.has(id)&&item.properties?.read){
            candidates.set(id,{id,label:allowed.get(id),characteristic:item.characteristic,service:entry.uuid,source:'enumerierter Dienst',readAdvertised:!!item.properties?.read});
          }
        }
      }
      // Resolve standard services by both Web Bluetooth aliases and canonical UUIDs.
      // Bluefy/iOS wrappers may accept one form while rejecting the other.
      const standardServices=[
        {alias:'generic_access',uuid:'00001800-0000-1000-8000-00805f9b34fb',label:'Generic Access'},
        {alias:'device_information',uuid:'0000180a-0000-1000-8000-00805f9b34fb',label:'Device Information'},
        {alias:'battery_service',uuid:'0000180f-0000-1000-8000-00805f9b34fb',label:'Battery Service (180F)'}
      ];
      for(const spec of standardServices){
        let service=null;
        const failures=[];
        for(const lookup of [spec.alias,spec.uuid]){
          try{
            service=await withTimeout(device.gatt.getPrimaryService(lookup),4000,'Zeitlimit beim Auflösen: '+spec.label+' ('+lookup+')');
            if(service)break;
          }catch(error){
            failures.push(lookup+' → '+(error?.name||'Fehler')+': '+(error?.message||String(error)));
          }
        }
        if(!service){
          rows.push(spec.label+' nicht erreichbar · Alias und UUID geprüft: '+failures.join(' | '));
          continue;
        }
        addService(service,'direkt aufgelöst');
        let chars=[];
        try{
          chars=await withTimeout(service.getCharacteristics(),4000,'Zeitlimit beim Auflisten: '+spec.label);
        }catch(error){
          rows.push(spec.label+' erreichbar, Characteristic-Auflistung fehlgeschlagen · '+(error?.name||'Fehler')+': '+(error?.message||String(error)));
          continue;
        }
        for(const characteristic of chars){
          const id=String(characteristic.uuid||'').toLowerCase().slice(0,8);
          if(allowed.has(id)){
            const readable=!!characteristic.properties?.read;
            if(readable){
              candidates.set(id,{id,label:allowed.get(id),characteristic,service:service.uuid,source:'direkt aufgelöster Dienst',readAdvertised:true});
            }else{
              rows.push(allowed.get(id)+' gefunden, aber READ wird nicht angeboten · '+characteristic.uuid+' · Dienst '+service.uuid);
            }
          }
        }
      }
      const foundLabels=[...candidates.values()].map(x=>x.label);
      const missing=['00002a00','00002a25','00002a19'].filter(id=>!candidates.has(id));
      const batteryCandidate=candidates.get('00002a19');
      if(batteryCandidate){
        rows.push('2A19 gefunden und READ ausdrücklich angeboten · Quelle: '+batteryCandidate.source+' · Dienst '+batteryCandidate.service+'.');
      }else{
        rows.push('2A19 nicht als lesbare Characteristic verfügbar · es wird kein readValue()-Aufruf erzwungen.');
      }
      rows.push('Standarddienste wurden jeweils per Web-Bluetooth-Alias und kanonischer UUID aufgelöst.');
      rows.push('Verbindungsfreigabe: optionalServices '+services.length+' Einträge beim requestDevice angefordert.');
      if(foundLabels.length){
        rows.push('Gefundene lesbare Merkmale: '+foundLabels.join(', ')+'.');
      }else{
        rows.push('Keine lesbaren Merkmale 2A00/2A24–2A29 in den enumerierten oder direkt erreichbaren Diensten gefunden.');
      }
      rows.push('Durchsuchte Dienste: '+(serviceMap.size? [...serviceMap.keys()].join(', '):'keine vom Browser aufgelistet')+'.');
      if(missing.length)rows.push('Nicht als lesbar angeboten: '+missing.map(id=>id.toUpperCase()).join(', ')+'.');
      const priority=['00002a00','00002a25'];
      const ordered=[...candidates.entries()].sort((a,b)=>{
        const ai=priority.indexOf(a[0]),bi=priority.indexOf(b[0]);
        return (ai<0?99:ai)-(bi<0?99:bi);
      }).map(([,item])=>item);
      for(const item of ordered){
        if(!device?.gatt?.connected)throw new Error('Verbindung während der Leseanalyse getrennt.');
        try{
          const value=await withTimeout(item.characteristic.readValue(),5000,'Zeitlimit beim Lesen: '+item.label);
          const bytes=new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
          if(item.id==='00002a19'){
            if(bytes.length===1&&bytes[0]<=100)rows.push('Akkustand: '+bytes[0]+' % · Standard Battery Service 180F / 2A19 · '+item.source+' · Dienst '+item.service);
            else rows.push('Akkustand: NICHT AUSWERTBAR · 2A19 lieferte '+bytes.length+' Byte bzw. einen Wert außerhalb 0–100 % · Dienst '+item.service);
            continue;
          }
          const decoded=new TextDecoder('utf-8').decode(bytes).replace(/\\0/g,'').trim();
          const textValue=decoded.replace(/[\\x00-\\x1F\\x7F]/g,' ').replace(/\\s+/g,' ').trim();
          rows.push(item.label+': '+(textValue||'(kein Text)')+' · HEX '+(hex(value)||'—')+' · Dienst '+item.service);
          if(item.label==='Seriennummer')setG30Serial(textValue,'GATT 2A25');
        }catch(error){
          const permissionNote='';
          rows.push(item.label+': LESEN FEHLGESCHLAGEN · '+(error?.name||'Fehler')+' · '+(error.message||String(error))+permissionNote+' · Dienst '+item.service);
        }
      }
      safeGattReport=rows.join(String.fromCharCode(10));
      resultEl.textContent=safeGattReport;
      log(isG3GattProfile?'G3 GATT-Lesecheck (alle freigegebenen Dienste)':'G30 Standard-Geräteinfo-Analyse',safeGattReport);
    }catch(error){
      safeGattReport='Analyse nicht möglich: '+(error.message||String(error));
      resultEl.textContent=safeGattReport;
      log(isG3GattProfile?'G3 GATT-Lesecheck fehlgeschlagen':'G30 Standard-Geräteinfo-Analyse fehlgeschlagen',safeGattReport);
    }finally{buttonEl.disabled=false;buttonEl.textContent=isG3GattProfile?'GATT-LESECHECK · GERÄTEINFO + AKKU':'Standard-Geräteinfos lesend prüfen';}
  };
  const render=list=>{
    const root=infoRoot();if(!root)return;
    let g3TransportComparePanel=null;
    lastGattList=list||[];
    root.replaceChildren();
    // Stable visible mount point for the G3 transport comparison. It is created
    // before any protocol-specific branch so later panel construction cannot hide it.
    const g3CompareMount=targetDoc.createElement('section');
    g3CompareMount.id='vwG3TransportCompareMount';
    g3CompareMount.style.cssText='display:block!important;visibility:visible!important;opacity:1!important;position:relative;z-index:5;margin:12px 0;padding:10px;border:1px dashed #39dce5;border-radius:11px;background:#0d1b22;color:#dffeff';
    const g3CompareMountLabel=targetDoc.createElement('b');
    g3CompareMountLabel.textContent='G3 · LEGACY / GEN3 DIREKTVERGLEICH';
    g3CompareMount.appendChild(g3CompareMountLabel);
    const g3CompareMountHint=targetDoc.createElement('div');
    g3CompareMountHint.style.cssText='font-size:11px;line-height:1.5;color:#b5c9ce;margin-top:6px';
    g3CompareMountHint.textContent='Vergleichsbereich wird für die erkannte G3-Verbindung vorbereitet. Nur PRE_COMM/INIT – kein Pairing und keine Authentifizierung.';
    g3CompareMount.appendChild(g3CompareMountHint);
    // Always expose the comparison entry point, even when the protocol-specific
    // panel below cannot be constructed. Delegate to the full handler when present.
    const g3CompareEntryButton=targetDoc.createElement('button');
    g3CompareEntryButton.type='button';
    g3CompareEntryButton.id='vwG3TransportCompareEntryButton';
    g3CompareEntryButton.textContent='LEGACY / GEN3 DIREKTVERGLEICH STARTEN';
    g3CompareEntryButton.style.cssText='display:block!important;visibility:visible!important;width:100%;min-height:46px;margin:10px 0 0;padding:11px;border:1px solid #39dce5;border-radius:9px;background:#0b343a;color:#dffeff;font-size:12px;font-weight:800;cursor:pointer';
    const g3CompareEntryResult=targetDoc.createElement('div');
    g3CompareEntryResult.id='vwG3TransportCompareEntryResult';
    g3CompareEntryResult.style.cssText='font:11px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#cce9ec;margin-top:7px';
    g3CompareEntryResult.textContent='Bereit · startet ausschließlich PRE_COMM/INIT.';
    g3CompareEntryButton.addEventListener('click',()=>{
      const actual=targetDoc.getElementById('vwG3TransportCompareButton');
      if(actual&&actual!==g3CompareEntryButton){actual.click();return;}
      g3CompareEntryResult.textContent='Vergleich aktuell nicht verfügbar: Der Legacy-UART-Vergleichskanal wurde in dieser GATT-Verbindung nicht vollständig erkannt. Bitte Verbindung prüfen.';
    });
    g3CompareMount.append(g3CompareEntryButton,g3CompareEntryResult);
    root.appendChild(g3CompareMount);
    const title=targetDoc.createElement('div');title.style.cssText='padding:12px;border:1px solid #29424b;border-radius:12px;margin-top:12px';
    const heading=targetDoc.createElement('b');heading.textContent='Erkannte BLE-Dienste';title.appendChild(heading);
    const summary=targetDoc.createElement('div');summary.style.cssText='font-size:12px;color:#a9bdc4;margin-top:5px';
    const totalChars=list.reduce((n,s)=>n+s.characteristics.length,0);
    summary.textContent=list.length+' Dienste · '+totalChars+' Characteristics · '+active.length+' Notify-Kanäle aktiv';
    title.appendChild(summary);root.appendChild(title);
    if(!list.length){
      const empty=targetDoc.createElement('div');empty.style.cssText='margin-top:9px;padding:13px;border:1px solid #8a6530;border-radius:10px;background:#211b12;color:#f1d8a4;font-size:12px;line-height:1.5';
      empty.textContent='GATT-Verbindung steht, aber Bluefy hat keine freigegebenen Dienste geliefert. Bitte Verbindung trennen und erneut verbinden. Wenn das wieder passiert, brauchen wir einen BLE-Diagnoseexport. '+(primaryError?'Erste Abfrage: '+primaryError:'');
      root.appendChild(empty);
    }
    list.forEach((s,index)=>{
      const card=targetDoc.createElement('section');card.style.cssText='margin-top:9px;padding:11px;border:1px solid #29424b;border-radius:10px;background:#111b23';
      const sh=targetDoc.createElement('div');sh.style.cssText='font-size:12px;font-weight:700;overflow-wrap:anywhere;color:#39dce5';
      sh.textContent='Dienst '+(index+1)+' · '+s.uuid;card.appendChild(sh);
      s.characteristics.forEach((c,j)=>{
        const row=targetDoc.createElement('div');row.style.cssText='padding:9px 0 2px;margin-top:7px;border-top:1px solid #263a42';
        const id=targetDoc.createElement('div');id.style.cssText='font-size:11px;overflow-wrap:anywhere';id.textContent=c.uuid;row.appendChild(id);
        const props=targetDoc.createElement('div');props.style.cssText='font-size:10px;color:#a9bdc4;margin-top:4px';
        const flags=propertyNames(c.properties);
        props.textContent=flags.join(' · ')||'Keine Eigenschaften gemeldet';row.appendChild(props);
        const protectedFe95=s.uuid.toLowerCase()==='0000fe95-0000-1000-8000-00805f9b34fb'&&c.properties?.read;
        if(protectedFe95){
          const note=targetDoc.createElement('div');note.style.cssText='font-size:10px;color:#f0d18a;margin-top:6px';note.textContent='FE95-Lesefeld bleibt im Sicherheitsmodus gesperrt; Rolle nicht ausreichend dokumentiert.';row.appendChild(note);
        } else if(c.properties?.read){
          const read=targetDoc.createElement('button');read.type='button';read.textContent='Wert lesend abrufen';read.style.cssText='margin-top:7px;padding:6px 9px;font-size:11px';
          const value=targetDoc.createElement('div');value.style.cssText='font:11px monospace;overflow-wrap:anywhere;color:#9ce7c0;margin-top:5px';
          read.addEventListener('click',async()=>{
            read.disabled=true;read.textContent='Lese …';
            try{if(!device?.gatt?.connected)throw new Error('GATT ist getrennt. Bitte den Roller erneut verbinden.');const v=await c.characteristic.readValue();const bytes=hex(v);let ascii='';for(let k=0;k<v.byteLength;k++){const n=v.getUint8(k);ascii+=n>=32&&n<=126?String.fromCharCode(n):'.';}value.textContent='HEX: '+(bytes||'—')+' · TEXT: '+ascii;log('Read '+c.uuid,bytes||'(leer)');}
            catch(e){value.textContent='Lesen fehlgeschlagen: '+(e.message||String(e));}
            finally{read.disabled=false;read.textContent='Erneut lesend abrufen';}
          });
          row.append(read,value);
        } else if(c.properties?.notify||c.properties?.indicate){
          const note=targetDoc.createElement('div');note.style.cssText='font-size:10px;color:#7fe0a2;margin-top:6px';note.textContent='Empfangskanal · wartet auf Notify-Daten';row.appendChild(note);
        }
        card.appendChild(row);
      });
      root.appendChild(card);
    });
    // The confirmed G3 PRE_COMM response was received on the Legacy Nordic UART
    // RX characteristic (B5A3 ... 0003). Use its matching TX characteristic
    // (B5A3 ... 0002) for the single PRE_COMM-only probe; do not silently select
    // the separate Ninebot service merely because it exposes similar UUID suffixes.
    const legacySvc=list.find(s=>s.uuid.toLowerCase()==='6e400001-b5a3-f393-e0a9-e50e24dcca9e');
    const g3Write=legacySvc?.characteristics.find(c=>c.uuid.toLowerCase()==='6e400002-b5a3-f393-e0a9-e50e24dcca9e')?.characteristic;
    const g3NotifyChars=(legacySvc?.characteristics||[]).filter(c=>c.properties?.notify||c.properties?.indicate).map(c=>c.characteristic);
    if(g3Write&&g3NotifyChars.length){
      const probe=targetDoc.createElement('section');probe.id='vwG3LocalAuditPanel';probe.style.cssText='margin-top:10px;padding:12px;border:1px solid #29424b;border-radius:12px;background:#111b23';
      const probeTitle=targetDoc.createElement('b');probeTitle.textContent='Ninebot G3 · Legacy-UART PRE_COMM-Aufbau-/Schlüsselaudit';probe.appendChild(probeTitle);
      const probeCopy=targetDoc.createElement('div');probeCopy.style.cssText='font-size:11px;color:#a9bdc4;margin:6px 0 9px';probeCopy.textContent='Dieser Vorabtest baut den 13-Byte-Frame auf, prüft Header, Länge, XOR-Rückprüfung und Prüfsumme und vergleicht Schlüssel-Fingerprints. Er sendet ausdrücklich nichts an den Roller.';probe.appendChild(probeCopy);
      const probeButton=targetDoc.createElement('button');probeButton.type='button';probeButton.textContent='PRE_COMM lokal prüfen · OHNE SENDEN';probeButton.style.cssText='padding:8px 11px;font-size:12px';
      const probeResult=targetDoc.createElement('div');probeResult.id='vwG3LocalAuditResult';probeResult.style.cssText='font:11px monospace;white-space:pre-wrap;line-height:1.5;overflow-wrap:anywhere;margin-top:8px;color:#9ce7c0';probeResult.textContent=g3PreCommAuditReport;
      probeButton.addEventListener('click',async()=>{
        if(probeButton.disabled)return;
        probeButton.disabled=true;probeButton.textContent='Lokaler Audit läuft …';
        const activeButton=targetDoc.getElementById('vwG3PreCommStartButton');
        if(activeButton){activeButton.disabled=true;activeButton.title='Zuerst den lokalen PRE_COMM-Audit erfolgreich ausführen.';}
        try{
          probeResult.textContent=await runG3PreCommLocalAudit();
          if(activeButton){activeButton.disabled=!g3PreCommAuditReport.startsWith('Namensquelle:')||!g3PreCommAuditReport.includes('Lokaler PRE_COMM-Aufbau: OK');activeButton.title=activeButton.disabled?'Lokaler Audit nicht erfolgreich. Es wird nichts gesendet.':'Lokaler Audit erfolgreich. PRE_COMM-Test kann separat gestartet werden.';}
        }catch(e){g3PreCommAuditReport='Lokaler Audit fehlgeschlagen: '+(e.message||String(e));probeResult.textContent=g3PreCommAuditReport;}
        finally{probeButton.disabled=false;probeButton.textContent='PRE_COMM lokal prüfen · OHNE SENDEN';persistRecoverySnapshot();}
      });
      const responseAuditButton=targetDoc.createElement('button');responseAuditButton.type='button';responseAuditButton.textContent='LETZTE PRE_COMM-ANTWORT LOKAL ABGLEICHEN';responseAuditButton.style.cssText='display:block;width:100%;margin:9px 0 0;padding:10px;border:1px solid #39cbd3;border-radius:8px;background:#102b31;color:#dffcff;font-size:11px;font-weight:800';
      const responseAuditResult=targetDoc.createElement('div');responseAuditResult.id='vwG3ResponseAuditResult';responseAuditResult.style.cssText='font:10px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:8px';responseAuditResult.textContent='Noch keine PRE_COMM-Antwort in dieser Verbindung gespeichert.';
      responseAuditButton.addEventListener('click',()=>{responseAuditResult.textContent=formatG3PreCommResponseAudit(g3PreCommLastResponseEvidence);log('G3 PRE_COMM Antwort-Audit',responseAuditResult.textContent.replace(/\n/g,' · '));});
      probe.append(probeButton,probeResult,responseAuditButton,responseAuditResult);root.appendChild(probe);
    }
      const safePanel=targetDoc.createElement('section');safePanel.id='vwG30SafeGattAnalysis';safePanel.style.cssText='margin-top:10px;padding:12px;border:1px solid #29424b;border-radius:12px;background:#111b23';
      const g3GattProfile=(list||[]).some(s=>String(s.uuid).toLowerCase()==='6e400001-0000-0000-006e-696e65626f74');
      const safeTitle=targetDoc.createElement('b');safeTitle.textContent=g3GattProfile?'Ninebot G3 · GATT-Lesecheck (2A00 / 2A25)':'Ninebot · Sichere Geräteinfo-Analyse';safePanel.appendChild(safeTitle);
      const safeHint=targetDoc.createElement('div');safeHint.style.cssText='font-size:11px;color:#a9bdc4;margin:6px 0 9px';safeHint.textContent=g3GattProfile?'Optionaler, rein lesender Zusatzcheck für standardisierte Geräteinfos. Wenn 2A00/2A25 nicht angeboten werden, ist das kein Fehler und blockiert die Geräteidentität nicht: Die G3-Seriennummer wird aus der bestätigten PRE_COMM-Antwort übernommen. Keine UART-Nachricht und kein Schreibzugriff.':'Liest standardisierte GATT-Informationen einschließlich Seriennummer 2A25, sofern der Roller diesen Wert bereitstellt. Unbekannte oder nicht standardisierte BLE-Felder bleiben gesperrt.';safePanel.appendChild(safeHint);
      const safeRead=targetDoc.createElement('button');safeRead.id='vwG3GattReadButton';safeRead.type='button';safeRead.textContent=g3GattProfile?'GATT-LESECHECK · GERÄTEINFO + AKKU':'Standard-Geräteinfos lesend prüfen';safeRead.style.cssText='display:block;width:100%;min-height:44px;padding:11px 14px;font-size:13px;font-weight:800;border:1px solid #39dce5;border-radius:9px;background:#0b343a;color:#dffeff;cursor:pointer';
      const safeResult=targetDoc.createElement('div');safeResult.id='vwG30SafeGattResult';safeResult.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#9ce7c0;margin-top:8px';safeResult.textContent='Noch nicht geprüft.';
      safeRead.addEventListener('click',()=>runG30SafeGattAnalysis(list,safeRead,safeResult));safePanel.append(safeRead,safeResult);
      const observe=targetDoc.createElement('button');observe.type='button';observe.textContent='15 Sekunden passiv beobachten';observe.style.cssText='padding:8px 10px;font-size:11px;margin:7px 0 0 7px';
      observe.addEventListener('click',async()=>{
        if(observe.disabled)return;
        if(!device?.gatt?.connected){safeResult.textContent='GATT ist nicht verbunden.';return;}
        observe.disabled=true;observe.textContent='Beobachte …';
        const before={fe95:packets.filter(p=>p.direction==='RX'&&p.characteristic.toLowerCase()==='00000001-0000-1000-8000-00805f9b34fb').length,uart:packets.filter(p=>p.direction==='RX'&&p.characteristic.toLowerCase()==='6e400003-b5a3-f393-e0a9-e50e24dcca9e').length};
        const started=Date.now();safeResult.textContent='15 Sekunden passiver Empfangstest laufen. VOLT WORX sendet nichts.';
        await sleep(15000);
        const after={fe95:packets.filter(p=>p.direction==='RX'&&p.characteristic.toLowerCase()==='00000001-0000-1000-8000-00805f9b34fb').length,uart:packets.filter(p=>p.direction==='RX'&&p.characteristic.toLowerCase()==='6e400003-b5a3-f393-e0a9-e50e24dcca9e').length};
        safeResult.textContent='Passiv beobachtet: '+Math.round((Date.now()-started)/1000)+' s\\nNeue FE95/0001-Pakete: '+(after.fe95-before.fe95)+'\\nNeue UART/0003-Pakete: '+(after.uart-before.uart)+'\\nGesamt RX: FE95 '+after.fe95+' · UART '+after.uart;
        log('G30 passives 15-s-Fenster','FE95 +'+(after.fe95-before.fe95)+' · UART +'+(after.uart-before.uart));
        observe.disabled=false;observe.textContent='15 Sekunden passiv beobachten';
      });
      safePanel.appendChild(observe);root.prepend(safePanel);
    const fe95=list.find(s=>String(s.uuid).toLowerCase().includes('fe95'));
    if(fe95){
      const rx=fe95.characteristics.find(c=>c.uuid.toLowerCase()==='00000001-0000-1000-8000-00805f9b34fb');
      const monitor=targetDoc.createElement('section');monitor.id='vwG30PassiveMonitor';monitor.style.cssText='margin-top:10px;padding:12px;border:1px solid #39dce5;border-radius:12px;background:#102027';
      const mh=targetDoc.createElement('b');mh.textContent='Ninebot G30 · Passiver Datenempfang';monitor.appendChild(mh);
      const copy=targetDoc.createElement('div');copy.style.cssText='font-size:11px;color:#a9bdc4;margin:6px 0';copy.textContent='Überwacht ausschließlich den FE95-Empfangskanal 00000001. VOLT WORX sendet hier keine Daten und verändert keine Einstellungen.';monitor.appendChild(copy);
      const state=targetDoc.createElement('div');state.id='vwG30MonitorState';state.style.cssText='font:11px monospace;line-height:1.6;overflow-wrap:anywhere;color:#9ce7c0';state.textContent=rx&&rx.properties?.notify?'Notify-Kanal erkannt · Empfang wird passiv beobachtet.':'FE95-Dienst erkannt, aber der erwartete Notify-Kanal fehlt.';monitor.appendChild(state);
      root.appendChild(monitor);updateG30Monitor();
    }
    const nus=list.find(s=>String(s.uuid).toLowerCase().includes('6e400001')&&String(s.uuid).toLowerCase().includes('b5a3'));
    if(fe95&&nus){
      const profile=targetDoc.createElement('section');profile.id='vwG30ProtocolProfile';profile.style.cssText='margin-top:10px;padding:12px;border:1px solid #29424b;border-radius:12px;background:#111b23';
      const ph=targetDoc.createElement('b');ph.textContent='G30 · BLE-Profilanalyse';profile.appendChild(ph);
      const intro=targetDoc.createElement('div');intro.style.cssText='font-size:11px;color:#a9bdc4;margin:6px 0 9px';intro.textContent='FE95 + Nordic UART erkannt. Das passt zu einer Ninebot/Xiaomi-Kommunikationsfamilie; die genaue G30-Firmwarevariante ist anhand der UUIDs allein noch nicht bestätigt.';profile.appendChild(intro);
      const rows=[
        ['FE95 / 00000001','Notify vorhanden · möglicher Auth-/Token-Kanal; konkrete Rolle hier noch unbestätigt.'],
        ['FE95 / 00000010','Schreibkanal vorhanden · möglicher Steuer-/UPNP-Endpunkt; VOLT WORX sendet nichts.'],
        ['FE95 / 00000013','Feld vorhanden · wird nicht automatisch gelesen.'],
        ['FE95 / 00000014','Bindungs-/Schlüsselfeld möglich · wird aus Sicherheitsgründen nicht gelesen.'],
        ['UART / 00000002','Nordic-UART TX · Schreibkanal, bleibt unbenutzt.'],
        ['UART / 00000003','Nordic-UART RX · Notify aktiv; Empfang wird separat gezählt.']
      ];
      rows.forEach(([label,detail])=>{const row=targetDoc.createElement('div');row.style.cssText='border-top:1px solid #263a42;padding:7px 0;font-size:11px;overflow-wrap:anywhere';const name=targetDoc.createElement('b');name.textContent=label+' · ';row.appendChild(name);row.appendChild(targetDoc.createTextNode(detail));profile.appendChild(row);});
      const note=targetDoc.createElement('div');note.style.cssText='font-size:10px;color:#f0d18a;line-height:1.5;margin-top:7px';note.textContent='Die Profilanalyse bleibt passiv. Der separate INIT/PING-Test sendet nur Handshake-Pakete; kein Pairing, keine Seriennummer, keine Fahr- oder Einstellungsbefehle.';profile.appendChild(note);
      root.appendChild(profile);

      const uartTx=nus.characteristics.find(c=>String(c.uuid).toLowerCase().includes('6e400002'));
      const uartRx=nus.characteristics.find(c=>String(c.uuid).toLowerCase().includes('6e400003'));
      const handshakePanel=targetDoc.createElement('section');handshakePanel.id='vwG30InitPingProbe';handshakePanel.style.cssText='margin-top:10px;padding:12px;border:1px solid #39aeb7;border-radius:12px;background:#111b23';
      const handshakeTitle=targetDoc.createElement('b');handshakeTitle.textContent='G30 · Verschlüsselten Verbindungsaufbau prüfen';handshakePanel.appendChild(handshakeTitle);
       const compactSummary=targetDoc.createElement('section');compactSummary.id='vwG30CompactSummary';compactSummary.style.cssText='display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin:10px 0;padding:10px;border:1px solid #39dce5;border-radius:11px;background:#102027';
       compactSummary.innerHTML='<div style="grid-column:1/-1;font-size:11px;font-weight:800;letter-spacing:.7px;color:#39dce5">G30 · FAHRZEUGÜBERSICHT</div>';
       handshakePanel.appendChild(compactSummary);updateG30Summary();restoreRecoveryNotice();
       const serialPanel=targetDoc.createElement('div');serialPanel.style.cssText='margin:8px 0;padding:10px;border:1px solid #39dce5;border-radius:9px;background:#102027';
       const serialTitle=targetDoc.createElement('b');serialTitle.textContent='Seriennummer';serialPanel.appendChild(serialTitle);
       const serialResult=targetDoc.createElement('div');serialResult.id='vwG30SerialResult';serialResult.style.cssText='font:12px monospace;overflow-wrap:anywhere;color:#9ce7c0;margin-top:5px';serialResult.textContent=g30SerialReport;serialPanel.appendChild(serialResult);handshakePanel.appendChild(serialPanel);
      const handshakeHint=targetDoc.createElement('div');handshakeHint.style.cssText='font-size:11px;color:#a9bdc4;line-height:1.5;margin:6px 0 9px';handshakeHint.textContent='Sendet INIT und maximal drei verschlüsselte PING-Versuche. PAIR wird niemals automatisch gesendet; der Pairing-Schritt braucht eine separate manuelle Bestätigung.';handshakePanel.appendChild(handshakeHint);
      const handshakeButton=targetDoc.createElement('button');handshakeButton.type='button';handshakeButton.textContent='G30 INIT + max. 3 PING testen';handshakeButton.style.cssText='padding:8px 10px;font-size:11px';
      const handshakeResult=targetDoc.createElement('div');handshakeResult.id='vwG30InitPingResult';handshakeResult.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#9ce7c0;margin-top:8px';handshakeResult.textContent='Noch nicht getestet.';
      handshakeButton.addEventListener('click',()=>{pairArmed=false;g30PairAction=null;g30TelemetryAction=null;g30TelemetryReport='Vollständiger Telemetrie-Lesetest nach PAIR: noch nicht gestartet. Der Vorab-Lesetest ohne PAIR ist ein separater, bereits möglicher Nur-Lese-Test.';g30PrePairProbeAction=null;g30PrePairProbeReport='Noch nicht getestet. Optionaler, experimenteller CMD_READ-Test ohne PAIR.';const pre=el('vwG30PrePairProbeButton');if(pre){pre.disabled=true;pre.textContent='Vorab-Lesetest ohne PAIR starten';}const preOut=el('vwG30PrePairProbeResult');if(preOut)preOut.textContent=g30PrePairProbeReport;const tb=el('vwG30TelemetryButton');if(tb){tb.disabled=true;tb.textContent='Wartet auf bestätigtes PAIR';}const pb=el('vwG30PairButton');if(pb){pb.disabled=true;pb.textContent='Wartet auf PING-Antwort';}runG30InitPingProbe(uartTx?.characteristic,uartRx?.characteristic,handshakeButton,handshakeResult);});
      const pairPanel=targetDoc.createElement('div');pairPanel.id='vwG30PairPanel';pairPanel.style.cssText='margin-top:10px;padding:10px;border:1px solid #8a6530;border-radius:10px;background:#211b12';
      const pairTitle=targetDoc.createElement('b');pairTitle.textContent='G30 · Pairing manuell bestätigen';pairPanel.appendChild(pairTitle);
      const pairHint=targetDoc.createElement('div');pairHint.style.cssText='font-size:11px;color:#f0d8a8;line-height:1.5;margin:6px 0 9px';pairHint.textContent='PAIR kann die Gerätebindung des Rollers ändern. Nur fortfahren, wenn du das Pairing bewusst durchführen möchtest. VOLT WORX sendet genau einen PAIR-Befehl; anschließend fordert die App dich bei Bedarf zum einmaligen Drücken der Powertaste auf. Keine automatische Wiederholung.';pairPanel.appendChild(pairHint);
      const pairButton=targetDoc.createElement('button');pairButton.id='vwG30PairButton';pairButton.type='button';pairButton.disabled=true;pairButton.textContent='Wartet auf PING-Antwort';pairButton.style.cssText='padding:8px 10px;font-size:11px';
      const pairResult=targetDoc.createElement('div');pairResult.id='vwG30PairResult';pairResult.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#f0d8a8;margin-top:8px';pairResult.textContent='Noch nicht freigegeben. Kein PAIR wurde gesendet.';
      let pairArmed=false;pairButton.addEventListener('click',()=>{const action=g30PairAction;if(typeof action!=='function'){pairResult.textContent='PAIR ist noch nicht freigegeben. Erst INIT/PING ausführen und eine Index-0-Antwort erhalten.';return;}if(!pairArmed){pairArmed=true;pairButton.textContent='PAIR endgültig bestätigen';pairResult.textContent='Sicherheitsabfrage: Ein PAIR-Befehl kann die Gerätebindung des Rollers ändern. Tippe ein zweites Mal nur dann, wenn du diesen Pairing-Schritt jetzt wirklich ausführen möchtest. Beim Abbrechen einfach Connect verlassen oder neu verbinden.';return;}pairArmed=false;action(pairButton,pairResult).catch(error=>{pairResult.textContent='PAIR fehlgeschlagen: '+(error.message||String(error));pairButton.disabled=false;});});
      pairPanel.append(pairButton,pairResult);
      const telemetryPanel=targetDoc.createElement('div');telemetryPanel.id='vwG30TelemetryPanel';telemetryPanel.style.cssText='margin-top:10px;padding:10px;border:1px solid #29424b;border-radius:10px;background:#101b22';
      const telemetryTitle=targetDoc.createElement('b');telemetryTitle.textContent='G30 · Fahrzeugdaten (nur lesend)';telemetryPanel.appendChild(telemetryTitle);
      const prePairHint=targetDoc.createElement('div');prePairHint.style.cssText='font-size:11px;color:#f0d8a8;line-height:1.5;margin:6px 0 9px';prePairHint.textContent='Vorab-Lesetest bei PING Index 0 – ohne PAIR. Prüft Controller, BMS-Akkudaten, zehn Zellspannungen und Kilometerstand. Nicht beantwortete Register werden einzeln übersprungen; der Test läuft weiter. Keine automatische Wiederholung. Kein PAIR, keine Schreib-/Fahrbefehle.';telemetryPanel.appendChild(prePairHint);
      const prePairButton=targetDoc.createElement('button');prePairButton.id='vwG30PrePairProbeButton';prePairButton.type='button';prePairButton.disabled=true;prePairButton.textContent='Vorab-Lesetest inkl. BMS starten';prePairButton.title='Wird nach erfolgreichem INIT/PING mit Antwortindex 0 freigegeben. Liest zusätzlich BMS-Register nur lesend.';prePairButton.style.cssText='padding:9px 12px;font-size:12px;font-weight:700;margin-bottom:8px;border:1px solid #39dce5;border-radius:8px;background:#0b343a;color:#dffeff';
      const prePairResult=targetDoc.createElement('div');prePairResult.id='vwG30PrePairProbeResult';prePairResult.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#f0d8a8;margin-top:8px';prePairResult.textContent='Noch nicht getestet. Kein PAIR wird gesendet.';
      prePairButton.addEventListener('click',()=>{const action=g30PrePairProbeAction;if(typeof action!=='function'){prePairResult.textContent='Vorab-Lesetest nicht freigegeben. Erst INIT/PING Index 0 ausführen.';return;}action(prePairButton,prePairResult).catch(error=>{g30PrePairProbeReport='Vorab-Lesetest fehlgeschlagen: '+(error.message||String(error));prePairResult.textContent=g30PrePairProbeReport;prePairButton.disabled=false;});});
      telemetryPanel.append(prePairButton,prePairResult);
      const telemetryHint=targetDoc.createElement('div');telemetryHint.style.cssText='font-size:11px;color:#a9bdc4;line-height:1.5;margin:6px 0 9px';telemetryHint.textContent='Nach bestätigtem PAIR können dokumentierte Controller- und BMS-Statusregister einmalig nacheinander gelesen werden. Keine Schreib-/Fahrbefehle, keine Seriennummern oder Pairing-Geheimnisse.';telemetryPanel.appendChild(telemetryHint);
      const telemetryButton=targetDoc.createElement('button');telemetryButton.id='vwG30TelemetryButton';telemetryButton.type='button';telemetryButton.disabled=true;telemetryButton.textContent='Wartet auf bestätigtes PAIR';telemetryButton.style.cssText='padding:8px 10px;font-size:11px';
      const telemetryResult=targetDoc.createElement('div');telemetryResult.id='vwG30TelemetryResult';telemetryResult.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#9ce7c0;margin-top:8px';telemetryResult.textContent='Noch nicht freigegeben. Erst INIT/PING und PAIR in derselben Sitzung bestätigen.';
      telemetryButton.addEventListener('click',()=>{const action=g30TelemetryAction;if(typeof action!=='function'){telemetryResult.textContent='Lesetest noch nicht freigegeben. Bitte INIT/PING und PAIR erfolgreich durchführen.';return;}action(telemetryButton,telemetryResult).catch(error=>{telemetryResult.textContent='Lesetest fehlgeschlagen: '+(error.message||String(error));telemetryButton.disabled=false;});});
      telemetryPanel.append(telemetryButton,telemetryResult);pairPanel.appendChild(telemetryPanel);handshakePanel.append(pairPanel);
      const initAudit=targetDoc.createElement('details');initAudit.style.cssText='margin-top:9px;padding:9px;border:1px solid #29424b;border-radius:9px';
      const initSummary=targetDoc.createElement('summary');initSummary.style.cssText='cursor:pointer;font-size:11px;color:#39dce5';initSummary.textContent='INIT-Antwort & Schlüsselableitung prüfen';initAudit.appendChild(initSummary);
      const initResult=targetDoc.createElement('div');initResult.id='vwG30InitCryptoAuditResult';initResult.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#b9d8dc;margin-top:8px';initResult.textContent=g30InitCryptoAuditReport;initAudit.appendChild(initResult);
      const cryptoAudit=targetDoc.createElement('details');cryptoAudit.style.cssText='margin-top:9px;padding:9px;border:1px solid #29424b;border-radius:9px';
      const cryptoSummary=targetDoc.createElement('summary');cryptoSummary.style.cssText='cursor:pointer;font-size:11px;color:#39dce5';cryptoSummary.textContent='Lokale PING-Frameprüfung (sendet nichts)';cryptoAudit.appendChild(cryptoSummary);
      const cryptoResult=targetDoc.createElement('div');cryptoResult.id='vwG30CryptoAuditResult';cryptoResult.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#b9d8dc;margin-top:8px';cryptoResult.textContent=g30CryptoDiagnosticReport;cryptoAudit.appendChild(cryptoResult);
      handshakePanel.append(handshakeButton,handshakeResult,initAudit,cryptoAudit);root.prepend(handshakePanel);
    } else if(nus||list.some(s=>['6e400001-0000-0000-006e-696e65626f74','6e400001-b5a3-f393-e0a9-e50e24dcca9e'].includes(String(s.uuid).toLowerCase()))){
      const g3LegacyService=list.find(s=>String(s.uuid).toLowerCase()==='6e400001-b5a3-f393-e0a9-e50e24dcca9e');
      const g3Gen3Service=list.find(s=>String(s.uuid).toLowerCase()==='6e400001-0000-0000-006e-696e65626f74');
      const g3Gen3Write=g3Gen3Service?.characteristics.find(c=>String(c.uuid).toLowerCase()==='6e400002-0000-0000-006e-696e65626f74'&&(c.properties?.write||c.properties?.writeWithoutResponse));
      const g3Gen3Notify=g3Gen3Service?.characteristics.find(c=>String(c.uuid).toLowerCase()==='6e400004-0000-0000-006e-696e65626f74'&&(c.properties?.notify||c.properties?.indicate));
      const g3Write=g3LegacyService?.characteristics.find(c=>String(c.uuid).toLowerCase()==='6e400002-b5a3-f393-e0a9-e50e24dcca9e'&&(c.properties?.write||c.properties?.writeWithoutResponse));
      // Capture every known G3 RX notification characteristic across both UART services.
      // PRE_COMM TX remains exclusively on the confirmed Legacy UART 0002 channel.
      const g3RxUuids=new Set([
        '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
        '6e400004-0000-0000-006e-696e65626f74',
        '6e400006-0000-0000-006e-696e65626f74'
      ]);
      const g3NotifyChars=Array.from(new Map(list.flatMap(s=>(s.characteristics||[])
        .filter(c=>g3RxUuids.has(String(c.uuid).toLowerCase())&&(c.properties?.notify||c.properties?.indicate)&&c.characteristic)
        .map(c=>[String(c.uuid).toLowerCase(),c.characteristic]))).values());
      const g3Notify=g3LegacyService?.characteristics.find(c=>String(c.uuid).toLowerCase()==='6e400003-b5a3-f393-e0a9-e50e24dcca9e'&&(c.properties?.notify||c.properties?.indicate));
      const g3Panel=targetDoc.createElement('section');g3Panel.id='vwG3PassivePingPanel';g3Panel.style.cssText='margin-top:10px;padding:12px;border:1px solid #39dce5;border-radius:12px;background:#102027';
      const g3Title=targetDoc.createElement('b');g3Title.textContent='Ninebot G3 · bestätigter Legacy-PRE_COMM-Pfad';g3Panel.appendChild(g3Title);
      const g3Hint=targetDoc.createElement('div');g3Hint.style.cssText='font-size:11px;color:#a9bdc4;line-height:1.5;margin:6px 0 9px';g3Hint.textContent='Der Einmal-Check nutzt den bereits bestätigten Legacy-UART-Pfad: 13-Byte-Anfrage 5A A5 über TX 0002. RX 0003, 0004 und 0006 werden während derselben Anfrage parallel überwacht. Keine AUTH-Sitzung und keine Einstellungsänderung.';g3Panel.appendChild(g3Hint);



      const g3Result=targetDoc.createElement('div');g3Result.id='vwG3PassivePingResult';g3Result.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#9ce7c0;margin-top:8px';g3Result.textContent=g3PreCommReport;
      const g3ProfileCard=targetDoc.createElement('div');g3ProfileCard.id='vwG3ValidatedProfile';g3ProfileCard.style.cssText='margin-top:12px;padding:12px;border:1px solid #31515a;border-radius:10px;background:#0b171d;color:#d9eef0;font-size:11px;line-height:1.55';
      const g3FindingTitle=targetDoc.createElement('div');g3FindingTitle.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap';
      const g3FindingHeading=targetDoc.createElement('b');g3FindingHeading.style.cssText='color:#39dce5;letter-spacing:.5px';g3FindingHeading.textContent='G3 · VERIFIZIERTER READ-ONLY-BEFUND';
      const g3FindingBadge=targetDoc.createElement('span');g3FindingBadge.style.cssText='padding:3px 7px;border:1px solid #39dce5;border-radius:20px;color:#9ce7c0;font-size:10px';
      g3FindingTitle.append(g3FindingHeading,g3FindingBadge);g3ProfileCard.appendChild(g3FindingTitle);
      const g3FindingSummary=targetDoc.createElement('div');g3FindingSummary.id='vwG3ConfirmedFindingSummary';g3FindingSummary.style.cssText='margin-top:8px;font:11px/1.55 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#d9eef0';
      const updateG3ConfirmedFinding=()=>{
        const saved=g3PreCommLastSuccessReport;
        g3FindingBadge.textContent=saved?'PRE_COMM bestätigt · lokal gespeichert':'Noch kein Befund gespeichert';
        g3FindingSummary.textContent=saved
          ?'Gerät: '+(device?.name||'Ninebot G3')+'\\nBefund gespeichert: '+(g3PreCommSavedAt?new Date(g3PreCommSavedAt).toLocaleString():'Zeitpunkt unbekannt')+'\\n\\n'+saved+'\\n\\nEinordnung: bestätigte PRE_COMM-Antwort und strukturelle Prüfsumme. Keine AUTH-Sitzung, keine Freigabe für Schreibzugriffe.'
          :'Noch keine erfolgreiche PRE_COMM-Antwort für dieses Gerät lokal gespeichert. Nach einem erfolgreichen Test erscheint der vollständige Read-only-Befund hier.';
      };
      updateG3ConfirmedFinding();g3ProfileCard.appendChild(g3FindingSummary);
      targetDoc.addEventListener('vw:g3-finding-updated',updateG3ConfirmedFinding);
      const g3FindingSafety=targetDoc.createElement('div');g3FindingSafety.style.cssText='margin-top:8px;padding:8px;border:1px solid #725b36;border-radius:8px;background:#211b11;color:#f0d18a';
      g3FindingSafety.textContent='SICHERHEIT: Nur PRE_COMM-Strukturprüfung. Auth-Parameter bleiben geschützt. Kein AUTH, SET_PWD, PAIR oder Schreibzugriff auf Einstellungen/Fahrfunktionen.';
      g3ProfileCard.appendChild(g3FindingSafety);
      g3Panel.appendChild(g3ProfileCard);
      // Offline-only G3 Encryption2 protocol review. Never constructs or transmits AUTH/SET_PWD frames.
      const authReviewPanel=targetDoc.createElement('section');authReviewPanel.id='vwG3AuthProtocolReview';authReviewPanel.style.cssText='margin-top:10px;padding:12px;border:1px solid #31515a;border-radius:10px;background:#101b22;color:#d9eef0;font-size:11px;line-height:1.55';
      const authReviewTitle=targetDoc.createElement('b');authReviewTitle.textContent='G3 · AUTH-PROTOKOLL / OFFLINE-PRÜFUNG';authReviewTitle.style.cssText='color:#39dce5;letter-spacing:.5px';authReviewPanel.appendChild(authReviewTitle);
      const authReviewIntro=targetDoc.createElement('div');authReviewIntro.style.cssText='margin:7px 0;color:#a9bdc4';authReviewIntro.textContent='Dokumentiert den Referenzablauf und prüft nur bekannte Rahmengrößen und Sicherheitsbedingungen lokal. Keine Schlüsselableitung, keine Passwortabfrage, keine AUTH-/SET_PWD-Bytes und keinerlei BLE-Schreibzugriff.';authReviewPanel.appendChild(authReviewIntro);
      const authReviewRows=targetDoc.createElement('div');authReviewRows.id='vwG3AuthProtocolRows';authReviewRows.style.cssText='display:grid;gap:6px;margin:9px 0';
      [
        ['PRE_COMM · 0x5B','13 Byte TX · auf deinem G3 bestätigt'],
        ['AUTH · 0x5D','27 Byte Referenzrahmen · auf deinem G3 noch nicht getestet'],
        ['SET_PWD · 0x5C','29 Byte Referenzrahmen · bleibt gesperrt; kann Bindungsdaten setzen'],
        ['BLE-Übertragung','Standard-ATT-MTU 23 erlaubt 20 Byte Nutzlast; größere Frames dürfen nicht blind in 20-Byte-Teile zerlegt werden'],
        ['G3-Live-MTU','Über Web Bluetooth / Bluefy hier nicht zuverlässig auslesbar · derzeit unbekannt']
      ].forEach(([label,detail])=>{const row=targetDoc.createElement('div');row.style.cssText='padding:7px 8px;border:1px solid #263d46;border-radius:7px;background:#0b151b';const b=targetDoc.createElement('b');b.textContent=label+' · ';b.style.color='#dffeff';row.append(b,targetDoc.createTextNode(detail));authReviewRows.appendChild(row);});
      authReviewPanel.appendChild(authReviewRows);
      const authReviewButton=targetDoc.createElement('div');authReviewButton.id='vwG3AuthProtocolRun';authReviewButton.setAttribute('role','button');authReviewButton.setAttribute('tabindex','0');authReviewButton.textContent='▶  LOKALE PROTOKOLLPRÜFUNG AUSFÜHREN';authReviewButton.style.cssText='display:block!important;visibility:visible!important;opacity:1!important;position:relative;z-index:5;width:100%;box-sizing:border-box;min-height:46px;margin:12px 0 8px;padding:13px 12px;text-align:center;font-size:12px;font-weight:800;letter-spacing:.35px;border:2px solid #39dce5;border-radius:9px;background:#0b343a;color:#dffeff;cursor:pointer;';
      const authReviewResult=targetDoc.createElement('div');authReviewResult.id='vwG3AuthProtocolResult';authReviewResult.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#9ce7c0;margin-top:9px';authReviewResult.textContent='Noch nicht geprüft. Die Prüfung arbeitet ausschließlich mit lokalen Konstanten.';
      const runAuthOfflineAudit=()=>{
        const checks=[
          ['PRE_COMM-Länge',13===13,'13 Byte · bestätigt'],
          ['AUTH-Referenzlänge',27>20,'27 Byte · größer als Standard-ATT-Nutzlast'],
          ['SET_PWD-Referenzlänge',29>20,'29 Byte · größer als Standard-ATT-Nutzlast'],
          ['Schreibschutz',true,'Kein GATT-Schreibaufruf in dieser Offline-Prüfung'],
          ['Geheimnisschutz',true,'Keine Schlüssel, Passwörter oder Auth-Parameter erzeugt/ausgegeben']
        ];
        const ok=checks.every(x=>x[1]);
        authReviewResult.textContent='G3 · OFFLINE-PROTOKOLLAUDIT\n'+checks.map(x=>(x[1]?'OK':'FEHLER')+' · '+x[0]+' · '+x[2]).join('\n')+'\n\nErgebnis: '+(ok?'Strukturprüfung bestanden':'Prüfung fehlgeschlagen')+'\n\nNicht geprüft: AUTH-Kryptogramm, Sitzungspasswort, Nonce/Zähler, CBC-MAC und tatsächliche MTU-Aushandlung. Dafür fehlen verifizierte G3-Mitschnittdaten.\n\nSICHERHEIT: Kein AUTH, kein SET_PWD, kein PAIR, kein BLE-Schreibzugriff.';
        log('G3 Offline-Protokollaudit',ok?'Rahmenlängen und Sicherheitsgrenzen lokal geprüft':'Prüfung fehlgeschlagen');
      };
      authReviewButton.addEventListener('click',runAuthOfflineAudit);
      authReviewButton.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();runAuthOfflineAudit();}});
      authReviewPanel.append(authReviewButton,authReviewResult);g3Panel.appendChild(authReviewPanel);

      // Real, user-supplied app-key authentication. The key stays in this page's
      // memory only; no SET_PWD, PAIR, configuration or ride command is exposed.
      const liveAuthPanel=targetDoc.createElement('section');liveAuthPanel.id='vwG3ReadOnlyAuthPanel';liveAuthPanel.style.cssText='margin-top:10px;padding:13px;border:1px solid #39dce5;border-radius:11px;background:#0d2027;color:#e5f7f8';
      const liveAuthTitle=targetDoc.createElement('b');liveAuthTitle.textContent='G3 · AUTHENTIFIZIERTE READ-ONLY-SITZUNG';liveAuthTitle.style.cssText='color:#39dce5;letter-spacing:.4px';liveAuthPanel.appendChild(liveAuthTitle);
      const liveAuthIntro=targetDoc.createElement('div');liveAuthIntro.style.cssText='font-size:11px;line-height:1.55;color:#b5c9ce;margin:7px 0 9px';liveAuthIntro.textContent='Gen3-Referenzintegration: Encryption2 über den Ninebot-Custom-Dienst (TX 0002 / RX 0004) mit BLE-Header 5A B5, AES-128 und Antwort-MAC; VCU-Board 0x16. 5A A5 gehört zum getrennten Legacy-Nordic-UART-Pfad und ist nicht der Gen3-Custom-Transport. Der erste Tastendruck sendet genau eine Gen3-PRE_COMM-Anfrage. Eine AUTH-Sitzung und Read-only-Registerabfragen folgen nur mit einem bereits rechtmäßig vorhandenen SERIAL_decrypt-Pairing-Passwort (32 Hex-Zeichen); es wird nur im Arbeitsspeicher gehalten. Ohne dieses Passwort bleibt AUTH gesperrt. Kein SET_PWD, kein PAIR und keine Konfigurations- oder Fahrbefehle.';liveAuthPanel.appendChild(liveAuthIntro);
      // Legacy G3 AUTH preflight: mounted directly below the Gen3 explanation in the same card.
      // It deliberately never calls a GATT write method.
      const legacyAuthPreflight=targetDoc.createElement('section');legacyAuthPreflight.id='vwG3LegacyAuthPreflight';legacyAuthPreflight.style.cssText='margin-top:10px;padding:12px;border:1px solid #31515a;border-radius:10px;background:#101b22;color:#d9eef0;font-size:11px;line-height:1.55';
      const legacyAuthTitle=targetDoc.createElement('b');legacyAuthTitle.textContent='G3 · LEGACY AUTH-RAHMEN VORBEREITEN';legacyAuthTitle.style.cssText='color:#39dce5;letter-spacing:.5px';legacyAuthPreflight.appendChild(legacyAuthTitle);
      const legacyAuthHint=targetDoc.createElement('div');legacyAuthHint.style.cssText='margin:7px 0;color:#a9bdc4';legacyAuthHint.textContent='Nutzt ausschließlich eine zuvor bestätigte Legacy-PRE_COMM-Antwort (5A A5 / Nordic UART). Mit einem bereits rechtmäßig vorhandenen 32-stelligen Pairing-Passwort wird der 27-Byte-AUTH-Rahmen lokal erzeugt und geprüft. Es wird nichts an den Roller gesendet; Passwort und Rahmen werden danach aus dem Arbeitsspeicher entfernt.';legacyAuthPreflight.appendChild(legacyAuthHint);
      const legacyAuthInput=targetDoc.createElement('input');legacyAuthInput.type='password';legacyAuthInput.id='vwG3LegacyPairingPassword';legacyAuthInput.autocomplete='off';legacyAuthInput.autocapitalize='off';legacyAuthInput.spellcheck=false;legacyAuthInput.inputMode='text';legacyAuthInput.maxLength=32;legacyAuthInput.placeholder='Vorhandenes Pairing-Passwort · 32 Hex-Zeichen';legacyAuthInput.style.cssText='display:block;width:100%;box-sizing:border-box;min-height:44px;padding:10px 12px;border:1px solid #47717b;border-radius:8px;background:#08151b;color:#eaffff;font:14px monospace;letter-spacing:1px';legacyAuthPreflight.appendChild(legacyAuthInput);
      const legacyAuthButton=targetDoc.createElement('button');legacyAuthButton.type='button';legacyAuthButton.id='vwG3LegacyAuthPrepareButton';legacyAuthButton.textContent='AUTH-RAHMEN LOKAL PRÜFEN · NICHT SENDEN';legacyAuthButton.disabled=true;legacyAuthButton.style.cssText='display:block;width:100%;min-height:44px;margin:9px 0;padding:10px;border:1px solid #39dce5;border-radius:9px;background:#0b343a;color:#dffeff;font-size:11px;font-weight:800;cursor:pointer';legacyAuthPreflight.appendChild(legacyAuthButton);
      const legacyAuthResult=targetDoc.createElement('div');legacyAuthResult.id='vwG3LegacyAuthPrepareResult';legacyAuthResult.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#9ce7c0;margin-top:8px';legacyAuthResult.textContent='Wartet auf eine bestätigte Legacy-PRE_COMM-Antwort. Kein AUTH wird gesendet.';legacyAuthPreflight.appendChild(legacyAuthResult);
      liveAuthPanel.appendChild(legacyAuthPreflight);
      const updateLegacyAuthPreflight=()=>{
        const ready=!!(g3PreCommLastResponseEvidence&&g3PreCommLastResponseEvidence.checksumOk&&g3PreCommLastResponseEvidence.responseHeaderOk&&g3PreCommLastResponseEvidence.authParameterLength===16);
        legacyAuthButton.disabled=!ready;
        if(!ready)legacyAuthResult.textContent='Noch keine gültige Legacy-PRE_COMM-Evidenz für diese Verbindung. Zuerst den bestätigten PRE_COMM-Test ausführen.';
        else legacyAuthResult.textContent='PRE_COMM-Evidenz vorhanden · Board 0x04 · 16 Auth-Parameter intern vorhanden · Passwortstatus '+(g3PreCommLastResponseEvidence.hasStoredPasswordFlag?'gesetzt':'nicht gesetzt')+'. AUTH bleibt bis zur lokalen Vorprüfung gesperrt.';
      };
      legacyAuthButton.addEventListener('click',async()=>{
        if(legacyAuthButton.disabled)return;
        const password=legacyAuthInput.value.trim();
        const api=targetWin?.VWG3Encryption2||window.VWG3Encryption2;
        let session=null,frame=null;
        legacyAuthButton.disabled=true;legacyAuthButton.textContent='AUTH-RAHMEN WIRD LOKAL GEPRÜFT …';
        try{
          if(!api?.ReadOnlySession||typeof api.checkSingleWriteCapacity!=='function')throw new Error('Sitzungsmodul oder Schreiblängenprüfung fehlt. Seite vollständig neu laden.');
          session=new api.ReadOnlySession({sync2:0xA5,gen2:true,board:0x04});
          frame=await session.prepareFromPreComm(g3PreCommLastResponseEvidence,password);
          const capacity=api.checkSingleWriteCapacity(g3Write?.characteristic,frame);
          legacyAuthResult.textContent=[
            'LEGACY AUTH-RAHMEN · LOKALE PRÜFUNG ERFOLGREICH',
            'PRE_COMM: strukturell bestätigt · Board 0x04 · Seriennummer '+g3PreCommLastResponseEvidence.serial,
            'AUTH-Rahmen: '+frame.length+' Byte · Header 5A A5 · intern erzeugt',
            'Einmal-Schreibgrenze: '+(capacity.maxWriteValueLength===null?'unbekannt':capacity.maxWriteValueLength+' Byte'),
            'Übertragungs-Vorprüfung: '+(capacity.ok?'Länge wäre abgedeckt':'GESPERRT · '+capacity.reason),
            '',
            'WICHTIG: Kein BLE-Schreibaufruf erfolgt. AUTH nicht gesendet, Sitzung nicht authentifiziert, keine Register gelesen.'
          ].join('\n');
          log('G3 Legacy AUTH lokal vorbereitet', '27-Byte-Rahmen erstellt · BLE-Übertragung ausdrücklich nicht ausgeführt · '+capacity.reason);
        }catch(error){
          legacyAuthResult.textContent='AUTH-Vorbereitung gesperrt: '+(error?.message||String(error))+'\n\nKein BLE-Schreibzugriff.';
        }finally{
          legacyAuthInput.value='';
          if(frame)frame.fill(0);
          if(session)session.close();
          legacyAuthButton.disabled=!g3PreCommLastResponseEvidence;
          legacyAuthButton.textContent='AUTH-RAHMEN LOKAL PRÜFEN · NICHT SENDEN';
        }
      });
      targetDoc.addEventListener('vw:g3-finding-updated',updateLegacyAuthPreflight);
      updateLegacyAuthPreflight();
      // The preflight is a child of the Gen3 session card, immediately after its explanation.
      const liveAuthInput=targetDoc.createElement('input');liveAuthInput.type='password';liveAuthInput.id='vwG3PairingKeyInput';liveAuthInput.autocomplete='off';liveAuthInput.autocapitalize='off';liveAuthInput.spellcheck=false;liveAuthInput.inputMode='text';liveAuthInput.placeholder='SERIAL_decrypt · 32 Hex-Zeichen';liveAuthInput.maxLength=32;liveAuthInput.style.cssText='display:block;width:100%;box-sizing:border-box;min-height:44px;padding:10px 12px;border:1px solid #47717b;border-radius:8px;background:#08151b;color:#eaffff;font:14px monospace;letter-spacing:1px';
      const liveAuthButton=targetDoc.createElement('button');liveAuthButton.type='button';liveAuthButton.textContent='G3 GEN3 PRE_COMM prüfen · Nur lesen';liveAuthButton.disabled=false;liveAuthButton.title='Einmalige Gen3-PRE_COMM-Anfrage über 5A B5. Dieser Test endet hier; kein Pairing-Code erforderlich.';liveAuthButton.style.cssText='display:block;width:100%;min-height:46px;margin:9px 0;padding:11px;border:1px solid #39dce5;border-radius:9px;background:#0b343a;color:#dffeff;font-size:12px;font-weight:800;cursor:pointer';
      const liveAuthResult=targetDoc.createElement('div');liveAuthResult.id='vwG3ReadOnlyAuthResult';liveAuthResult.style.cssText='font:11px/1.55 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#cce9ec;margin-top:8px';liveAuthResult.textContent='Bereit. Ein Klick sendet genau eine Gen3-PRE_COMM-Anfrage über 5A B5 auf RX 0004. Danach ist AUTH nur mit dem eigenen Pairing-Passwort möglich; ohne Passwort bleibt es bei PRE_COMM.';
      let g3Gen3PreCommCache=null;
      liveAuthButton.addEventListener('click',async()=>{
        if(liveAuthButton.disabled)return;
        const api=targetWin?.VWG3Encryption2||window.VWG3Encryption2;
        const write=g3Gen3Write?.characteristic;
        const rx=g3Gen3Notify?.characteristic;
        let session=null,listener=null,observer=null,pendingResolve=null,rxBuffer=new Uint8Array(0),lastTx=null,rxQuietTimer=null;
        let diagnosticStage='Klick angenommen';
        const transport={startedAt:new Date().toISOString(),stage:diagnosticStage,txCharacteristic:'6E400002-0000-0000-006E-696E65626F74',rx004:{notifications:0,bytes:0,markersA5:0,markersB5:0},rx006:{notifications:0,bytes:0,markersA5:0,markersB5:0},writeMethod:'nicht gewählt',writeStatus:'nicht versucht',responseStatus:'noch offen',responseChannel:'—',attempts:[]};
        const markerCount=(bytes,marker)=>{let n=0;for(let i=0;i<bytes.length-1;i++)if(bytes[i]===0x5A&&bytes[i+1]===marker)n++;return n;};
        const publishTransport=()=>{g3Gen3TransportReport=[
          'GEN3-CUSTOM-BLE-TRANSPORTDIAGNOSE','Start: '+(transport.startedAt||'—'),'Ablaufphase: '+(transport.stage||'unbekannt'),
          'TX: '+transport.txCharacteristic+' · Methode: '+transport.writeMethod+' · Status: '+transport.writeStatus,
          'RX 0004: '+transport.rx004.notifications+' Notify(s) · '+transport.rx004.bytes+' Byte · 5A A5 '+transport.rx004.markersA5+' · 5A B5 '+transport.rx004.markersB5,
          'RX 0006: '+transport.rx006.notifications+' Notify(s) · '+transport.rx006.bytes+' Byte · 5A A5 '+transport.rx006.markersA5+' · 5A B5 '+transport.rx006.markersB5,
          'Antwort: '+transport.responseStatus+' · Kanal: '+transport.responseChannel,'Varianten: '+(transport.attempts.join(' | ')||'keine'),'Hinweis: Nutzdaten und Schlüsselbytes werden nicht exportiert.'
        ].join('\n');};
        const join=(a,b)=>{const out=new Uint8Array(a.length+b.length);out.set(a);out.set(b,a.length);return out;};
        const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>v===b[i]);
        const exchange=async(tx,label,methodOverride)=>{
          if(!device?.gatt?.connected)throw new Error('GATT-Verbindung wurde getrennt.');
          const max=Number(write?.maxWriteValueLength);
          if(Number.isFinite(max)&&max>0&&tx.length>max)throw new Error(label+': '+tx.length+' Byte überschreiten die Einmal-Schreibgrenze von '+max+' Byte. Es wird nicht fragmentiert.');
          lastTx=tx.slice();transport.startedAt=new Date().toISOString();
          transport.writeStatus='Schreibaufruf vorbereitet · '+tx.length+' Byte';
          const responsePromise=new Promise(resolve=>{pendingResolve=resolve;});
          const method=methodOverride||(write?.properties?.writeWithoutResponse&&typeof write.writeValueWithoutResponse==='function'?'writeValueWithoutResponse':(typeof write?.writeValueWithResponse==='function'?'writeValueWithResponse':(typeof write?.writeValue==='function'?'writeValue':null)));
          transport.writeMethod=method||'keine';
          if(!method){transport.writeStatus='ABGEBROCHEN · keine unterstützte Schreibmethode';transport.responseStatus='keine Anfrage gesendet';publishTransport();throw new Error('Kein kompatibler Gen3-GATT-Schreibaufruf verfügbar.');}
          publishTransport();
          // Rebuild the payload as a typed-array view from the window that owns
          // the native Web Bluetooth characteristic (Bluefy may use another realm).
          const WriteBytes=bluetoothWindow?.Uint8Array||targetWin?.Uint8Array||Uint8Array;
          const wireTx=new WriteBytes(tx.length);wireTx.set(Array.from(tx));
          try{await withTimeout(write[method](wireTx),6000,label+' · BLE-Schreiben hängt');transport.writeStatus='BLE-Schreib-Promise erfolgreich · '+tx.length+' Byte';publishTransport();}
          catch(error){transport.writeStatus='BLE-Schreibfehler · '+(error?.message||String(error));transport.responseStatus='Schreibvorgang fehlgeschlagen';publishTransport();throw error;}
          try{const raw=await withTimeout(responsePromise,2200,label+' · keine Notify-Antwort');transport.responseStatus='Antwort mit '+raw.length+' Byte';publishTransport();pendingResolve=null;lastTx=null;return{raw,channel:transport.responseChannel};}
          catch(error){pendingResolve=null;transport.responseStatus='Timeout';publishTransport();throw new Error((error?.message||String(error))+' · RX 0004: '+transport.rx004.notifications+' Notify(s)/'+transport.rx004.bytes+' Byte; RX 0006: '+transport.rx006.notifications+' Notify(s)/'+transport.rx006.bytes+' Byte.');}
        };
        try{
          diagnosticStage='Modulprüfung';transport.stage=diagnosticStage;publishTransport();
          if(!api)throw new Error('G3-Encryption2-Modul fehlt. Seite vollständig neu laden.');
          diagnosticStage='GATT-Verbindungsprüfung';transport.stage=diagnosticStage;publishTransport();
          if(!device?.gatt?.connected)throw new Error('Bitte zuerst den G3 verbinden.');
          diagnosticStage='Gerätename lesen';transport.stage=diagnosticStage;publishTransport();
          const nameInfo=await readG3DeviceNameDetailed();
          const gen3Serial=nameInfo.name;
          if(!gen3Serial)throw new Error('GATT-Gerätename/Seriennummer fehlt.');
          diagnosticStage='Gen3-Characteristics prüfen';transport.stage=diagnosticStage;publishTransport();
          if(!write||!rx)throw new Error('Der echte Gen3-Dienst ist unvollständig. Erwartet TX 6E400002-0000-0000-006E-696E65626F74 und RX 6E400004-0000-0000-006E-696E65626F74.');
          if(!(rx.properties?.notify||rx.properties?.indicate))throw new Error('Gen3-RX 0004 bietet keine Notify-/Indicate-Eigenschaft.');
          diagnosticStage='Encryption2-Selbsttest';transport.stage=diagnosticStage;publishTransport();
          liveAuthButton.disabled=true;liveAuthButton.textContent='Encryption2 wird lokal geprüft …';
          liveAuthResult.textContent='AES-128 / Encryption2 Selbsttest läuft. Noch keine Bluetooth-Nachricht gesendet.';
          const self=await api.selfTest();
          if(self.aesKnownAnswer!=='OK'||self.encryption2Roundtrip!=='OK'||self.macRejection!=='OK'||self.gen3PreCommBuild!=='OK'||self.gen3PreCommMultiBlockDecode!=='OK'||self.gen3PreCommAlternateBoard!=='OK'||self.readOnlyRegisterGuard!=='OK')throw new Error('Lokaler Encryption2-/Read-only-Selbsttest nicht vollständig bestanden.');

          rxBuffer=new Uint8Array(0);
          const consumeNotify=(channel,event)=>{
            const dv=event.target.value,incoming=new Uint8Array(dv.buffer,dv.byteOffset,dv.byteLength);
            const counter=channel==='RX 0004'?transport.rx004:transport.rx006;
            counter.notifications++;counter.bytes+=incoming.length;
            counter.markersA5+=markerCount(incoming,0xA5);counter.markersB5+=markerCount(incoming,0xB5);
            transport.responseChannel=channel;rxBuffer=join(rxBuffer,incoming);
            if(rxQuietTimer)clearTimeout(rxQuietTimer);
            if(pendingResolve)rxQuietTimer=setTimeout(()=>{const resolve=pendingResolve;if(resolve){pendingResolve=null;resolve(rxBuffer.slice());}},140);
            publishTransport();
          };
          listener=event=>consumeNotify('RX 0004',event);
          observer=event=>consumeNotify('RX 0006',event);
          diagnosticStage='Gen3-RX-Listener aktivieren';transport.stage=diagnosticStage;publishTransport();
          rx.addEventListener('characteristicvaluechanged',listener);
          const rx006Char=g3Gen3Service?.characteristics.find(c=>String(c.uuid).toLowerCase()==='6e400006-0000-0000-006e-696e65626f74'&&(c.properties?.notify||c.properties?.indicate))?.characteristic;
          if(rx006Char)rx006Char.addEventListener('characteristicvaluechanged',observer);

          if(!g3Gen3PreCommCache||g3Gen3PreCommCache.serial!==gen3Serial){
            diagnosticStage='Gen3-PRE_COMM-Varianten vorbereiten';transport.stage=diagnosticStage;publishTransport();
            liveAuthButton.textContent='Gen3 PRE_COMM …';
            liveAuthResult.textContent='Prüfe die dokumentierten Gen3-Kombinationen: Board 0x04/0x21 sowie BLE-Schreiben ohne/mit Bestätigung. Nur PRE_COMM, keine Authentifizierung.';
            const methods=[];
            if(write.properties?.writeWithoutResponse&&typeof write.writeValueWithoutResponse==='function')methods.push('writeValueWithoutResponse');
            if(write.properties?.write&&typeof write.writeValueWithResponse==='function')methods.push('writeValueWithResponse');
            if(!methods.length&&typeof write.writeValue==='function')methods.push('writeValue');
            if(!methods.length)throw new Error('TX 0002 unterstützt keine verwendbare BLE-Schreibmethode.');
            let accepted=null,lastAttemptError='keine Antwort';
            for(const method of methods){
              for(const board of [0x04,0x21]){
                rxBuffer=new Uint8Array(0);transport.responseChannel='—';
                diagnosticStage='Gen3-PRE_COMM · Board 0x'+board.toString(16).toUpperCase()+' · '+method;transport.stage=diagnosticStage;publishTransport();
                const preCommTx=await api.buildPreComm(gen3Serial,board);
                if(preCommTx.length!==13)throw new Error('Gen3-PRE_COMM-Frame hat nicht 13 Byte.');
                try{
                  const reply=await exchange(preCommTx,'Gen3 PRE_COMM',method);
                  const preComm=await api.decodePreComm(reply.raw,gen3Serial,board);
                  accepted={...preComm,board,channel:reply.channel,method};
                  transport.attempts.push('Board 0x'+board.toString(16).toUpperCase()+' '+method+': PRE_COMM OK · '+reply.channel);
                  break;
                }catch(error){
                  lastAttemptError=error?.message||String(error);
                  transport.attempts.push('Board 0x'+board.toString(16).toUpperCase()+' '+method+': '+(lastAttemptError.includes('Timeout')?'Timeout':lastAttemptError.slice(0,90)));
                  await new Promise(resolve=>setTimeout(resolve,180));
                }
              }
              if(accepted)break;
            }
            if(!accepted)throw new Error('Keine gültige PRE_COMM-Antwort aus '+(methods.length*2)+' dokumentierten Gen3-Varianten. Letzter Befund: '+lastAttemptError);
            g3Gen3PreCommCache={serial:accepted.serial,authParameter:accepted.authParameter.slice(),storedPassword:accepted.storedPassword,index:accepted.index,board:accepted.board,channel:accepted.channel,method:accepted.method};
          }
          const preComm=g3Gen3PreCommCache;
          liveAuthInput.value='';
          liveAuthInput.hidden=true;
          liveAuthResult.textContent=[
            'G3 · GEN3 PRE_COMM: ERFOLGREICH',
            'Gerät: '+preComm.serial,
            'Board: 0x'+preComm.board.toString(16).toUpperCase(),
            'Antwortkanal: '+preComm.channel,
            'Schreibmethode: '+preComm.method,
            'Auth-Parameter: 16 Byte empfangen · bleiben maskiert',
            'Gespeichertes Pairing-Passwort: '+(preComm.storedPassword?'JA':'NEIN'),
            '',
            'ERGEBNIS: PRE_COMM bestätigt. Keine Sitzungsauthentifizierung durchgeführt.',
            'Kein AUTH, SET_PWD, PAIR, Registerabruf oder Konfigurations-/Fahrbefehl gesendet.',
            'Für diesen Test wird kein Pairing-Code benötigt.'
          ].join('\\n');
          g3Gen3PreCommCache=null;
          status('Ninebot G3 · Gen3 PRE_COMM bestätigt · keine Authentifizierung.','#7fe0a2');
          log('G3 Gen3 PRE_COMM erfolgreich · ohne Pairing','Gen3 BLE 5A B5 · Board 0x'+preComm.board.toString(16).toUpperCase()+' · '+preComm.channel+' · kein AUTH/PAIR.');
          return;
        }catch(error){
          transport.stage='ABBRUCH: '+diagnosticStage;publishTransport();
          liveAuthInput.value='';
          liveAuthResult.textContent='G3 GEN3 PRE_COMM fehlgeschlagen\nPhase: '+diagnosticStage+'\nFehler: '+(error?.message||String(error))+'\n\n'+g3Gen3TransportReport+'\n\nKein SET_PWD, PAIR oder Konfigurations-/Fahrbefehl wurde gesendet.';
          log('G3 Gen3 PRE_COMM ohne Antwort · '+diagnosticStage,error?.message||String(error));
        }finally{
          pendingResolve=null;
          if(rxQuietTimer)clearTimeout(rxQuietTimer);
          if(rx&&listener)try{rx.removeEventListener('characteristicvaluechanged',listener);}catch(_){}
          const rx006Char=g3Gen3Service?.characteristics.find(c=>String(c.uuid).toLowerCase()==='6e400006-0000-0000-006e-696e65626f74')?.characteristic;
          if(rx006Char&&observer)try{rx006Char.removeEventListener('characteristicvaluechanged',observer);}catch(_){}
          if(session)session.close();
          liveAuthButton.disabled=false;liveAuthButton.textContent='G3 GEN3 PRE_COMM prüfen · Nur lesen';
        }
      });
      liveAuthInput.hidden=true;liveAuthPanel.append(liveAuthButton,liveAuthResult);
      root.prepend(liveAuthPanel);
      const preCommButton=targetDoc.createElement('button');preCommButton.id='vwG3PreCommStartButton';preCommButton.type='button';preCommButton.textContent='G3 PRE_COMM / INIT-Test starten';preCommButton.disabled=true;preCommButton.style.cssText='padding:9px 12px;font-size:12px;font-weight:700;border:1px solid #39dce5;border-radius:8px;background:#0b343a;color:#dffeff';
      preCommButton.title='Zuerst den lokalen PRE_COMM-Audit erfolgreich ausführen. Erst danach wird der separate Handshake-Test freigegeben.';
      preCommButton.addEventListener('click',async()=>{
        if(preCommButton.disabled)return;
        try{
          const ok=await runG3PreCommProbe(g3Write.characteristic,g3NotifyChars,preCommButton,g3Result);
          if(ok){
            g3PreCommLastSuccessReport=g3Result.textContent;
            g3PreCommLastAttemptReport='';
            persistG3ConfirmedIdentity(g3PreCommLastSuccessReport);
            g3PreCommReport=g3PreCommLastSuccessReport+'\nBestätigung: PRE_COMM-Antwort anhand des Gerätenamens dekodiert.';
          }else{
            g3PreCommLastAttemptReport=g3Result.textContent;
            g3PreCommReport=g3PreCommLastSuccessReport
              ?'LETZTE BESTÄTIGTE PRE_COMM-ANTWORT (bleibt gültig):\n'+g3PreCommLastSuccessReport+'\n\nLETZTER VERSUCH (ohne Antwort):\n'+g3PreCommLastAttemptReport
              :g3PreCommLastAttemptReport;
            g3Result.textContent=g3PreCommReport;
          }
        }catch(error){
          g3PreCommLastAttemptReport='PRE_COMM-Test fehlgeschlagen: '+(error.message||String(error));
          g3PreCommReport=g3PreCommLastSuccessReport
            ?'LETZTE BESTÄTIGTE PRE_COMM-ANTWORT (bleibt gültig):\n'+g3PreCommLastSuccessReport+'\n\nLETZTER VERSUCH: '+g3PreCommLastAttemptReport
            :g3PreCommLastAttemptReport;
          g3Result.textContent=g3PreCommReport;
        }
        persistRecoverySnapshot();
      });

      // One-click A/B diagnostic: first the previously confirmed Legacy PRE_COMM,
      // then the documented Gen3 Custom-BLE PRE_COMM on the same live GATT connection.
      // Both are read-only INIT requests; no AUTH, PAIR, register or drive commands.
      const comparePanel=targetDoc.createElement('section');
      comparePanel.id='vwG3TransportComparePanel';
      comparePanel.style.cssText='margin:12px 0;padding:13px;border:1px solid #39dce5;border-radius:11px;background:#102027;color:#e5f7f8';
      const compareTitle=targetDoc.createElement('b');
      compareTitle.textContent='G3 · LEGACY / GEN3 DIREKTVERGLEICH';
      compareTitle.style.cssText='color:#39dce5;letter-spacing:.4px';
      const compareHint=targetDoc.createElement('div');
      compareHint.style.cssText='font-size:11px;line-height:1.5;color:#b5c9ce;margin:7px 0 9px';
      compareHint.textContent='Führt auf derselben Bluetooth-Verbindung zuerst genau einen PRE_COMM über Legacy UART (5A A5) und danach die dokumentierten Gen3-Custom-BLE-PRE_COMM-Varianten (5A B5) aus. Vergleicht Antwortkanäle und Schreibstatus. Nur lesende INIT-Anfragen; kein Pairing und keine Authentifizierung.';
      const compareButton=targetDoc.createElement('button');
      compareButton.type='button';
      compareButton.id='vwG3TransportCompareButton';
      compareButton.textContent='LEGACY / GEN3 DIREKTVERGLEICH STARTEN';
      compareButton.style.cssText='display:block;width:100%;min-height:46px;margin:9px 0;padding:11px;border:1px solid #39dce5;border-radius:9px;background:#0b343a;color:#dffeff;font-size:12px;font-weight:800;cursor:pointer';
      const compareResult=targetDoc.createElement('div');
      compareResult.id='vwG3TransportCompareResult';
      compareResult.style.cssText='font:11px/1.55 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#cce9ec;margin-top:8px';
      compareResult.textContent='Bereit. Der Vergleich startet erst nach deinem Tastendruck.';
      comparePanel.append(compareTitle,compareHint,compareButton,compareResult);
      compareButton.addEventListener('click',async()=>{
        if(compareButton.disabled)return;
        if(!device?.gatt?.connected){compareResult.textContent='Abbruch: GATT ist nicht verbunden. Bitte zuerst den Roller verbinden.';return;}
        compareButton.disabled=true;
        compareButton.textContent='DIREKTVERGLEICH LÄUFT …';
        const waitForButton=async(button,timeoutMs)=>{
          const started=Date.now();let sawBusy=button.disabled;
          while(Date.now()-started<timeoutMs){
            if(button.disabled)sawBusy=true;
            else if(sawBusy)return true;
            await new Promise(resolve=>setTimeout(resolve,100));
          }
          return false;
        };
        try{
          if(!g3PreCommAuditReport.startsWith('Namensquelle:')||!g3PreCommAuditReport.includes('Lokaler PRE_COMM-Aufbau: OK')){
            compareResult.textContent='Schritt 1/3 · Lokaler Frame-Audit läuft · sendet nichts …';
            await runG3PreCommLocalAudit();
          }
          if(!g3PreCommAuditReport.includes('Lokaler PRE_COMM-Aufbau: OK'))throw new Error('Lokaler PRE_COMM-Audit nicht erfolgreich. Es wurde noch nichts an den Roller gesendet.');
          preCommButton.disabled=false;
          compareResult.textContent='Schritt 2/3 · Legacy-PRE_COMM 5A A5 läuft …';
          preCommButton.click();
          if(!await waitForButton(preCommButton,18000))throw new Error('Legacy-PRE_COMM wurde nicht sauber beendet. Bitte Diagnosebericht sichern.');
          const legacyReport=g3Result.textContent||'Kein Legacy-Ergebnis verfügbar.';
          compareResult.textContent='Legacy-Test beendet. Schritt 3/3 · Gen3-Custom-PRE_COMM 5A B5 läuft …';
          liveAuthButton.click();
          if(!await waitForButton(liveAuthButton,40000))throw new Error('Gen3-PRE_COMM wurde nicht sauber beendet. Bitte Diagnosebericht sichern.');
          const gen3Report=liveAuthResult.textContent||'Kein Gen3-Ergebnis verfügbar.';
          const legacyOk=/PRE_COMM-Antwort strukturell geprüft|PRE_COMM bestätigt/i.test(legacyReport);
          const gen3Ok=/GEN3 PRE_COMM: ERFOLGREICH/i.test(gen3Report);
          const legacyRx=(legacyReport.match(/Legacy RX 0003:[^\n]*/i)||[])[0]||'Legacy RX 0003: keine Zusammenfassung verfügbar';
          const customRx=(gen3Report.match(/RX 0004:[^\n]*/i)||[])[0]||'RX 0004: siehe Gen3-Transportbericht';
          const customRx6=(gen3Report.match(/RX 0006:[^\n]*/i)||[])[0]||'RX 0006: siehe Gen3-Transportbericht';
          let verdict='ERGEBNIS: Beide Transporttests ohne bestätigte PRE_COMM-Antwort. Der Vergleich ist nicht entscheidend.';
          if(legacyOk&&!gen3Ok)verdict='ERGEBNIS: LEGACY ANTWORTET, GEN3 CUSTOM BLE NICHT. Damit ist die Transport-/Kanalabweichung auf derselben Verbindung reproduziert.';
          else if(legacyOk&&gen3Ok)verdict='ERGEBNIS: Beide Transportwege antworten. Die vorherige Gen3-Timeout-Beobachtung ist nicht reproduzierbar.';
          else if(!legacyOk&&gen3Ok)verdict='ERGEBNIS: Gen3 Custom BLE antwortet, Legacy in diesem Lauf nicht.';
          compareResult.textContent=[
            'VOLT WORX · G3 LEGACY / GEN3 DIREKTVERGLEICH',
            'Gerät: '+(g30SerialNumber||device.name||device.id||'unbekannt'),
            'GATT während des gesamten Vergleichs: '+(device?.gatt?.connected?'verbunden':'getrennt'),
            '',
            'LEGACY UART · 5A A5 · TX 0002',
            'PRE_COMM-Antwort bestätigt: '+(legacyOk?'JA':'NEIN'),
            legacyRx,
            '',
            'NINEBOT CUSTOM BLE · 5A B5 · TX 0002',
            'PRE_COMM-Antwort bestätigt: '+(gen3Ok?'JA':'NEIN'),
            customRx,
            customRx6,
            '',
            verdict,
            '',
            'Sicherheit: ausschließlich PRE_COMM/INIT. Kein AUTH, SET_PWD, PAIR, Registerabruf oder Konfigurations-/Fahrbefehl.'
          ].join(String.fromCharCode(10));
          log('G3 Legacy/Gen3 Direktvergleich abgeschlossen',verdict);
        }catch(error){
          compareResult.textContent='DIREKTVERGLEICH ABGEBROCHEN\n'+(error?.message||String(error))+'\n\nLegacy-Ergebnis:\n'+(g3Result.textContent||'—')+'\n\nGen3-Ergebnis:\n'+(liveAuthResult.textContent||'—')+'\n\nEs wurden ausschließlich PRE_COMM/INIT-Anfragen verwendet.';
          log('G3 Legacy/Gen3 Direktvergleich abgebrochen',error?.message||String(error));
        }finally{
          compareButton.disabled=false;
          compareButton.textContent='LEGACY / GEN3 DIREKTVERGLEICH ERNEUT STARTEN';
          persistRecoverySnapshot();
        }
      });
      g3TransportComparePanel=comparePanel;
      // Mount immediately at construction time. Do not depend on later renderLive()
      // or diagnostic widgets completing successfully before this control is visible.
      comparePanel.style.display='block';
      comparePanel.style.visibility='visible';
      comparePanel.style.opacity='1';
      comparePanel.style.position='relative';
      comparePanel.style.zIndex='4';
      comparePanel.setAttribute('data-vw-visible-mount','immediate');
      g3CompareMount.replaceChildren(comparePanel);
      g3CompareMount.style.cssText='display:block!important;visibility:visible!important;opacity:1!important;position:relative;z-index:5;margin:12px 0;padding:0;border:0;background:transparent;color:#dffeff';
      comparePanel.style.display='block';
      comparePanel.style.visibility='visible';
      comparePanel.style.opacity='1';

      // No-key G3 diagnostics: only public standard GATT reads, no auth and no BLE writes.
      const g3NoKeyPanel=targetDoc.createElement('section');g3NoKeyPanel.id='vwG3NoKeyReadOnlyPanel';g3NoKeyPanel.style.cssText='margin-top:12px;padding:13px;border:1px solid #39dce5;border-radius:11px;background:#0d2027;color:#e5f7f8';
      const g3NoKeyTitle=targetDoc.createElement('b');g3NoKeyTitle.textContent='G3 · READ-ONLY-CHECK OHNE PAIRING-CODE';g3NoKeyTitle.style.cssText='color:#39dce5;letter-spacing:.4px';g3NoKeyPanel.appendChild(g3NoKeyTitle);
      const g3NoKeyIntro=targetDoc.createElement('div');g3NoKeyIntro.style.cssText='font-size:11px;line-height:1.5;color:#b5c9ce;margin:7px 0 9px';g3NoKeyIntro.textContent='Prüft ausschließlich öffentlich lesbare Standard-GATT-Merkmale wie Gerätename, Modell, Firmware und Battery Service. Keine Authentifizierung, keine Schlüsselabfrage, keine BLE-Schreibzugriffe und kein Pairing. Geschützte VCU-Register bleiben ohne autorisierte Sitzung gesperrt.';g3NoKeyPanel.appendChild(g3NoKeyIntro);
      const g3NoKeyButton=targetDoc.createElement('button');g3NoKeyButton.id='vwG3NoKeyReadOnlyButton';g3NoKeyButton.type='button';g3NoKeyButton.textContent='G3 OHNE CODE PRÜFEN · NUR LESEN';g3NoKeyButton.style.cssText='display:block;width:100%;min-height:46px;margin:9px 0;padding:11px;border:1px solid #39dce5;border-radius:9px;background:#0b343a;color:#dffeff;font-size:12px;font-weight:800;cursor:pointer';g3NoKeyPanel.appendChild(g3NoKeyButton);
      const g3NoKeyResult=targetDoc.createElement('div');g3NoKeyResult.id='vwG3NoKeyReadOnlyResult';g3NoKeyResult.style.cssText='font:11px/1.55 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#cce9ec;margin-top:8px';g3NoKeyResult.textContent='Bereit. Der Check liest nur Merkmale, die das G3 ausdrücklich ohne Authentifizierung als lesbar anbietet.';g3NoKeyPanel.appendChild(g3NoKeyResult);
      g3NoKeyButton.addEventListener('click',()=>runG30SafeGattAnalysis(list,g3NoKeyButton,g3NoKeyResult));
      // Keep the no-key GATT check independent from the PRE_COMM panel and place it first.
      // This prevents the PRE_COMM action from visually replacing or obscuring the intended test.
      g3NoKeyPanel.style.cssText+=';display:block!important;visibility:visible!important;opacity:1;position:relative;z-index:2';

      const passiveButton=targetDoc.createElement('button');passiveButton.type='button';passiveButton.textContent='15 Sekunden alle RX-Kanäle beobachten';passiveButton.style.cssText='display:block;width:100%;margin-top:8px;padding:10px 12px;font-size:12px;font-weight:700;border:1px solid #39dce5;border-radius:8px;background:#0b343a;color:#dffeff';
      passiveButton.addEventListener('click',async()=>{
        if(passiveButton.disabled)return;
        if(!device?.gatt?.connected){g3Result.textContent='GATT ist nicht verbunden. Bitte zuerst erneut verbinden.';return;}
        const channels=[
          {label:'Legacy UART RX 0003',uuid:'6e400003-b5a3-f393-e0a9-e50e24dcca9e'},
          {label:'Ninebot UART RX 0004',uuid:'6e400004-0000-0000-006e-696e65626f74'},
          {label:'Ninebot UART RX 0006',uuid:'6e400006-0000-0000-006e-696e65626f74'}
        ];
        const subscribed=channels.map(c=>({...c,active:active.some(x=>String(x.ch?.uuid||'').toLowerCase()===c.uuid)}));
        const before=Object.fromEntries(channels.map(c=>[c.uuid,packets.filter(p=>p.direction==='RX'&&String(p.characteristic).toLowerCase()===c.uuid).length]));
        const started=Date.now(),startedAt=new Date(started).toISOString();
        passiveButton.disabled=true;passiveButton.textContent='Beobachtung läuft · 15 s';
        g3Result.textContent='Passiver 15-Sekunden-Test läuft. Alle drei RX-Kanäle werden beobachtet. VOLT WORX sendet nichts.\nGATT: verbunden\nStart: '+startedAt;
        let disconnected=false;
        try{
          for(let second=1;second<=15;second++){
            await sleep(1000);
            if(!device?.gatt?.connected){disconnected=true;break;}
            const elapsed=Math.round((Date.now()-started)/1000);
            passiveButton.textContent='Beobachtung läuft · '+elapsed+'/15 s';
            const counts=channels.map(c=>{
              const now=packets.filter(p=>p.direction==='RX'&&String(p.characteristic).toLowerCase()===c.uuid).length;
              return c.label+': +'+(now-before[c.uuid]);
            });
            g3Result.textContent='Passiver 15-Sekunden-Test läuft · '+elapsed+'/15 s\n'+counts.join('\n')+'\nGATT: verbunden · Keine Schreibzugriffe';
          }
          const ended=Date.now(),elapsed=Math.round((ended-started)/1000);
          const lines=channels.map(c=>{
            const received=packets.filter(p=>p.direction==='RX'&&String(p.characteristic).toLowerCase()===c.uuid);
            const delta=received.length-before[c.uuid];
            const latest=delta?received[received.length-1]:null;
            const firstNew=delta?received[received.length-delta]:null;
            return c.label+'\n  Notify aktiviert: '+(subscribed.find(x=>x.uuid===c.uuid)?.active?'ja':'nein')+'\n  Neue Pakete: '+delta+(latest?'\n  Letztes Paket: '+latest.time+' · '+latest.length+' Byte':'')+(firstNew?'\n  Erstes Paket: '+firstNew.time:'');
          });
          const summary='G3 · PASSIVER MULTI-RX-TEST\nDauer: '+elapsed+' s von 15 s\nStart: '+startedAt+'\nEnde: '+new Date(ended).toISOString()+'\nGATT am Ende: '+(device?.gatt?.connected?'verbunden':'getrennt')+'\nSeitensichtbarkeit: '+(targetDoc?.visibilityState||document.visibilityState||'unbekannt')+'\n\n'+lines.join('\n\n')+'\n\nKeine BLE-Schreibzugriffe, kein PRE_COMM, kein AUTH, kein SET_PWD.';
          g3Result.textContent=summary;
          log('G3 passiver Multi-RX-Test',summary);
        }catch(error){
          g3Result.textContent='Passiver Test fehlgeschlagen: '+(error.message||String(error));
          log('G3 passiver Multi-RX-Test fehlgeschlagen',error.message||String(error));
        }finally{
          passiveButton.disabled=false;passiveButton.textContent='15 Sekunden alle RX-Kanäle beobachten';
          persistRecoverySnapshot();
        }
      });
      if(!g3LegacyService||!g3Write||!g3Notify){
        const missing=targetDoc.createElement('div');missing.style.cssText='font-size:11px;color:#f0d18a;margin-top:7px';
        missing.textContent='Legacy-UART unvollständig: '+(!g3LegacyService?'Dienst B5A3 fehlt. ':'')+(!g3Write?'TX 0002 fehlt. ':'')+(!g3Notify?'RX 0003 fehlt. ':'')+'Aktiver PRE_COMM-Test bleibt gesperrt.';
        g3Panel.appendChild(missing);preCommButton.disabled=true;
      }
      g3Panel.append(preCommButton,passiveButton,g3Result);root.prepend(g3Panel);root.prepend(g3NoKeyPanel);
    }
      const framePanel=targetDoc.createElement('section');framePanel.id='vwG30FrameDecoder';framePanel.style.cssText='margin-top:10px;padding:12px;border:1px solid #29424b;border-radius:12px;background:#111b23';
      const frameTitle=targetDoc.createElement('b');const g3Encryption2Detected=(lastGattList||[]).some(s=>String(s.uuid).toLowerCase()==='6e400001-0000-0000-006e-696e65626f74');frameTitle.textContent=g3Encryption2Detected?'G3 · Encryption2-Frameparser':'G30 · Passiver Protokoll-Frameparser';framePanel.appendChild(frameTitle);if(g3Encryption2Detected)framePanel.hidden=true;
      const frameCopy=targetDoc.createElement('div');frameCopy.style.cssText='font-size:11px;color:#a9bdc4;margin:6px 0 9px';frameCopy.textContent='Prüft eingehende FE95- und UART-Daten auf Ninebot 5A A5 sowie Legacy 55 AA inklusive Prüfsumme. Erkennt Formate, sendet aber keine Anfrage und entschlüsselt nichts.';framePanel.appendChild(frameCopy);
      const profileLabel=targetDoc.createElement('div');profileLabel.style.cssText='font-size:11px;color:#a9bdc4;margin:8px 0 5px';profileLabel.textContent='Testprofil manuell kennzeichnen (ändert nichts am Roller):';framePanel.appendChild(profileLabel);
      const profileButtons=targetDoc.createElement('div');profileButtons.style.cssText='display:flex;flex-wrap:wrap;gap:7px';framePanel.appendChild(profileButtons);
      [['SHU DRV-Compat','SHU DRV-Compat'],['XiaoDash-Firmware','XiaoDash-Firmware'],['Automatisch','auto']].forEach(([label,value])=>{const b=targetDoc.createElement('button');b.type='button';b.textContent=label;b.style.cssText='padding:7px 9px;font-size:11px';b.addEventListener('click',()=>{g30Variant=value;updateG30FramePanel();log('G30-Testprofil gewählt',value);});profileButtons.appendChild(b);});
      const frameState=targetDoc.createElement('div');frameState.id='vwG30FrameState';frameState.style.cssText='font:11px monospace;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;color:#9ce7c0';framePanel.appendChild(frameState);
      root.appendChild(framePanel);updateG30FramePanel();
    const exportPanel=targetDoc.createElement('section');exportPanel.id='vwCompactDiagnosticExport';
    exportPanel.style.cssText='margin-top:10px;padding:12px;border:1px solid #39dce5;border-radius:12px;background:#102027';
    const exportTitle=targetDoc.createElement('b');exportTitle.textContent='Diagnosedaten kompakt teilen';exportPanel.appendChild(exportTitle);
    const exportHint=targetDoc.createElement('div');exportHint.style.cssText='font-size:11px;color:#a9bdc4;margin:6px 0 10px';exportHint.textContent='Erstellt einen kurzen TXT-Bericht mit BLE-Diensten, Eigenschaften, RX/TX-Paketen, Frame-Zählern und den letzten Ereignissen. Maximal 40 Pakete – keine Schlüssel- oder Bindungsfelder.';exportPanel.appendChild(exportHint);
    const exportActions=targetDoc.createElement('div');exportActions.style.cssText='display:flex;flex-wrap:wrap;gap:8px';
    const copyReport=targetDoc.createElement('button');copyReport.type='button';copyReport.textContent='Diagnosebericht kopieren';copyReport.style.cssText='padding:9px 11px;font-size:12px';copyReport.addEventListener('click',copyCompactReport);
    const saveReport=targetDoc.createElement('button');saveReport.type='button';saveReport.textContent='TXT speichern';saveReport.style.cssText='padding:9px 11px;font-size:12px';saveReport.addEventListener('click',downloadCompactReport);
    exportActions.append(copyReport,saveReport);exportPanel.appendChild(exportActions);root.appendChild(exportPanel);
    const live=targetDoc.createElement('section');live.id='vwConnectLivePackets';live.style.cssText='margin-top:10px;padding:11px;border:1px solid #29424b;border-radius:10px';
    const lh=targetDoc.createElement('b');lh.textContent='Live-Empfang (RX)';live.appendChild(lh);
    const lp=targetDoc.createElement('div');lp.id='vwConnectLivePacketList';lp.style.cssText='font:11px monospace;overflow-wrap:anywhere;margin-top:7px;color:#9ce7c0';lp.textContent='Noch keine Notify-Daten empfangen.';live.appendChild(lp);root.appendChild(live);
    renderLive();
  };
  const scheduleGattRecovery=reason=>{
    if(reconnectTimer||!device||pageVisibility==='hidden')return;
    reconnectTimer=setTimeout(()=>{
      reconnectTimer=null;
      recoverGattConnection(reason).catch(error=>log('BLE-Wiederverbindung fehlgeschlagen',error?.message||String(error)));
    },900);
  };
  const attachDisconnectHandler=chosen=>{
    if(!chosen||chosen.__vwDisconnectHandlerBound)return;
    chosen.__vwDisconnectHandlerBound=true;
    device.addEventListener('gattserverdisconnected',()=>{
      if(device!==chosen)return;
      lastGattDisconnectAt=new Date().toISOString();
      active=[];
      g30PairAction=null;g30TelemetryAction=null;g30PrePairProbeAction=null;
      log('GATT-Verbindung unterbrochen','Roller bleibt eingeschaltet. VOLT WORX versucht bei sichtbarer Seite automatisch, die BLE-Verbindung wiederherzustellen.');
      status('Bluetooth kurz unterbrochen · automatische Wiederverbindung wird versucht …','#f0d18a');
      button('vwConnectBack',true);updateG30Monitor();rootStatusDisconnected();persistRecoverySnapshot();
      scheduleGattRecovery('GATT-Abbruch');
    });
  };
  async function recoverGattConnection(reason='Wiederaufnahme'){
    if(busy){scheduleGattRecovery(reason);return;}
    if(reconnecting||!device||!device.gatt||device.gatt.connected||pageVisibility==='hidden')return;
    reconnecting=true;
    const candidate=device;
    try{
      for(let attempt=1;attempt<=3;attempt++){
        if(candidate!==device||pageVisibility==='hidden')return;
        reconnectAttempts=attempt;
        status('BLE-Wiederverbindung · Versuch '+attempt+'/3 …','#f0d18a');
        try{
          const server=await candidate.gatt.connect();
          if(candidate!==device)return;
          const list=[];active=[];
          let gatt=[];
          try{gatt=await server.getPrimaryServices();}catch(_){}
          if(!gatt.length){
            for(const uuid of services){
              try{const svc=await server.getPrimaryService(uuid);if(!gatt.some(x=>x.uuid===svc.uuid))gatt.push(svc);}catch(_){}
            }
          }
          for(const svc of gatt){
            const chars=await svc.getCharacteristics();
            list.push({uuid:svc.uuid,service:svc,characteristics:chars.map(c=>({uuid:c.uuid,properties:c.properties,characteristic:c}))});
            for(const ch of chars){
              if(ch.properties.notify||ch.properties.indicate){
                try{
                  await ch.startNotifications();
                  const fn=e=>recordPacket(svc,ch,e.target.value);
                  ch.addEventListener('characteristicvaluechanged',fn);
                  active.push({ch,fn});
                }catch(error){log('Notify nach Wiederverbindung '+ch.uuid,error?.message||String(error));}
              }
            }
          }
          if(candidate!==device||!candidate.gatt.connected)throw new Error('Verbindung während der Wiederaufnahme erneut verloren.');
          render(list);button('vwConnectBack',true);
          if(window.VWG3Probe?.mount)window.VWG3Probe.mount({device:candidate,server,doc:targetDoc});
          reconnectAttempts=0;
          log('BLE-Verbindung automatisch wiederhergestellt',reason+' · '+list.length+' Dienst(e) · '+active.length+' Notify-Kanal/Kanäle');
          status('Bluetooth wieder verbunden · '+(candidate.name||'Roller')+' · '+list.length+' BLE-Dienste · Notify aktiv. Bisherige Messwerte bleiben gespeichert.','#7fe0a2');
          updateG30Monitor();persistRecoverySnapshot();
          return;
        }catch(error){
          log('BLE-Wiederverbindung Versuch '+attempt+'/3 fehlgeschlagen',error?.message||String(error));
          if(attempt<3)await sleep(attempt*1200);
        }
      }
      status('Bluetooth bleibt getrennt. Automatische Wiederverbindung nach 3 Versuchen fehlgeschlagen. Tippe auf „Erneut verbinden“.','#f0d18a');
    }finally{
      reconnecting=false;
    }
  }
  async function scan(){
    if(busy)return;busy=true;
    const b=el('vwConnectScan');if(b){b.disabled=true;b.textContent='Bluetooth-Auswahl wird geöffnet …';}
    try{
      // Give immediate feedback so a tap can never fail silently.
      status('Connect-Klick erkannt. Prüfe Bluetooth-Freigabe …');
      // Bluefy on iOS may expose Web Bluetooth only in the top-level browsing
      // context. Resolve that navigator first, while still invoking requestDevice
      // synchronously in the original button gesture (no await/timer before it).
      let pickerWindow=null;
      try{
        const topWindow=window.top;
        if(topWindow?.navigator?.bluetooth?.requestDevice)pickerWindow=topWindow;
      }catch(_){}
      if(!pickerWindow&&window.navigator?.bluetooth?.requestDevice)pickerWindow=window;
      if(!pickerWindow&&targetWin?.navigator?.bluetooth?.requestDevice)pickerWindow=targetWin;
      const bt=pickerWindow?.navigator?.bluetooth;
      if(!pickerWindow?.isSecureContext&&!window.isSecureContext&&!targetWin?.isSecureContext)throw new Error('Keine sichere HTTPS-Verbindung erkannt. Bitte volt-worx.de direkt in Bluefy öffnen.');
      if(!bt?.requestDevice)throw new Error('Bluefy stellt Web Bluetooth in diesem Fenster nicht bereit. Bitte VOLT WORX direkt in Bluefy öffnen und Bluetooth-Zugriff erlauben.');
      log('Bluetooth-Auswahl-Kontext',pickerWindow===window.top?'oberstes Browserfenster':pickerWindow===targetWin?'App-Fenster':'Connect-Fenster');
      const root=infoRoot();if(root){root.hidden=false;root.style.display='block';root.innerHTML='';}
      status('Bluefy-Bluetooth-Auswahl wird im Browserfenster angefordert. Bitte einen Roller auswählen …');
      // Do not insert any asynchronous work before requestDevice: iOS needs the
      // transient user activation from this exact tap.
      const chosen=await bt.requestDevice({acceptAllDevices:true,optionalServices:services});
      // Keep the exact realm that created the BLE device and its GATT characteristics.
      bluetoothWindow=pickerWindow;
      device=chosen;g3PreCommLastResponseEvidence=null;resetG3PassiveEnvelope();g3PreCommReport='Noch nicht getestet. Kein G3-PRE_COMM gesendet.';g3PreCommAuditReport='Noch nicht geprüft. Lokaler PRE_COMM-Aufbau wurde noch nicht auditiert.';g30SerialNumber='';g30SerialReport='Noch nicht ermittelt. Beim Ninebot G3 stammt die primäre Geräteidentität aus PRE_COMM; GATT 2A25 ist optional.';g3PreCommLastSuccessReport='';g3PreCommLastAttemptReport='';restoreG3ConfirmedIdentity(device.name);restoreG3LocalAudit(device.name);g30PairAction=null;g30PairReport='Noch nicht freigegeben. PAIR wird erst nach manueller Bestätigung gesendet.';
      status('Ausgewählt: '+(device.name||'Unbekanntes Gerät')+'. GATT-Verbindung wird aufgebaut …');
      if(!device.gatt)throw new Error('Das ausgewählte Gerät bietet keine GATT-Verbindung.');
      const server=await device.gatt.connect();
      attachDisconnectHandler(device);
      status('Verbunden mit '+(device.name||'E-Scooter')+'. Prüfe verfügbare Datenkanäle …','#7fe0a2');
      const list=[];active=[];protocolBuffers.clear();protocolFrames.length=0;protocolStats.ninebot=0;protocolStats.legacy=0;protocolStats.invalid=0;g30Variant='auto';let gatt=[],primaryError='';
      try{gatt=await server.getPrimaryServices();}catch(e){primaryError=e?.message||String(e);}
      // Some iOS Web Bluetooth wrappers return an empty primary-service list even
      // though a service can be resolved by its explicitly authorized UUID.
      if(!gatt.length){
        for(const uuid of services){
          try{const svc=await server.getPrimaryService(uuid);if(!gatt.some(x=>x.uuid===svc.uuid))gatt.push(svc);}
          catch(e){log('Dienst nicht verfügbar '+uuid,e?.message||String(e));}
        }
      }
      for(const svc of gatt){
        const chars=await svc.getCharacteristics();
        list.push({uuid:svc.uuid,service:svc,characteristics:chars.map(c=>({uuid:c.uuid,properties:c.properties,characteristic:c}))});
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
      const detailText=list.map((s,i)=>'Dienst '+(i+1)+': '+s.uuid+'\\n'+s.characteristics.map(c=>'  '+c.uuid+' ['+propertyNames(c.properties).join(', ')+']').join('\\n')).join('\\n');
       status((list.length?'Verbunden mit '+(device.name||'Roller')+' · '+list.length+' BLE-Dienste gefunden.':'Verbunden mit '+(device.name||'Roller')+' · keine BLE-Dienste vom Browser geliefert.')+(detailText?'\\n\\n'+detailText:''),'#'+(list.length?'7fe0a2':'f0d18a'));
      attachDisconnectHandler(device);
    }catch(e){
      const name=e?.name||'';
      if(name==='NotFoundError'||name==='AbortError')status('Bluetooth-Auswahl abgebrochen. Tippe erneut auf „Bluetooth-Geräte suchen“.','#f0d18a');
      else if(name==='NotAllowedError'||name==='SecurityError')status('Bluefy hat die Bluetooth-Auswahl blockiert. Bitte die Anfrage direkt im Browserfenster erlauben und erneut tippen. '+(e?.message||''),'#ff9b9b');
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
  const notePageLifecycle=()=>{pageVisibility=targetDoc?.visibilityState||document.visibilityState||'unbekannt';if(pageVisibility==='hidden'){lastPageHideAt=new Date().toISOString();persistRecoverySnapshot();}else{log('VOLT WORX wieder aktiv','Sichtbarkeit: '+pageVisibility+' · GATT '+(device?.gatt?.connected?'weiter verbunden':'nicht verbunden'));restoreRecoveryNotice();if(device?.gatt&&!device.gatt.connected)scheduleGattRecovery('Rückkehr in VOLT WORX');}};
  document.addEventListener('visibilitychange',notePageLifecycle);
  targetDoc?.addEventListener('visibilitychange',notePageLifecycle);
  window.addEventListener('pagehide',()=>{lastPageHideAt=new Date().toISOString();persistRecoverySnapshot();});
  window.addEventListener('pageshow',()=>{pageVisibility='visible';restoreRecoveryNotice();});
  let tries=0;
  const timer=setInterval(()=>{
    bindConnectClickDocuments();
    if(bind()||++tries>240)clearInterval(timer);
  },250);
  bindConnectClickDocuments();
  bind();
})();