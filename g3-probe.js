/* VOLT WORX · Ninebot G3 read-only Encryption2 probe.
 * PRE_COMM + existing-key AUTH + one documented BLE-board firmware READ.
 * Never sends SET_PWD, PAIR, WRITE, driving or configuration commands.
 * Password is memory-only, never persisted, logged or exported.
 */
(() => {
  const SERVICE='6e400001-b5a3-f393-e0a9-e50e24dcca9e';
  const TX='6e400002-b5a3-f393-e0a9-e50e24dcca9e';
  const RX='6e400003-b5a3-f393-e0a9-e50e24dcca9e';
  const FW=Uint8Array.from([0x97,0xCF,0xB8,0x02,0x84,0x41,0x43,0xDE,0x56,0x00,0x2B,0x3B,0x34,0x78,0x0A,0x5D]);
  const enc=new TextEncoder();
  const hex=b=>Array.from(b,v=>v.toString(16).padStart(2,'0')).join(' ').toUpperCase();
  const concat=(a,b)=>{const x=new Uint8Array(a.length+b.length);x.set(a);x.set(b,a.length);return x;};
  const xor=(a,b)=>Uint8Array.from(a,(v,i)=>v^b[i]);
  const timeout=(ms,label)=>new Promise((_,reject)=>setTimeout(()=>reject(new Error(label+' ('+(ms/1000)+' s)')),ms));
  const pad16=b=>{const out=new Uint8Array(16);out.set(b.slice(0,16));return out;};
  const derive=async(a,b)=>{
    const material=new Uint8Array(32);material.set(pad16(a));material.set(pad16(b),16);
    return new Uint8Array(await crypto.subtle.digest('SHA-1',material)).slice(0,16);
  };
  const aes=async(key,block)=>{
    const k=await crypto.subtle.importKey('raw',key,{name:'AES-CBC'},false,['encrypt']);
    const result=await crypto.subtle.encrypt({name:'AES-CBC',iv:new Uint8Array(16)},k,block);
    return new Uint8Array(result).slice(0,16);
  };
  const checksum=bytes=>(~bytes.reduce((sum,v)=>(sum+v)&0xFFFF,0))&0xFFFF;
  const frame=(target,command,index,payload=new Uint8Array(0))=>{
    const out=new Uint8Array(7+payload.length);
    out.set([0x5A,0xA5,payload.length,0x3E,target,command,index]);
    out.set(payload,7);return out;
  };
  const nonce=(counter,auth)=>{
    const n=new Uint8Array(13);
    n[0]=(counter>>>24)&255;n[1]=(counter>>>16)&255;n[2]=(counter>>>8)&255;n[3]=counter&255;
    n.set(auth.slice(0,8),4);n[12]=0;return n;
  };
  const cbcMac=async(key,plain,n)=>{
    const payload=plain.slice(3),b0=new Uint8Array(16);
    b0[0]=0x59;b0.set(n,1);b0[14]=0;b0[15]=payload.length&255;
    let chain=await aes(key,b0);
    const head=new Uint8Array(16);head.set(plain.slice(0,3));
    chain=await aes(key,xor(chain,head));
    for(let offset=0;offset<payload.length;offset+=16){
      const block=new Uint8Array(16);block.set(payload.slice(offset,offset+16));
      chain=await aes(key,xor(chain,block));
    }
    return chain.slice(0,4);
  };
  const makeCrypto=(key,auth)=>{
    let counter=1,lastRx=-1;
    const encrypt=async(plain)=>{
      counter++;
      const n=nonce(counter,auth),payload=plain.slice(3),cipher=new Uint8Array(payload.length);
      for(let offset=0,i=1;offset<payload.length;offset+=16,i++){
        const ctr=new Uint8Array(16);ctr[0]=1;ctr.set(n,1);ctr[14]=0;ctr[15]=i&255;
        const stream=await aes(key,ctr),part=payload.slice(offset,offset+16);cipher.set(xor(part,stream.slice(0,part.length)),offset);
      }
      const tag=await cbcMac(key,plain,n),a0=new Uint8Array(16);a0[0]=1;a0.set(n,1);
      const mask=await aes(key,a0),out=new Uint8Array(plain.length+6);
      out.set(plain.slice(0,3));out.set(cipher,3);
      for(let i=0;i<4;i++)out[plain.length+i]=tag[i]^mask[i];
      out[plain.length+4]=(counter>>>8)&255;out[plain.length+5]=counter&255;
      return out;
    };
    const decrypt=async(raw)=>{
      if(raw.length<13||raw[0]!==0x5A||raw[1]!==0xA5)throw new Error('Ungültiger Encryption2-Frame.');
      const rxCounter=(raw[raw.length-2]<<8)|raw[raw.length-1];
      if(rxCounter<=lastRx)throw new Error('Wiederholter oder veralteter RX-Counter.');
      const n=nonce(rxCounter,auth),payload=raw.slice(3,-6),clear=new Uint8Array(payload.length);
      for(let offset=0,i=1;offset<payload.length;offset+=16,i++){
        const ctr=new Uint8Array(16);ctr[0]=1;ctr.set(n,1);ctr[14]=0;ctr[15]=i&255;
        const stream=await aes(key,ctr),part=payload.slice(offset,offset+16);clear.set(xor(part,stream.slice(0,part.length)),offset);
      }
      const plain=new Uint8Array(raw.length-6);plain.set(raw.slice(0,3));plain.set(clear,3);
      const a0=new Uint8Array(16);a0[0]=1;a0.set(n,1);
      const mask=await aes(key,a0),expected=await cbcMac(key,plain,n);
      for(let i=0;i<4;i++)if((raw[raw.length-6+i]^mask[i])!==expected[i])throw new Error('Encryption2-CBC-MAC stimmt nicht überein.');
      lastRx=rxCounter;return plain;
    };
    return {encrypt,decrypt};
  };
  function mount({device,server,doc}){
    if(!doc||!server)return;
    const root=doc.getElementById('vwConnectDeviceInfo');
    if(!root||doc.getElementById('vwG3ReadOnlyPanel'))return;
    const name=String(device?.name||'');
    const isG3=/^1C/i.test(name)||/G3/i.test(name);
    if(!isG3)return;
    const old=doc.getElementById('vwXiaoDashCaptureInfo');if(old)old.hidden=true;
    const panel=doc.createElement('section');panel.id='vwG3ReadOnlyPanel';
    panel.style.cssText='margin-top:12px;padding:12px;border:1px solid #39dce5;border-radius:12px;background:#102027;color:#d9eef0';
    const title=doc.createElement('b');title.textContent='Ninebot G3 · Firmware-Info (nur lesend)';panel.appendChild(title);
    const hint=doc.createElement('p');hint.style.cssText='font-size:11px;line-height:1.5;color:#a9bdc4;margin:6px 0 10px';
    hint.textContent='Nutzt den bestätigten PRE_COMM-Kanal B5A3. Für bereits mit der Segway-App gekoppelte Roller wird der vorhandene 16-Byte-App-Pairing-Schlüssel benötigt. VOLT WORX sendet ausschließlich PRE_COMM, AUTH mit vorhandenem Schlüssel und danach genau einen dokumentierten READ auf BLE-Board 0x04 / Register 0x01. Kein SET_PWD, kein PAIR, keine Schreib- oder Fahrbefehle. Der Schlüssel bleibt nur im Arbeitsspeicher und wird nach dem Test gelöscht.';
    panel.appendChild(hint);
    const label=doc.createElement('label');label.textContent='Vorhandener Segway-App-Pairing-Schlüssel (32 Hex-Zeichen)';label.style.cssText='display:block;font-size:11px;margin:6px 0';
    const input=doc.createElement('input');input.type='password';input.autocomplete='off';input.spellcheck=false;input.placeholder='32 Hex-Zeichen · wird nicht gespeichert';
    input.style.cssText='box-sizing:border-box;width:100%;padding:10px;border:1px solid #42616a;border-radius:8px;background:#0b171d;color:#e8ffff;font:12px monospace';
    input.setAttribute('aria-label','Vorhandener 16-Byte Segway-App-Pairing-Schlüssel');
    const button=doc.createElement('button');button.type='button';button.textContent='G3-Firmwareversion lesend abrufen';
    button.style.cssText='margin-top:9px;padding:10px 12px;border:1px solid #39dce5;border-radius:8px;background:#0b343a;color:#dffeff;font-weight:700;font-size:12px;width:100%';
    const out=doc.createElement('div');out.style.cssText='font:11px monospace;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5;color:#9ce7c0;margin-top:9px';out.textContent='Bereit. Noch keine zusätzliche Anfrage gesendet.';
    panel.append(label,input,button,out);root.appendChild(panel);
    button.addEventListener('click',async()=>{
      if(button.disabled)return;
      let secret=input.value.trim().replace(/\s+/g,'');
      if(!/^[0-9a-fA-F]{32}$/.test(secret)){out.textContent='Eingabe ungültig. Erwartet werden genau 32 Hex-Zeichen (16 Byte).';return;}
      button.disabled=true;button.textContent='G3-Lesezugriff läuft …';
      let rxBuffer=new Uint8Array(0),queue=[],waiters=[],activeCrypto=null,phase='PRE_COMM';
      const push=raw=>{const waiter=waiters.shift();if(waiter)waiter(raw);else queue.push(raw);};
      const nextRaw=async(ms,stage)=>{
        if(queue.length)return queue.shift();
        return Promise.race([new Promise(resolve=>waiters.push(resolve)),timeout(ms,stage)]);
      };
      const onNotify=event=>{
        const dv=event.target.value,incoming=new Uint8Array(dv.buffer,dv.byteOffset,dv.byteLength);
        rxBuffer=concat(rxBuffer,incoming);
        while(rxBuffer.length>=3){
          let start=-1;for(let i=0;i<rxBuffer.length-1;i++)if(rxBuffer[i]===0x5A&&rxBuffer[i+1]===0xA5){start=i;break;}
          if(start<0){rxBuffer=rxBuffer.slice(-1);return;}
          if(start)rxBuffer=rxBuffer.slice(start);
          const total=13+rxBuffer[2];if(rxBuffer.length<total)return;
          const raw=rxBuffer.slice(0,total);rxBuffer=rxBuffer.slice(total);push(raw);
        }
      };
      const tx=async(bytes)=>{
        if(!device?.gatt?.connected)throw new Error('GATT-Verbindung ist nicht mehr aktiv.');
        if(bytes.length>20) {
          const mtu=device.gatt?.mtu;
          if(Number.isFinite(mtu)&&mtu<bytes.length+3)throw new Error('Die ausgehandelte MTU ist zu klein für einen ungeteilten Encryption2-Frame. Es wird nicht fragmentiert.');
        }
        const method=write.properties?.writeWithoutResponse&&typeof write.writeValueWithoutResponse==='function'?'writeValueWithoutResponse':'writeValue';
        // Encryption2 authentication frames must be delivered as one ATT write.
        await write[method](bytes);
      };
      const receive=async(expectedCommand,expectedIndex,stage,decoder)=>{
        const deadline=Date.now()+6500;
        while(Date.now()<deadline){
          const raw=await nextRaw(Math.max(100,deadline-Date.now()),stage);
          let plain;
          try{plain=await decoder(raw);}catch(e){continue;}
          if(plain[5]===expectedCommand&&plain[6]===expectedIndex)return plain;
        }
        throw new Error(stage+': keine passende Antwort empfangen.');
      };
      let write=null,notify=null;
      try{
        if(!device?.gatt?.connected)throw new Error('GATT ist nicht verbunden. Bitte zuerst den G3 verbinden.');
        const svc=await server.getPrimaryService(SERVICE);
        write=await svc.getCharacteristic(TX);notify=await svc.getCharacteristic(RX);
        if(!write.properties?.write&&!write.properties?.writeWithoutResponse)throw new Error('Legacy UART TX 0002 ist nicht beschreibbar.');
        if(!notify.properties?.notify)throw new Error('Legacy UART RX 0003 unterstützt kein Notify.');
        notify.addEventListener('characteristicvaluechanged',onNotify);
        // Phase 1: PRE_COMM, non-SN mode. No credential or pairing mutation.
        const nameBytes=enc.encode(name).slice(0,16),initialKey=await derive(nameBytes,FW);
        const initialStream=await aes(initialKey,FW);
        const prePlain=frame(0x04,0x5B,0);
        const prePayload=prePlain.slice(3),preCipher=xor(prePayload,initialStream.slice(0,prePayload.length));
        const pre=new Uint8Array(prePlain.length+6);pre.set(prePlain.slice(0,3));pre.set(preCipher,3);
        const sum=checksum(prePayload);pre[prePlain.length+2]=sum&255;pre[prePlain.length+3]=(sum>>>8)&255;
        await tx(pre);
        let rawPre=null,clear=null,preLen=0;
        const preDeadline=Date.now()+5000;
        while(Date.now()<preDeadline&&!clear){
          const candidate=await nextRaw(Math.max(100,preDeadline-Date.now()),'PRE_COMM');
          if(candidate[candidate.length-2]!==0||candidate[candidate.length-1]!==0)continue;
          const candidateLen=candidate[2],candidateClear=candidate.slice(3,3+4+candidateLen);
          for(let i=0;i<candidateClear.length;i++)candidateClear[i]^=initialStream[i%16];
          const expectedChecksum=checksum(candidateClear),actualChecksum=candidate[candidate.length-4]|(candidate[candidate.length-3]<<8);
          if(expectedChecksum===actualChecksum&&candidateClear[0]===0x04&&candidateClear[1]===0x3E&&candidateClear[2]===0x5B&&candidateClear[3]===0x01&&candidateLen>=30){
            rawPre=candidate;clear=candidateClear;preLen=candidateLen;
          }
        }
        if(!clear)throw new Error('PRE_COMM-Antwortstruktur/Prüfsumme nicht bestätigt (5 s).');
        const authParam=clear.slice(4,20),serialBytes=clear.slice(20,34);
        const serial=new TextDecoder('ascii').decode(serialBytes).replace(/\0/g,'').trim();
        if(!/^[A-Za-z0-9-]{8,20}$/.test(serial))throw new Error('Seriennummer aus PRE_COMM nicht plausibel.');
        // A stored password is required. Never attempt SET_PWD / PAIR as a fallback.
        const password=Uint8Array.from(secret.match(/../g),v=>parseInt(v,16));
        const sessionKey=await derive(password,authParam);
        activeCrypto=makeCrypto(sessionKey,authParam);
        // AUTH is one 27-byte frame, one ATT write, counter 2.
        const authPayload=enc.encode(serial).slice(0,14),authData=new Uint8Array(14);authData.set(authPayload);
        const authPlain=frame(0x04,0x5D,0,authData);
        const authFrame=await activeCrypto.encrypt(authPlain);
        await tx(authFrame);
        let authReply=null;const authDeadline=Date.now()+7000;
        while(Date.now()<authDeadline&&!authReply){
          const candidate=await nextRaw(Math.max(100,authDeadline-Date.now()),'AUTH');
          try{const plain=await activeCrypto.decrypt(candidate);if(plain[3]===0x04&&plain[4]===0x3E&&plain[5]===0x5D&&plain[6]===0x01)authReply=plain;}catch(_){}
        }
        if(!authReply)throw new Error('AUTH wurde nicht bestätigt. Schlüssel prüfen; kein Pairing wurde versucht.');
        // Exactly one documented read: BLE board 0x04, firmware register 0x01, 2 bytes.
        const readPlain=frame(0x04,0x01,0x01,Uint8Array.from([0x02]));
        await tx(await activeCrypto.encrypt(readPlain));
        let readReply=null;const readDeadline=Date.now()+5000;
        while(Date.now()<readDeadline&&!readReply){
          const candidate=await nextRaw(Math.max(100,readDeadline-Date.now()),'Firmware-READ');
          try{const plain=await activeCrypto.decrypt(candidate);if(plain[3]===0x04&&plain[4]===0x3E&&plain[5]===0x04&&plain[6]===0x01&&plain[2]===2)readReply=plain;}catch(_){}
        }
        if(!readReply)throw new Error('Firmware-READ-Antwort passt nicht zu Board 0x04 / Register 0x01.');
        const version=readReply.slice(7,9);
        out.textContent='G3-Firmware-Lesetest erfolgreich\nSeriennummer: '+serial+'\nAuthentifizierung: bestehender App-Schlüssel bestätigt\nRegister: BLE-Board 0x04 · 0x01 · 2 Byte\nRohwert: '+hex(version)+'\nDeutung: Rohwert gesichert; Versions-Nibble-Format wird separat gegen die konkrete G3-Firmware validiert.\nPrüfung: Encryption2-CBC-MAC bei AUTH und READ jeweils OK.\nSicherheit: Kein SET_PWD, kein PAIR, keine Schreib-/Fahrbefehle. Schlüssel nicht gespeichert oder protokolliert.';
        input.value='';
      }catch(error){
        out.textContent='G3-Lesetest abgebrochen: '+(error?.message||String(error))+'\nKein SET_PWD, kein PAIR und keine Register-Schreibbefehle wurden gesendet. Falls AUTH nicht bestätigt wurde, Schlüssel prüfen; nicht mit einem neuen Pairing fortfahren.';
        input.value='';
      }finally{
        try{if(notify)notify.removeEventListener('characteristicvaluechanged',onNotify);}catch(_){}
        activeCrypto=null;secret='';
        button.disabled=false;button.textContent='G3-Firmwareversion lesend abrufen';
      }
    });
  }
  window.VWG3Probe={mount};
  function bind(){
    const frame=document.getElementById('app');
    try{const doc=frame?.contentDocument;if(doc)mount({doc,device:null,server:null});}catch(_){}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind);else bind();
  const appFrame=document.getElementById('app');if(appFrame)appFrame.addEventListener('load',()=>setTimeout(bind,100));
})();