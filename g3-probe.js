/* VOLT WORX G3 protocol probe.
 * Read-only PRE_COMM negotiation only. No pairing, password changes, register writes or controls.
 * AES block implementation is an independent WebCrypto implementation of the published interoperability protocol.
 */
(() => {
  const SERVICE='6e400001-0000-0000-006e-696e65626f74';
  const WRITE='6e400002-0000-0000-006e-696e65626f74';
  const NORDIC='6e400001-b5a3-f393-e0a9-e50e24dcca9e';
  const NWRITE='6e400002-b5a3-f393-e0a9-e50e24dcca9e';
  const NNOTIFY='6e400003-b5a3-f393-e0a9-e50e24dcca9e';
  const NOTIFY='6e400004-0000-0000-006e-696e65626f74';
  const FW=Uint8Array.from('97CFB802844143DE56002B3B34780A5D'.match(/../g),x=>parseInt(x,16));
  const Z=new Uint8Array(16);
  const bytesHex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('').toUpperCase();
  const fromHex=s=>Uint8Array.from((s.match(/.{1,2}/g)||[]).map(x=>parseInt(x,16)));
  const join=(...parts)=>{const a=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const p of parts){a.set(p,o);o+=p.length;}return a;};
  const xor=(a,b)=>Uint8Array.from(a,(v,i)=>v^b[i]);
  const u16le=n=>Uint8Array.of(n&255,(n>>8)&255);
  async function sha1(a,b){const x=new Uint8Array(32);x.set(a.slice(0,16));if(b)x.set(b.slice(0,16),16);return new Uint8Array(await crypto.subtle.digest('SHA-1',x)).slice(0,16);}
  async function aesBlock(key,block){const k=await crypto.subtle.importKey('raw',key,{name:'AES-CBC'},false,['encrypt']);const out=new Uint8Array(await crypto.subtle.encrypt({name:'AES-CBC',iv:Z},k,block));return out.slice(0,16);}
  async function makeKey(name){return sha1(new TextEncoder().encode(name),null);}
  async function makePreComm(name,sync2,board,gen2){
    const key=await makeKey(name,gen2?FW:null);
    const plain=Uint8Array.of(0x5A,sync2,0,0x3E,board,0x5B,0);
    const stream=await aesBlock(key,gen2?FW:Z);
    const payload=xor(plain.slice(3),stream);
    const sum=plain.slice(3).reduce((a,b)=>a+b,0);
    return join(plain.slice(0,3),payload,Uint8Array.of(0,0,(~sum)&255,((~sum)>>8)&255,0,0));
  }
  async function decryptPre(data,name,gen2){
    if(data.length<43||data[0]!==0x5A||data[1]!==0xA5||data[2]!==0x1E)return null;
    const key=await makeKey(name);
    const stream=await aesBlock(key,gen2?FW:Z);
    const payload=xor(data.slice(3,-6),stream);
    if(payload.length<34||payload[1]!==0x3E||payload[2]!==0x5B)return null;
    const auth=payload.slice(4,20),serial=new TextDecoder().decode(payload.slice(20,34)).replace(/\0/g,'').trim();
    return {auth,serial,index:payload[3],payloadLength:data[2],board:payload[0]};
  }
  function panel(doc){
    let p=doc.getElementById('vwG3Probe');
    if(p)return p;
    const root=doc.getElementById('vwConnectDeviceInfo');if(!root)return null;
    p=doc.createElement('section');p.id='vwG3Probe';
    p.style.cssText='margin-top:12px;padding:12px;border:1px solid #39dce5;border-radius:12px';
    p.innerHTML='<b>G3-Protokollprüfung · sicherer Modus</b><p style="font-size:11px;color:#a9bdc4;margin:6px 0">Sendet ausschließlich eine nicht verändernde PRE_COMM-Protokollanfrage. Keine Kopplung, keine Passwortänderung und keine Fahrzeugsteuerung.</p><div data-g3-status style="font-size:12px;margin:8px 0">Bereit zur Protokollprüfung.</div><button type="button" data-g3-run>G3-Protokoll prüfen</button><div data-g3-result style="font-size:11px;overflow-wrap:anywhere;margin-top:8px"></div>';
    root.appendChild(p);return p;
  }
  async function run({device,server,doc}){
    const p=panel(doc);if(!p)return;
    const status=p.querySelector('[data-g3-status]'),result=p.querySelector('[data-g3-result]'),btn=p.querySelector('[data-g3-run]');
    btn.disabled=true;result.textContent='';status.textContent='Lese den Bluetooth-Gerätenamen und bereite den sicheren Protokolltest vor …';
    try{
      let name=device.name||'';
      try{const c=await server.getPrimaryService('00001800-0000-1000-8000-00805f9b34fb');const ch=await c.getCharacteristic('00002a00-0000-1000-8000-00805f9b34fb');const v=await ch.readValue();const n=new TextDecoder().decode(v).replace(/\0/g,'').trim();if(n)name=n;}catch(_){}
      if(!name)throw new Error('Der Bluetooth-Gerätename konnte nicht gelesen werden; der Schlüssel für die Protokollprüfung fehlt.');
      const services=await server.getPrimaryServices();
      const available=new Map();
      for(const s of services){for(const c of await s.getCharacteristics())available.set(c.uuid.toLowerCase(),c);}
      const attempts=[
        {label:'Encryption2 Gen3 · Ninebot-Dienst',write:WRITE,notify:NOTIFY,sync:0xA5,gen2:false},
        {label:'Encryption2 Gen2 · Nordic-UART-Dienst',write:NWRITE,notify:NNOTIFY,sync:0xA5,gen2:true}
      ];
      let found=null;let notifyCount=0;let lastRaw='';
      for(const a of attempts){
        const w=available.get(a.write),n=available.get(a.notify);
        if(!w||!n)continue;
        status.textContent='Prüfe '+a.label+' …';
        const queue=[];let wake;
        const listener=e=>{const raw=new Uint8Array(e.target.value.buffer.slice(e.target.value.byteOffset,e.target.value.byteOffset+e.target.value.byteLength));notifyCount++;lastRaw=bytesHex(raw);queue.push(raw);if(wake){wake();wake=null;}};
        n.addEventListener('characteristicvaluechanged',listener);
        try{
          for(const board of [0x04]){
            const frame=await makePreComm(name,a.sync,board,a.gen2);
            try{if(w.properties.writeWithoutResponse)await w.writeValueWithoutResponse(frame);else await w.writeValueWithResponse(frame);}catch(e){continue;}
            const until=Date.now()+2200;
            while(Date.now()<until){
              const raw=queue.shift();
              if(raw){
                const parsed=await decryptPre(raw,name,a.gen2);
                if(parsed){found={...parsed,label:a.label,board,uuid:a.notify,name};break;}
              }else await new Promise(resolve=>{wake=resolve;setTimeout(()=>{if(wake===resolve)wake=null;resolve();},Math.min(250,Math.max(1,until-Date.now())));});
            }
            if(found)break;
          }
        }finally{n.removeEventListener('characteristicvaluechanged',listener);}
        if(found)break;
      }
      if(!found){
        status.textContent='Keine gültige PRE_COMM-Antwort erhalten.';
        result.textContent='Gerätename: '+name+'\nNotify-Antworten während des Tests: '+(typeof notifyCount==='number'?notifyCount:0)+'\nLetztes Rohpaket: '+(lastRaw||'keines empfangen')+'\n\nDie PRE_COMM-Anfrage wurde nur an die dokumentierte BLE-Board-Adresse 0x04 gesendet. Keine Kopplung gestartet und kein Fahrzeugwert verändert.';
      }else{
        status.textContent='Protokollantwort erkannt · '+found.label;
        result.textContent='Gerätename: '+found.name+'\nSeriennummer aus Antwort: '+(found.serial||'nicht lesbar')+'\nAntwort-Board: 0x'+found.board.toString(16).toUpperCase()+'\nAntwortlänge: '+found.payloadLength+' Byte\n\nDie Protokollprüfung war erfolgreich. Die nächste Stufe benötigt eine bewusste Kopplungsfreigabe oder einen vorhandenen 16-Byte-Pairing-Schlüssel. Dieser Test hat nichts am Roller geändert.';
        result.style.whiteSpace='pre-wrap';
        p.dataset.g3Ready='1';
        p.dataset.g3Serial=found.serial||'';
        p.dataset.g3Auth=bytesHex(found.auth);
      }
    }catch(e){status.textContent='Protokollprüfung fehlgeschlagen.';result.textContent=e?.message||String(e);}
    finally{btn.disabled=false;}
  }
  function mount(args){const p=panel(args.doc);if(!p)return;const b=p.querySelector('[data-g3-run]');if(b&&!b.dataset.bound){b.dataset.bound='1';b.addEventListener('click',()=>run(args));}}
  window.VWG3Probe={run,mount};
})();