/* VOLT WORX · Ninebot Encryption2 crypto/session core
 * Read-only session support. No password enrollment, pairing, writes or drive commands.
 * Protocol basis: documented AES-128 CTR-like encryption + CBC-MAC (Encryption2).
 */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.VWG3Encryption2=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  // The hardware-tested Gen3 BLE path uses 5A B5 on the Ninebot Custom service;
  // the legacy Gen2 Nordic-UART path uses 5A A5. The same B5 marker also appears
  // in Wi-Fi-v2 documentation, so the GATT service/channel identifies transport.
  const SYNC1=0x5A,SYNC2_GEN2=0xA5,SYNC2_GEN3=0xB5,SYNC2_WIFI_V2=0xB5,BT_ID=0x3E,BOARD_BLE=0x04,BOARD_VCU=0x16,CMD_PRE_COMM=0x5B;
  const FW_DATA=Uint8Array.from([0x97,0xCF,0xB8,0x02,0x84,0x41,0x43,0xDE,0x56,0x00,0x2B,0x3B,0x34,0x78,0x0A,0x5D]);
  const CMD_READ=0x01,CMD_READ_ACK=0x04,CMD_AUTH=0x5D;
  // Read-only G3 VCU register allowlist, cross-checked against the hardware-tested HA integration.
  const READ_ONLY_REGISTERS=new Map([[0x55,2]]);
  const ZERO16=new Uint8Array(16);
  const bytes=v=>v instanceof Uint8Array?v:new Uint8Array(v);
  const concat=(...parts)=>{const n=parts.reduce((s,p)=>s+p.length,0),out=new Uint8Array(n);let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out;};
  const equal=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
  const hexToBytes=s=>{const x=String(s||'').replace(/\s+/g,'');if(!/^[0-9a-fA-F]{32}$/.test(x))throw new Error('Der Segway-Pairing-Code muss genau 32 Hex-Zeichen (16 Byte) enthalten.');return Uint8Array.from(x.match(/../g),v=>parseInt(v,16));};
  const u32be=n=>Uint8Array.of((n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255);
  const u16be=n=>Uint8Array.of((n>>>8)&255,n&255);
  const xor=(a,b)=>Uint8Array.from(a,(v,i)=>v^b[i]);
  const subtle=()=>{const c=globalThis.crypto||globalThis.msCrypto;if(!c?.subtle)throw new Error('WebCrypto (AES/SHA-1) ist in diesem Browser nicht verfügbar.');return c.subtle;};
  async function sha1(data){return new Uint8Array(await subtle().digest('SHA-1',bytes(data)));}
  async function deriveKey(key1,key2){
    const a=bytes(key1),b=key2?bytes(key2):ZERO16;
    const k1=new Uint8Array(16),k2=new Uint8Array(16);k1.set(a.slice(0,16));k2.set(b.slice(0,16));
    return (await sha1(concat(k1,k2))).slice(0,16);
  }
  async function aesBlock(key,block){
    if(bytes(key).length!==16||bytes(block).length!==16)throw new Error('AES-128 benötigt 16-Byte-Schlüssel und 16-Byte-Block.');
    // AES-CBC with a zero IV: the first output block is exactly AES-128(block).
    const k=await subtle().importKey('raw',bytes(key),{name:'AES-CBC'},false,['encrypt']);
    const out=new Uint8Array(await subtle().encrypt({name:'AES-CBC',iv:ZERO16},k,bytes(block)));
    return out.slice(0,16);
  }
  function nonce(counter,auth){const a=new Uint8Array(8);a.set(bytes(auth).slice(0,8));return concat(u32be(counter),a,Uint8Array.of(0));}
  class CryptoState{
    constructor({sync2=SYNC2_GEN2,gen2=true}={}){this.key=new Uint8Array(16);this.auth=ZERO16.slice();this.counter=0;this.snMode=false;this.lastRxCounter=-1;this.sync2=sync2;this.ecbInput=gen2?FW_DATA:ZERO16;}
    async setKey(k1,k2){this.key=await deriveKey(k1,k2||null);}
    setAuth(a){if(bytes(a).length!==16)throw new Error('PRE_COMM-Authparameter muss 16 Byte lang sein.');this.auth=bytes(a).slice();}
    resetPreComm(){this.counter=0;this.snMode=false;this.lastRxCounter=-1;}
    startSession(){this.counter=1;this.snMode=true;this.lastRxCounter=-1;}
    async encrypt(plainInput){
      const plain=bytes(plainInput);if(plain.length<7||plain[0]!==SYNC1||plain[1]!==this.sync2||plain[2]!==plain.length-7)throw new Error('Ungültiger G3-Klartextframe.');
      const payload=plain.slice(3);
      if(!this.snMode){
        const stream=await aesBlock(this.key,this.ecbInput),parts=[];
        for(let off=0;off<payload.length;off+=16)parts.push(xor(payload.slice(off,off+16),stream.slice(0,Math.min(16,payload.length-off))));
        const cipher=concat(...parts);
        let sum=0;for(const v of payload)sum=(sum+v)&0xFFFF;const check=(~sum)&0xFFFF;
        return concat(plain.slice(0,3),cipher,Uint8Array.of(0,0,check&255,check>>>8,0,0));
      }
      const count=++this.counter,n=nonce(count,this.auth),tag=await this.cbcMac(plain,n),cipher=new Uint8Array(payload.length);
      for(let off=0,idx=1;off<payload.length;off+=16,idx++){
        const stream=await aesBlock(this.key,concat(Uint8Array.of(1),n,Uint8Array.of(0,idx&255)));
        cipher.set(xor(payload.slice(off,off+16),stream.slice(0,Math.min(16,payload.length-off))),off);
      }
      const a0=await aesBlock(this.key,concat(Uint8Array.of(1),n,Uint8Array.of(0,0)));
      return concat(plain.slice(0,3),cipher,xor(tag.slice(0,4),a0.slice(0,4)),u16be(count&0xFFFF));
    }
    async decrypt(rawInput){
      const raw=bytes(rawInput);if(raw.length<13||raw[0]!==SYNC1||raw[1]!==this.sync2||raw.length!==13+raw[2])throw new Error('Ungültige Encryption2-Hülle oder Länge.');
      const count=(raw[raw.length-2]<<8)|raw[raw.length-1],cipher=raw.slice(3,-6);
      if(count===0){
        if(this.snMode)throw new Error('Unverschlüsselter PRE_COMM-Frame nach Sitzungsstart verworfen.');
        const stream=await aesBlock(this.key,this.ecbInput),parts=[];
        for(let off=0;off<cipher.length;off+=16)parts.push(xor(cipher.slice(off,off+16),stream.slice(0,Math.min(16,cipher.length-off))));
        const payload=concat(...parts);
        let sum=0;for(const v of payload)sum=(sum+v)&0xFFFF;const check=(~sum)&0xFFFF;
        if(raw[raw.length-4]!== (check&255)||raw[raw.length-3]!==((check>>>8)&255))throw new Error('PRE_COMM-Prüfsumme ungültig.');
        return concat(raw.slice(0,3),payload);
      }
      if(!this.snMode)throw new Error('Verschlüsselte Sitzung noch nicht initialisiert.');
      if(count<=this.lastRxCounter)throw new Error('Replay-/Zählerfehler: Antwortzähler nicht monoton.');
      const n=nonce(count,this.auth),payload=new Uint8Array(cipher.length);
      for(let off=0,idx=1;off<cipher.length;off+=16,idx++){
        const stream=await aesBlock(this.key,concat(Uint8Array.of(1),n,Uint8Array.of(0,idx&255)));
        payload.set(xor(cipher.slice(off,off+16),stream.slice(0,Math.min(16,cipher.length-off))),off);
      }
      const plain=concat(raw.slice(0,3),payload),a0=await aesBlock(this.key,concat(Uint8Array.of(1),n,Uint8Array.of(0,0)));
      const received=xor(raw.slice(-6,-2),a0.slice(0,4)),expected=(await this.cbcMac(plain,n)).slice(0,4);
      if(!equal(received,expected))throw new Error('Antwort-MAC ungültig · falscher Schlüssel oder beschädigter Frame.');
      this.lastRxCounter=count;return plain;
    }
    async cbcMac(plain,n){
      const payload=plain.slice(3),b0=concat(Uint8Array.of(0x59),n,Uint8Array.of(0,payload.length&255));
      let x=await aesBlock(this.key,b0);
      x=await aesBlock(this.key,xor(x,concat(plain.slice(0,3),new Uint8Array(13))));
      for(let off=0;off<payload.length;off+=16){const block=new Uint8Array(16);block.set(payload.slice(off,off+16));x=await aesBlock(this.key,xor(x,block));}
      return x.slice(0,4);
    }
  }
  function buildFrame(board,command,index,payload=new Uint8Array(0),sync2=SYNC2_GEN2){
    const p=bytes(payload);if(p.length>255)throw new Error('Payload zu lang.');
    return concat(Uint8Array.of(SYNC1,sync2,p.length,BT_ID,board,command,index),p);
  }
  function buildResponseFrame(board,command,index,payload=new Uint8Array(0),sync2=SYNC2_GEN2){
    const p=bytes(payload);if(p.length>255)throw new Error('Payload zu lang.');
    return concat(Uint8Array.of(SYNC1,sync2,p.length,board,BT_ID,command,index),p);
  }
  function parseFrame(input){
    const p=bytes(input);if(p.length<7||p[0]!==SYNC1||(p[1]!==SYNC2_GEN2&&p[1]!==SYNC2_GEN3)||p[2]!==p.length-7)throw new Error('Klartext-Antwortframe ungültig.');
    // Replies reverse the two address fields: source board is byte 3,
    // destination Bluetooth ID is byte 4. Requests use the opposite layout.
    return Object.freeze({board:p[3],destination:p[4],command:p[5],index:p[6],payload:p.slice(7)});
  }
  async function buildPreComm(serial,board=BOARD_BLE){
    const name=String(serial||'').trim();
    if(!name)throw new Error('GATT-Gerätename/Seriennummer fehlt.');
    if(board!==BOARD_BLE&&board!==0x21)throw new Error('Nicht freigegebenes PRE_COMM-Board.');
    const state=new CryptoState({sync2:SYNC2_GEN3,gen2:false});
    await state.setKey(new TextEncoder().encode(name),null);
    return state.encrypt(buildFrame(board,CMD_PRE_COMM,0,new Uint8Array(0),SYNC2_GEN3));
  }
  async function decodePreComm(raw,serial,expectedBoard=BOARD_BLE){
    const name=String(serial||'').trim();
    const state=new CryptoState({sync2:SYNC2_GEN3,gen2:false});
    await state.setKey(new TextEncoder().encode(name),null);
    const plain=await state.decrypt(raw),frame=parseFrame(plain);
    if(frame.board!==expectedBoard||frame.command!==CMD_PRE_COMM||frame.payload.length<30)throw new Error('Gen3-PRE_COMM-Antwort unvollständig oder falsches Board/Kommando.');
    const receivedSerial=new TextDecoder().decode(frame.payload.slice(16,30)).replace(/\0+$/g,'').trim();
    if(receivedSerial!==name)throw new Error('PRE_COMM-Seriennummer stimmt nicht mit GATT-Gerätenamen überein.');
    return Object.freeze({serial:receivedSerial,authParameter:frame.payload.slice(0,16),storedPassword:frame.index!==0,index:frame.index,replyLength:frame.payload.length});
  }
  function checkSingleWriteCapacity(characteristic,frame){
    const frameLength=bytes(frame).length;
    const max=Number(characteristic?.maxWriteValueLength);
    const hasMethod=!!(characteristic&&(
      (characteristic.properties?.writeWithoutResponse&&typeof characteristic.writeValueWithoutResponse==='function')||
      (characteristic.properties?.write&&typeof characteristic.writeValueWithResponse==='function')||
      typeof characteristic.writeValue==='function'
    ));
    if(!hasMethod)return Object.freeze({ok:false,frameLength,maxWriteValueLength:Number.isFinite(max)?max:null,reason:'Keine unterstützte GATT-Schreibmethode.'});
    if(!Number.isInteger(max)||max<=0)return Object.freeze({ok:false,frameLength,maxWriteValueLength:null,reason:'Maximale Einmal-Schreiblänge unbekannt; Übertragung bleibt gesperrt.'});
    if(frameLength>max)return Object.freeze({ok:false,frameLength,maxWriteValueLength:max,reason:'AUTH-Rahmen überschreitet die Einmal-Schreiblänge; keine Fragmentierung.'});
    return Object.freeze({ok:true,frameLength,maxWriteValueLength:max,reason:'Ein einzelner Schreibvorgang ist von der gemeldeten Schreiblänge abgedeckt.'});
  }
  class ReadOnlySession{
    constructor({sync2=SYNC2_GEN3,gen2=false,board=BOARD_BLE}={}){this.sync2=sync2;this.board=board;this.crypto=new CryptoState({sync2,gen2});this.serial='';this.authenticated=false;this.authParameter=null;}
    async prepare(serial,authParameter,passwordHex){
      if(!/^[A-Za-z0-9-]{8,20}$/.test(String(serial||'')))throw new Error('Keine bestätigte G3-Seriennummer vorhanden.');
      const auth=bytes(authParameter);if(auth.length!==16)throw new Error('PRE_COMM-Authparameter fehlen oder sind ungültig.');
      const password=hexToBytes(passwordHex);
      this.serial=serial;this.authParameter=auth.slice();this.crypto.setAuth(auth);this.crypto.startSession();
      await this.crypto.setKey(password,auth);
      const serialBytes=new TextEncoder().encode(serial);if(serialBytes.length>14)throw new Error('Seriennummer ist länger als das G3-Protokollfeld (14 Byte).');const payload=new Uint8Array(14);payload.set(serialBytes);return this.crypto.encrypt(buildFrame(this.board,CMD_AUTH,0,payload,this.sync2));
    }
    async prepareFromPreComm(preComm,passwordHex){
      if(!preComm||preComm.checksumOk!==true||preComm.responseHeaderOk!==true||preComm.trailerOk!==true)
        throw new Error('AUTH-Vorbereitung gesperrt: PRE_COMM-Antwort ist nicht vollständig strukturell bestätigt.');
      if(preComm.sourceBoard!==BOARD_BLE||preComm.target!==BT_ID||preComm.command!==CMD_PRE_COMM||preComm.index!==1)
        throw new Error('AUTH-Vorbereitung gesperrt: PRE_COMM-Board, Ziel, Kommando oder Index stimmt nicht.');
      if(preComm.authParameterLength!==16||bytes(preComm.authParameter).length!==16)
        throw new Error('AUTH-Vorbereitung gesperrt: 16 gültige Auth-Parameter fehlen.');
      if(preComm.hasStoredPasswordFlag!==true)
        throw new Error('AUTH-Vorbereitung gesperrt: Das Gerät meldet kein gespeichertes Pairing-Passwort.');
      if(!preComm.serial||!/^([A-Za-z0-9-]{8,20})$/.test(String(preComm.serial)))
        throw new Error('AUTH-Vorbereitung gesperrt: Seriennummer fehlt oder ist ungültig.');
      return this.prepare(preComm.serial,preComm.authParameter,passwordHex);
    }
    async verifyAuthResponse(raw){
      const plain=await this.crypto.decrypt(raw),frame=parseFrame(plain);
      if(frame.board!==this.board||frame.command!==CMD_AUTH||frame.index!==1)throw new Error('AUTH nicht bestätigt · Antwortkennung/Index weicht ab.');
      this.authenticated=true;return Object.freeze({authenticated:true,board:frame.board,command:frame.command,index:frame.index,replyLength:frame.payload.length});
    }
    async buildRead(board,index,length){
      if(!this.authenticated)throw new Error('READ gesperrt: AUTH wurde nicht kryptografisch bestätigt.');
      if(board!==BOARD_VCU)throw new Error('Nur das freigegebene G3-VCU-Board 0x16 ist lesbar.');
      const allowedLength=READ_ONLY_REGISTERS.get(index);
      if(!allowedLength||length!==allowedLength)throw new Error('READ gesperrt: Register 0x'+Number(index).toString(16).toUpperCase()+' ist nicht freigegeben oder hat eine falsche Länge.');
      return this.crypto.encrypt(buildFrame(board,CMD_READ,index,Uint8Array.of(length),this.sync2));
    }
    async verifyReadResponse(raw,board,index,length){
      if(!this.authenticated)throw new Error('Keine authentifizierte Sitzung.');
      if(board!==BOARD_VCU||READ_ONLY_REGISTERS.get(index)!==length)throw new Error('READ-Antwortprüfung für nicht freigegebenes Register verweigert.');
      const frame=parseFrame(await this.crypto.decrypt(raw));
      if(frame.board!==board||frame.command!==CMD_READ_ACK||frame.index!==index||frame.payload.length!==length)throw new Error('READ-Antwort passt nicht zur Anfrage oder hat falsche Länge.');
      return frame.payload;
    }
    close(){this.authenticated=false;this.authParameter=null;this.serial='';this.crypto.key.fill(0);this.crypto.auth.fill(0);this.crypto.counter=0;this.crypto.lastRxCounter=-1;this.crypto.snMode=false;}
  }
  async function selfTest(){
    const key=Uint8Array.from({length:16},(_,i)=>i),block=Uint8Array.from([0x00,0x11,0x22,0x33,0x44,0x55,0x66,0x77,0x88,0x99,0xaa,0xbb,0xcc,0xdd,0xee,0xff]);
    const encrypted=await aesBlock(key,block);
    const expected=Uint8Array.from([0x69,0xc4,0xe0,0xd8,0x6a,0x7b,0x04,0x30,0xd8,0xcd,0xb7,0x80,0x70,0xb4,0xc5,0x5a]);
    if(!equal(encrypted,expected))throw new Error('AES-128-Known-Answer-Test fehlgeschlagen.');
    const auth=Uint8Array.from({length:16},(_,i)=>0xA0+i),a=new CryptoState({sync2:SYNC2_GEN2,gen2:true}),b=new CryptoState({sync2:SYNC2_GEN2,gen2:true});
    a.setAuth(auth);b.setAuth(auth);a.startSession();b.startSession();await a.setKey(key,auth);await b.setKey(key,auth);
    const plain=buildFrame(BOARD_VCU,CMD_READ,0x55,Uint8Array.of(2)),wire=await a.encrypt(plain),back=await b.decrypt(wire);
    if(!equal(plain,back))throw new Error('Encryption2-Roundtrip/MAC-Test fehlgeschlagen.');
    const damaged=wire.slice();damaged[damaged.length-3]^=1;const c=new CryptoState();c.setAuth(auth);c.startSession();await c.setKey(key,auth);
    let rejected=false;try{await c.decrypt(damaged);}catch(_){rejected=true;}if(!rejected)throw new Error('Negativtest: falscher MAC wurde nicht abgewiesen.');
    const serial='1CGBF2524C1093',serialBytes=new TextEncoder().encode(serial),authParam=Uint8Array.from({length:16},(_,i)=>0x30+i),replyPayload=concat(authParam,serialBytes,new Uint8Array(14-serialBytes.length));
    const preTxState=new CryptoState({sync2:SYNC2_GEN3,gen2:false}),preRxState=new CryptoState({sync2:SYNC2_GEN3,gen2:false});
    await preTxState.setKey(serialBytes,null);await preRxState.setKey(serialBytes,null);
    const preWire=await preTxState.encrypt(buildResponseFrame(BOARD_BLE,CMD_PRE_COMM,1,replyPayload,SYNC2_GEN3));
    const preDecoded=await decodePreComm(preWire,serial);
    if(preDecoded.serial!==serial||!equal(preDecoded.authParameter,authParam)||!preDecoded.storedPassword)throw new Error('Gen3-PRE_COMM / Multi-Block-Decode-Test fehlgeschlagen.');
    const preRequest=await buildPreComm(serial);if(preRequest.length!==13||preRequest[1]!==SYNC2_GEN3)throw new Error('Gen3-PRE_COMM-Aufbau-Test fehlgeschlagen.');
    const altPreRequest=await buildPreComm(serial,0x21),altState=new CryptoState({sync2:SYNC2_GEN3,gen2:false});await altState.setKey(serialBytes,null);const altPlain=await altState.decrypt(altPreRequest);if(altPlain[3]!==BT_ID||altPlain[4]!==0x21)throw new Error('Gen3-PRE_COMM-Board-0x21-Test fehlgeschlagen.');
    const responseShape=parseFrame(buildResponseFrame(BOARD_BLE,CMD_PRE_COMM,1,replyPayload,SYNC2_GEN3));if(responseShape.board!==BOARD_BLE||responseShape.destination!==BT_ID)throw new Error('Gen3-Antwortadressierungstest fehlgeschlagen.');
    const guard=new ReadOnlySession({sync2:SYNC2_GEN3,gen2:false});guard.authenticated=true;
    let blocked=false;try{await guard.buildRead(BOARD_VCU,0x70,2);}catch(_){blocked=true;}
    let voltageBlocked=false;try{await guard.buildRead(BOARD_VCU,0x45,2);}catch(_){voltageBlocked=true;}
    if(!blocked||!voltageBlocked)throw new Error('Read-only-Register-Allowlist hat ein nicht bestätigtes Register nicht gesperrt.');
    return Object.freeze({aesKnownAnswer:'OK',encryption2Roundtrip:'OK',macRejection:'OK',gen3PreCommBuild:'OK',gen3PreCommMultiBlockDecode:'OK',readOnlyRegisterGuard:'OK',gen3PreCommAlternateBoard:'OK',gen3ResponseAddressing:'OK',scope:'Lokale Kryptografie- und PRE_COMM-Simulationstests; kein BLE-Zugriff und keine Roller-Authentifizierung.'});
  }
  return Object.freeze({CryptoState,ReadOnlySession,buildFrame,parseFrame,buildPreComm,decodePreComm,hexToBytes,checkSingleWriteCapacity,selfTest,constants:Object.freeze({BOARD_BLE,BOARD_VCU,CMD_READ,CMD_READ_ACK,CMD_AUTH,SYNC2_GEN2,SYNC2_GEN3,SYNC2_WIFI_V2,READ_ONLY_REGISTERS})});
});
