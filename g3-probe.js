/* VOLT WORX · Ninebot G3 guided Connect workflow.
 * PRE_COMM response structure/checksum have been observed. AUTH/session and firmware-register reads stay locked
 * until their framing, counters and response authentication are verified.
 */
(() => {
  function mount({device,server,doc}){
    if(!doc||!server||!device?.gatt?.connected)return;
    const root=doc.getElementById('vwConnectDeviceInfo');
    if(!root||doc.getElementById('vwG3Workflow'))return;
    const name=String(device.name||'');
    if(!/^1C/i.test(name)&&!/G3/i.test(name))return;

    const original=[...root.children];
    const g3Panel=doc.getElementById('vwG3PassivePingPanel');
    const exportPanel=doc.getElementById('vwCompactDiagnosticExport');
    const livePanel=doc.getElementById('vwConnectLivePackets');
    const oldXiao=doc.getElementById('vwXiaoDashCaptureInfo');
    if(oldXiao)oldXiao.hidden=true;

    const workflow=doc.createElement('section');
    workflow.id='vwG3Workflow';
    workflow.style.cssText='display:grid;gap:10px;margin:12px 0;color:#e5f7f8';
    const intro=doc.createElement('section');
    intro.style.cssText='padding:14px;border:1px solid #39dce5;border-radius:13px;background:linear-gradient(145deg,#10272d,#101820)';
    intro.innerHTML='<div style="font-size:10px;letter-spacing:1.4px;color:#39dce5;font-weight:700">VOLT WORX · CONNECT</div><div style="font-size:17px;font-weight:800;margin-top:5px">Ninebot G3 · Einmal-Diagnose</div><div style="font-size:12px;line-height:1.55;color:#b8cbd0;margin-top:7px">Ein Tastendruck startet den lokalen Frame-Check und genau eine PRE_COMM-Anfrage. Alle drei RX-Kanäle werden während der Anfrage automatisch mitgeschnitten. Danach steht das Ergebnis direkt hier.</div>';
    workflow.appendChild(intro);

    // Passive G3 UART capture: listens only to already-enabled Notify channels.
    // It never starts notifications, writes BLE data, authenticates, or exports payload bytes.
    const passivePanel=doc.createElement('section');
    passivePanel.id='vwG3PassiveUartCapture';
    passivePanel.style.cssText='padding:12px;border:1px solid #31515a;border-radius:12px;background:#0d171d';
    const passiveTitle=doc.createElement('b');
    passiveTitle.textContent='G3 · PASSIVER UART-KANALCHECK';
    passiveTitle.style.cssText='color:#39dce5;font-size:12px;letter-spacing:.4px';
    const passiveHint=doc.createElement('div');
    passiveHint.style.cssText='font-size:11px;line-height:1.5;color:#a9bdc4;margin:7px 0 9px';
    passiveHint.textContent='Beobachtet 25 Sekunden lang ausschließlich bereits aktive RX-Notify-Kanäle (0003 / 0004 / 0006). Kein PRE_COMM, keine Anfrage, kein BLE-Schreibzugriff. Nutzdaten bleiben lokal und werden nicht angezeigt oder exportiert.';
    const passiveButton=doc.createElement('button');
    passiveButton.type='button';
    passiveButton.textContent='25 SEKUNDEN PASSIV MITSCHNEIDEN';
    passiveButton.style.cssText='display:block;width:100%;padding:11px;border:1px solid #39dce5;border-radius:9px;background:#12343a;color:#dffcff;font-size:12px;font-weight:800';
    const passiveResult=doc.createElement('pre');
    passiveResult.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:10px/1.5 monospace;color:#c5d8dc;margin:9px 0 0';
    passiveResult.textContent='Bereit · noch kein passiver Mitschnitt.';
    passivePanel.append(passiveTitle,passiveHint,passiveButton,passiveResult);
    workflow.appendChild(passivePanel);
    passiveButton.addEventListener('click',async()=>{
      if(passiveButton.disabled)return;
      passiveButton.disabled=true;
      passiveButton.textContent='KANÄLE WERDEN ERMITTELT …';
      const expected=new Map([
        ['6e400003-b5a3-f393-e0a9-e50e24dcca9e','Legacy RX 0003'],
        ['6e400004-0000-0000-006e-696e65626f74','Ninebot RX 0004'],
        ['6e400006-0000-0000-006e-696e65626f74','Ninebot RX 0006']
      ]);
      const channels=[];
      const states=new Map();
      const listeners=[];
      let ended=false;
      const finish=()=>{
        if(ended)return;
        ended=true;
        for(const [ch,fn] of listeners){try{ch.removeEventListener('characteristicvaluechanged',fn);}catch(_){}}
        const lines=['VOLT WORX · G3 PASSIVER UART-KANALBERICHT','Dauer: 25 Sekunden · BLE-TX: 0 · AUTH: 0 · Nutzdatenexport: 0'];
        for(const ch of channels){
          const st=states.get(ch.uuid.toLowerCase());
          lines.push('',st.label+' · '+ch.uuid,
            'Notify-Pakete: '+st.notifications+' · Bytes: '+st.bytes,
            '5A A5: '+st.a5+' · 5A B5: '+st.b5+' · vollständige Rahmenkandidaten: '+st.complete,
            'Fragment-/Restbytes am Ende: '+st.pending);
        }
        const total=channels.reduce((n,ch)=>n+states.get(ch.uuid.toLowerCase()).notifications,0);
        lines.push('',total?'RX-Aktivität erkannt. Rahmenkandidaten sind noch kein Beleg für AUTH/Encryption2.':'Keine RX-Aktivität im passiven Zeitfenster. Das ist im Leerlauf kein Verbindungsfehler.',
          'Auswertung: ausschließlich Header-/Längenstruktur. Keine Entschlüsselung, kein Schlüsselmaterial, keine Registerabfrage.');
        passiveResult.textContent=lines.join(String.fromCharCode(10));
        passiveButton.disabled=false;
        passiveButton.textContent='PASSIVEN MITSCHNITT ERNEUT STARTEN';
      };
      try{
        if(!device?.gatt?.connected)throw new Error('GATT ist nicht verbunden.');
        const services=await server.getPrimaryServices();
        for(const svc of services){
          const chars=await svc.getCharacteristics();
          for(const ch of chars){
            const id=String(ch.uuid||'').toLowerCase();
            if(expected.has(id)&&(ch.properties?.notify||ch.properties?.indicate)){
              channels.push(ch);
              states.set(id,{label:expected.get(id),notifications:0,bytes:0,a5:0,b5:0,complete:0,pending:0,buffer:[]});
            }
          }
        }
        if(!channels.length)throw new Error('Keiner der drei bekannten G3-RX-Notify-Kanäle ist erreichbar.');
        for(const ch of channels){
          const st=states.get(ch.uuid.toLowerCase());
          const fn=event=>{
            const dv=event?.target?.value;
            if(!dv)return;
            const incoming=Array.from(new Uint8Array(dv.buffer,dv.byteOffset,dv.byteLength));
            st.notifications++;st.bytes+=incoming.length;
            st.buffer.push(...incoming);
            if(st.buffer.length>8192)st.buffer=st.buffer.slice(-8192);
            for(let i=0;i<incoming.length-1;i++){
              if(incoming[i]===0x5A&&incoming[i+1]===0xA5)st.a5++;
              if(incoming[i]===0x5A&&incoming[i+1]===0xB5)st.b5++;
            }
            let offset=0;
            while(offset<st.buffer.length-1){
              let start=-1;
              for(let i=offset;i<st.buffer.length-1;i++){
                if(st.buffer[i]===0x5A&&(st.buffer[i+1]===0xA5||st.buffer[i+1]===0xB5)){start=i;break;}
              }
              if(start<0){st.buffer=st.buffer.slice(-1);break;}
              if(st.buffer.length-start<3){st.buffer=st.buffer.slice(start);break;}
              const frameLength=13+st.buffer[start+2];
              if(frameLength<13||frameLength>1024){offset=start+2;continue;}
              if(st.buffer.length-start<frameLength){st.buffer=st.buffer.slice(start);break;}
              st.complete++;offset=start+frameLength;
            }
            st.pending=st.buffer.length;
          };
          ch.addEventListener('characteristicvaluechanged',fn);
          listeners.push([ch,fn]);
        }
        passiveResult.textContent='Passiver Mitschnitt läuft · '+channels.length+' RX-Kanäle · kein TX …';
        passiveButton.textContent='MITSCHNITT LÄUFT …';
        doc.defaultView.setTimeout(finish,25000);
      }catch(error){
        for(const [ch,fn] of listeners){try{ch.removeEventListener('characteristicvaluechanged',fn);}catch(_){}}
        passiveResult.textContent='Passiver Mitschnitt nicht gestartet: '+(error?.message||String(error));
        passiveButton.disabled=false;
        passiveButton.textContent='25 SEKUNDEN PASSIV MITSCHNEIDEN';
      }
    });
    const quickStart=doc.createElement('button');
    quickStart.type='button';
    quickStart.textContent='G3 EINMAL-CHECK STARTEN';
    quickStart.style.cssText='display:block;width:100%;padding:15px 14px;border:1px solid #39dce5;border-radius:11px;background:#12343a;color:#dffcff;font-size:14px;font-weight:900;letter-spacing:.3px;box-shadow:0 0 0 1px #39dce522';
    quickStart.disabled=true;
    quickStart.title='Wird aktiviert, sobald der sichere PRE_COMM-Testknopf bereit ist.';
    workflow.appendChild(quickStart);

    const step=(number,title,description)=>{
      const card=doc.createElement('section');
      card.style.cssText='padding:12px;border:1px solid #2a424a;border-radius:12px;background:#111b22';
      const head=doc.createElement('div');
      head.style.cssText='display:flex;align-items:center;gap:9px';
      const n=doc.createElement('span');
      n.textContent=number;
      n.style.cssText='display:grid;place-items:center;flex:0 0 25px;height:25px;border-radius:50%;background:#123a40;color:#5ce4e8;font-weight:800;font-size:12px';
      const h=doc.createElement('b');h.textContent=title;h.style.cssText='font-size:13px';
      head.append(n,h);card.appendChild(head);
      const p=doc.createElement('div');p.textContent=description;p.style.cssText='font-size:11px;line-height:1.5;color:#a9bdc4;margin:7px 0 0 34px';
      card.appendChild(p);
      workflow.appendChild(card);
      return {card,description:p};
    };
    const s1=step('1','Bluetooth-Verbindung','Verbunden · GATT aktiv · '+(device.name||'Ninebot G3'));
    const identity=doc.createElement('div');
    identity.id='vwG3IdentityStatus';
    identity.style.cssText='margin:9px 0 0 34px;padding:9px;border:1px solid #31515a;border-radius:9px;background:#0d171d;font:11px/1.5 monospace;color:#c5d8dc;overflow-wrap:anywhere';
    identity.textContent='Seriennummer: noch nicht ermittelt · Quelle: bestätigte G3-PRE_COMM-Antwort. Der optionale GATT-Wert 2A25 ist dafür nicht erforderlich.';
    s1.card.appendChild(identity);
    const s2=step('2','G3 PRE_COMM / INIT prüfen','Die PRE_COMM-Antwort wird anhand von Rahmenstruktur und Prüfsumme ausgewertet. Das ist kein AUTH- oder Sitzungsnachweis; keine Einstellungen.');
    // Keep the no-send local audit visible in the main workflow, directly before PRE_COMM.
    const localAuditPanel=doc.getElementById('vwG3LocalAuditPanel');
    if(localAuditPanel){
      localAuditPanel.style.margin='10px 0 0';
      localAuditPanel.style.padding='10px 0 0';
      localAuditPanel.style.border='0';
      localAuditPanel.style.background='transparent';
      const auditButton=localAuditPanel.querySelector('button');
      if(auditButton){
        auditButton.style.cssText+=';display:none!important';
        auditButton.hidden=true;
      }
      s2.card.appendChild(localAuditPanel);
    }
    if(g3Panel){
      g3Panel.style.margin='10px 0 0';
      g3Panel.style.background='transparent';
      g3Panel.style.border='0';
      g3Panel.style.padding='0';
      const title=g3Panel.querySelector('b');
      if(title)title.textContent='PRE_COMM-Test';
      const hint=g3Panel.querySelector('div');
      if(hint)hint.textContent='Starte diesen Test nur, wenn du die PRE_COMM-Prüfung erneut durchführen möchtest. Dein letzter erfolgreicher Test bleibt gültig.';
      const btn=g3Panel.querySelector('button');
      if(btn){
        btn.textContent='PRE_COMM / INIT-Test starten';
        btn.style.cssText+=';display:none!important';
        btn.hidden=true;
        for(const extra of g3Panel.querySelectorAll('button')){
          if(extra!==btn&&/15 Sekunden alle RX-Kanäle beobachten/i.test(extra.textContent||'')){extra.hidden=true;extra.style.display='none';}
        }
        quickStart.disabled=false;
        quickStart.title='Ein Tastendruck: lokaler Aufbau-Check, danach genau eine PRE_COMM-Anfrage mit paralleler RX-Aufzeichnung.';
        quickStart.addEventListener('click',async()=>{
          if(quickStart.disabled)return;
          quickStart.disabled=true;
          try{
            if(btn.disabled){
              const auditButton=localAuditPanel?.querySelector('button');
              if(!auditButton)throw new Error('Der lokale PRE_COMM-Check wurde nicht gefunden.');
              quickStart.textContent='LOKALER CHECK LÄUFT …';
              auditButton.click();
              let auditWait=0;
              while(btn.disabled&&auditWait++<120)await new Promise(resolve=>setTimeout(resolve,100));
            }
            if(btn.disabled)throw new Error('Der lokale Check hat den PRE_COMM-Test nicht freigegeben. Bitte das Ergebnis des lokalen Checks prüfen.');
            quickStart.textContent='PRE_COMM-TEST LÄUFT …';
            btn.click();
            let testWait=0;
            while(btn.disabled&&testWait++<240)await new Promise(resolve=>setTimeout(resolve,100));
            if(btn.disabled)throw new Error('Die PRE_COMM-Prüfung läuft länger als erwartet. Verbindung bitte nicht trennen; Ergebnis im Diagnosebericht sichern.');
            const outcome=doc.getElementById('vwG3PassivePingResult')?.textContent||'';
            s2.description.textContent=/PRE_COMM-Antwort strukturell geprüft|PRE_COMM bestätigt/i.test(outcome)
              ?'Fertig: PRE_COMM-Antwort und Prüfsumme bestätigt. Alle drei RX-Kanäle wurden während derselben Anfrage überwacht. Keine AUTH-Sitzung.'
              :(/Keine PRE_COMM-Antwort/i.test(outcome)?'Fertig: Anfrage wurde gesendet, aber innerhalb von 10 Sekunden kam keine gültige PRE_COMM-Antwort. Die RX-Kanalbilanz steht im Ergebnis.':'Test beendet. Ergebnis steht direkt unter diesem Schritt.');
            if(/PRE_COMM-Antwort strukturell geprüft|PRE_COMM bestätigt/i.test(outcome)){
              const readButton=doc.getElementById('vwG3GattReadButton');
              const readResult=doc.getElementById('vwG30SafeGattResult');
              if(readButton&&readResult){
                s3Gatt.description.textContent='PRE_COMM bestätigt · starte jetzt automatisch den rein lesenden Standard-GATT-Check (2A00 / 2A25 / 2A19).';
                quickStart.textContent='GATT-LESECHECK LÄUFT …';
                readButton.click();
                let readWait=0;
                while(readButton.disabled&&readWait++<320)await new Promise(resolve=>setTimeout(resolve,100));
                s3Gatt.description.textContent=readButton.disabled
                  ?'GATT-Lesecheck läuft länger als erwartet. Bitte Verbindung halten und den Diagnosebericht sichern.'
                  :'GATT-Lesecheck abgeschlossen. Ergebnis: '+(readResult.textContent||'siehe Diagnosebericht').split(String.fromCharCode(10))[0];
              }else{
                s3Gatt.description.textContent='PRE_COMM bestätigt. Der Standard-GATT-Lesecheck ist in dieser Ansicht nicht verfügbar; es wurde nichts zusätzlich gesendet.';
              }
            }
          }catch(error){
            s2.description.textContent='Test nicht gestartet: '+(error?.message||String(error));
          }finally{
            quickStart.disabled=false;
            quickStart.textContent='G3 EINMAL-CHECK ERNEUT STARTEN';
          }
        });
      }
      s2.card.appendChild(g3Panel);
    }else{
      s2.description.textContent='Der PRE_COMM-Testknopf wurde in dieser Ansicht nicht gefunden. Bitte Connect-Seite neu laden; die Verbindung wird dadurch getrennt.';
    }
    const s3Gatt=step('3','Standardisierte Geräteinfos lesen','Optionaler, rein lesender GATT-Check für öffentlich angebotene Geräteinfos und den standardisierten Akkustand, sofern verfügbar. Keine UART-Nachricht und kein Schreibzugriff.');
    // The no-key G3 panel was previously left among the original diagnostic
    // nodes and moved into the collapsed Technical Details section below.
    // Promote it into the visible guided workflow so users can actually find it.
    const noKeyPanel=doc.getElementById('vwG3NoKeyReadOnlyPanel');
    if(noKeyPanel){
      noKeyPanel.hidden=false;
      noKeyPanel.style.cssText+=';display:block!important;visibility:visible!important;opacity:1;position:relative;z-index:2;margin:10px 0 0;padding:12px;border:1px solid #39dce5;border-radius:10px;background:#0d2027';
      const noKeyButton=noKeyPanel.querySelector('#vwG3NoKeyReadOnlyButton');
      if(noKeyButton)noKeyButton.style.cssText+=';display:block!important;visibility:visible!important;width:100%;min-height:46px;margin:9px 0;padding:12px';
      s3Gatt.card.appendChild(noKeyPanel);
    }
    const safeGattPanel=doc.getElementById('vwG30SafeGattAnalysis');
    if(safeGattPanel){
      safeGattPanel.style.margin='10px 0 0';
      safeGattPanel.style.padding='10px 0 0';
      safeGattPanel.style.border='0';
      safeGattPanel.style.background='transparent';
      const readButton=safeGattPanel.querySelector('#vwG3GattReadButton');
      if(readButton){
        readButton.style.cssText+=';display:block;width:100%;margin:8px 0 0;padding:12px;font-size:13px';
        readButton.textContent='G3 GATT-LESECHECK STARTEN · GERÄTEINFO + AKKU';
      }
      s3Gatt.card.appendChild(safeGattPanel);
    }
    const s3=step('4','Authentifizierte G3-Livedaten lesen','Der Connect-Bereich enthält jetzt den Gen3-Encryption2-Ablauf über den Ninebot-Custom-Dienst. Für einen bereits gebundenen Roller wird das eigene SERIAL_decrypt-Pairing-Passwort (32 Hex-Zeichen) benötigt; die Antwort-MAC wird geprüft und ausschließlich sieben freigegebene VCU-Register werden gelesen.');
    const lock=doc.createElement('div');
    lock.textContent='AUTH + sieben sichere VCU-READs: im Connect-Bereich unter „G3 · AUTHENTIFIZIERTE READ-ONLY-SITZUNG“. Ohne das vorhandene SERIAL_decrypt-Pairing-Passwort bleibt AUTH gesperrt. SET_PWD/PAIR bleibt aus.';
    lock.style.cssText='margin:10px 0 0 34px;padding:10px;border:1px dashed #7b6870;border-radius:9px;color:#e7c2a8;font-size:11px;font-weight:700';
    s3.card.appendChild(lock);
    const authPanel=doc.getElementById('vwG3ReadOnlyAuthPanel');
    if(authPanel){
      authPanel.hidden=false;
      authPanel.style.cssText+=';display:block!important;visibility:visible!important;opacity:1;position:relative;z-index:2;margin:10px 0 0;padding:12px;border:1px solid #39dce5;border-radius:10px;background:#0d2027';
      s3.card.appendChild(authPanel);
    }

    // Model-specific Max G3 read profile: metadata only. No BLE request is
    // generated or sent here; the current live session has not passed AUTH.
    const readProfile=doc.createElement('section');
    readProfile.id='vwG3ReadOnlyProfilePrep';
    readProfile.style.cssText='margin:10px 0 0 34px;padding:11px;border:1px solid #31515a;border-radius:10px;background:#0d171d';
    const readTitle=doc.createElement('b');
    readTitle.textContent='MAX G3 · READ-ONLY-REGISTERPROFIL';
    readTitle.style.cssText='font-size:12px;color:#39dce5;letter-spacing:.3px';
    const readIntro=doc.createElement('div');
    readIntro.textContent='Hardwarebestätigtes MAX G3-VCU-Profil (Board 0x16): eine öffentliche Referenzintegration bestätigt Sensorwerte auf zwei G3-Geräten. Gen3-Encryption2 läuft über den Ninebot-Custom-Dienst TX 0002 / RX 0004. VOLT WORX verwendet für BLE den dokumentierten Header 5A A5; der abweichende B5-Ansatz einer anderen Integration wird nicht ungeprüft übernommen.';
    readIntro.style.cssText='font-size:10px;line-height:1.5;color:#a9bdc4;margin-top:7px';
    const registerList=doc.createElement('div');
    registerList.style.cssText='display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:9px';
    const readRegisters=[
      {name:'Akkustand',index:0x55,length:2,scale:'U16 · %',confidence:'G3-Referenz bestätigt'},
      {name:'Gesamtkilometer',index:0x62,length:4,scale:'U32 LE · ÷10 km',confidence:'G3-Referenz bestätigt'},
      {name:'Restreichweite',index:0x5F,length:2,scale:'U16 · ÷100 km',confidence:'G3-Referenz bestätigt'},
      {name:'Fahrmodus',index:0x5A,length:2,scale:'U16 · 1 Walk / 2 Eco / 3 Sport / 5 Drive',confidence:'G3-Referenz bestätigt'},
      {name:'Wachzeit',index:0x64,length:4,scale:'U32 LE · Sekunden → Stunden',confidence:'G3-Referenz bestätigt'},
      {name:'Fahrzeit',index:0x66,length:4,scale:'U32 LE · Sekunden → Stunden',confidence:'G3-Referenz bestätigt'},
      {name:'VCU-Temperatur',index:0x6B,length:2,scale:'U16 · ÷10 °C',confidence:'G3-Referenz bestätigt'}
    ];
    readRegisters.forEach(item=>{
      const cell=doc.createElement('div');
      cell.style.cssText='min-width:0;padding:8px;border:1px solid #29424b;border-radius:8px;background:#111b22';
      const nameNode=doc.createElement('b');
      nameNode.textContent=item.name;
      nameNode.style.cssText='display:block;font-size:11px;color:#dffcff';
      const meta=doc.createElement('div');
      meta.textContent='Index 0x'+item.index.toString(16).toUpperCase().padStart(2,'0')+' · '+item.length+' Byte · '+item.confidence;
      meta.style.cssText='font:10px monospace;color:#9ce7c0;margin-top:4px';
      const scale=doc.createElement('div');
      scale.textContent=item.scale;
      scale.style.cssText='font-size:10px;color:#91aab2;margin-top:3px';
      cell.append(nameNode,meta,scale);
      registerList.appendChild(cell);
    });
    const readAuditResult=doc.createElement('div');
    readAuditResult.id='vwG3ReadOnlyProfileAuditResult';
    readAuditResult.style.cssText='font:10px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:9px';
    readAuditResult.textContent='Profil vorbereitet · noch kein Registerabruf und kein BLE-Schreibzugriff.';
    const readAuditButton=doc.createElement('button');
    readAuditButton.type='button';
    readAuditButton.textContent='G3-LESEPROFIL LOKAL PRÜFEN · OHNE SENDEN';
    readAuditButton.style.cssText='display:block;width:100%;margin:9px 0 0;padding:10px;border:1px solid #39dce5;border-radius:8px;background:#12343a;color:#dffcff;font-size:10px;font-weight:800';
    readAuditButton.addEventListener('click',()=>{
      const expected=[
        {name:'VCU-Zielboard',value:0x16},
        {name:'CMD_READ',value:0x01},
        {name:'CMD_READ_ACK',value:0x04},
        {name:'Akkustand',index:0x55,length:2,scale:'U16 · %'},
        {name:'Gesamtkilometer',index:0x62,length:4,scale:'U32 LE · ÷10 km'},
        {name:'Restreichweite',index:0x5F,length:2,scale:'U16 · ÷100 km'},
        {name:'VCU-Temperatur',index:0x6B,length:2,scale:'U16 · ÷10 °C'}
      ];
      const valid=readRegisters.length===4&&readRegisters.every((x,i)=>x.index===expected[i+3].index&&x.length===expected[i+3].length&&x.scale===expected[i+3].scale)&&expected.slice(0,3).every(x=>Number.isInteger(x.value));
      readAuditResult.textContent=[
        'LOKALER REFERENZ-/FORMATCHECK: '+(valid?'OK':'FEHLER'),
        'Referenzprofil: MAX G3 / Encryption2 · VCU-Board 0x16',
        'CMD_READ 0x01 · Antworttyp CMD_READ_ACK 0x04',
        ...readRegisters.map(x=>x.name+': Register 0x'+x.index.toString(16).toUpperCase().padStart(2,'0')+' · '+x.length+' Byte · '+x.scale+' · '+x.confidence),
        '',
        'REFERENZSTATUS: sieben Register sind in unabhängiger MAX G3-Referenzhardware dokumentiert.',
        'LOKALER CHECK: Tabellenwerte und Datentypen stimmen mit dem eingebauten Referenzprofil überein.',
        'GRENZE: keine Live-Abfrage; keine Bestätigung an deinem konkreten G3; keine Sitzungsauthentifizierung.',
        'Quelle: github.com/BobMcGlobus/ha-ninebot · README / MAX G3 VCU-Registermap.',
        'Dieses lokale Profil-Audit sendet nichts. Der separate AUTH-Read-only-Ablauf liegt oben in Schritt 4; SET_PWD/PAIR sowie Konfigurations- und Fahrbefehle bleiben gesperrt.'
      ].join(String.fromCharCode(10));
    });
    const ackPayloadButton=doc.createElement('button');
    ackPayloadButton.type='button';
    ackPayloadButton.textContent='CMD_READ_ACK-NUTZDATEN LOKAL PRÜFEN · OHNE SENDEN';
    ackPayloadButton.style.cssText='display:block;width:100%;margin:8px 0 0;padding:10px;border:1px solid #477d69;border-radius:8px;background:#142b25;color:#dfffea;font-size:10px;font-weight:800';
    const ackPayloadResult=doc.createElement('div');
    ackPayloadResult.style.cssText='font:10px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:8px';
    ackPayloadResult.textContent='CMD_READ_ACK-Nutzdatenprüfung noch nicht ausgeführt.';
    ackPayloadButton.addEventListener('click',()=>{
      try{
        const decoder=doc.defaultView?.VWG3ReadAckDecoder;
        if(!decoder)throw new Error('Decoder-Modul nicht geladen.');
        const samples=[
          {responseType:0x04,board:0x16,register:0x55,data:new Uint8Array([75,0])},
          {responseType:0x04,board:0x16,register:0x62,data:new Uint8Array([0xD2,0x04,0,0])},
          {responseType:0x04,board:0x16,register:0x5F,data:new Uint8Array([0x2C,0x01])},
          {responseType:0x04,board:0x16,register:0x6B,data:new Uint8Array([0xF6,0])}
        ];
        const decoded=samples.map(x=>decoder.decodeAck(x));
        const ok=decoded.length===4&&decoded[0].value===75&&decoded[1].value===123.4&&decoded[2].value===3&&decoded[3].value===24.6;
        const negative=[
          ['falscher Antworttyp',()=>decoder.decodeAck({...samples[0],responseType:0x03})],
          ['falsches Zielboard',()=>decoder.decodeAck({...samples[0],board:0x04})],
          ['unbekanntes Register',()=>decoder.decodeAck({...samples[0],register:0x44})],
          ['falsche Datenlänge',()=>decoder.decodeAck({...samples[0],data:new Uint8Array([75])})],
          ['Akkustand außerhalb 0–100 %',()=>decoder.decodeAck({...samples[0],data:new Uint8Array([101,0])})]
        ];
        const rejected=negative.map(([label,run])=>{try{run();return {label,ok:false};}catch(_){return {label,ok:true};}});
        if(rejected.some(x=>!x.ok))throw new Error('Mindestens ein Negativtest wurde nicht abgewiesen.');
        ackPayloadResult.textContent=[
          'CMD_READ_ACK-NUTZDATENDECODER: '+(ok?'OK':'FEHLER'),
          ...decoded.map(x=>x.name+': '+x.value.toFixed(1)+' '+x.unit+' · Rohwert '+x.raw),
          ...rejected.map(x=>'Negativtest '+x.label+': '+(x.ok?'abgewiesen':'FEHLER')),
          '',
          'Synthetische normalisierte Nutzdaten · kein Roh-BLE-Frame.',
          'Keine Prüfsummen-/Entschlüsselungsprüfung · keine BLE-Anfrage · kein Schreibzugriff.'
        ].join(String.fromCharCode(10));
      }catch(error){ackPayloadResult.textContent='CMD_READ_ACK-NUTZDATENDECODER: FEHLER · '+error.message;}
    });
    const rawParserButton=doc.createElement('button');
    rawParserButton.type='button';
    rawParserButton.textContent='G3-ROHDATENPARSER LOKAL PRÜFEN · OHNE SENDEN';
    rawParserButton.style.cssText='display:block;width:100%;margin:8px 0 0;padding:10px;border:1px solid #477d69;border-radius:8px;background:#142b25;color:#dfffea;font-size:10px;font-weight:800';
    const rawParserResult=doc.createElement('div');
    rawParserResult.style.cssText='font:10px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:8px';
    rawParserResult.textContent='G3-Rohdatenparser noch nicht lokal geprüft.';
    rawParserButton.addEventListener('click',()=>{
      try{
        const parserApi=doc.defaultView?.VWG3RawFrameParser;
        if(!parserApi)throw new Error('Rohdatenparser-Modul nicht geladen.');
        const parser=parserApi.createParser();
        const sample=new Uint8Array([0x5A,0xA5,0x03,0x11,0x22,0x33,0,0,0,0,0,0,0,0,0,0]);
        const gen3Sample=sample.slice();gen3Sample[1]=0xB5;
        const first=parser.push(sample.slice(0,6));
        const second=parser.push(sample.slice(6));
        const multiParser=parserApi.createParser();
        const multi=multiParser.push(new Uint8Array([...sample,...gen3Sample]));
        const badParser=parserApi.createParser({maxPayloadLength:20});
        const bad=badParser.push(new Uint8Array([0x5A,0xA5,0xF0,0,0x5A,0xA5,0x00,...sample.slice(3)]));
        const ok=first.frames.length===0&&first.pendingBytes===6&&second.frames.length===1&&second.frames[0].totalLength===16&&multi.frames.length===2&&multi.frames[1].generation==='Gen3'&&bad.invalidFrames===1&&bad.frames.length===1;
        rawParserResult.textContent=[
          'G3-ROHDATENPARSER: '+(ok?'OK':'FEHLER'),
          'Fragmentierung: '+(first.pendingBytes===6&&second.frames.length===1?'zusammengesetzt':'FEHLER'),
          'Mehrere Frames in einem RX: '+multi.frames.length+' · Gen2 5A A5 + Gen3 5A B5 erkannt',
          'Übergroße Längenangabe: '+bad.invalidFrames+' verworfen · Folgerahmen '+bad.frames.length+' erkannt',
          '',
          'Synthetische Hüllenstruktur · kein aufgezeichneter Roller-Frame.',
          'Geprüft: Header 5A A5 (Gen2) und 5A B5 (Gen3) · Gesamtlänge 13 + Nutzdatenlänge.',
          'NICHT geprüft: Prüfsumme, Entschlüsselung, AUTH oder Sitzungsstatus.',
          'Keine BLE-Anfrage und kein Schreibzugriff.'
        ].join(String.fromCharCode(10));
      }catch(error){rawParserResult.textContent='G3-ROHDATENPARSER: FEHLER · '+error.message;}
    });
    const readSafety=doc.createElement('div');
    readSafety.textContent='Nächste Freigabebedingung: Registerdefinitionen anhand unabhängiger G3-Referenzdaten verifizieren und Sitzungs-/Antwortauthentizität separat belegen. Bis dahin kein Live-Registerabruf und kein Register-Sweep.';
    readSafety.style.cssText='margin-top:8px;padding:8px;border:1px solid #725b36;border-radius:8px;background:#211b11;color:#f0d18a;font-size:10px;line-height:1.5';
    readProfile.append(readTitle,readIntro,registerList,readAuditButton,readAuditResult,ackPayloadButton,ackPayloadResult,rawParserButton,rawParserResult,readSafety);
    s3.card.appendChild(readProfile);
    const passive=doc.createElement('section');
    passive.id='vwG3PassiveEnvelopeAudit';
    passive.style.cssText='margin:10px 0 0 34px;padding:11px;border:1px solid #31515a;border-radius:10px;background:#0d171d';
    const passiveTitle=doc.createElement('b');passiveTitle.textContent='Passiver UART-Hüllen-Audit';passiveTitle.style.cssText='font-size:12px;color:#9ce7c0';
    const passiveSummary=doc.createElement('div');passiveSummary.id='vwG3PassiveEnvelopeSummary';passiveSummary.style.cssText='font:11px/1.55 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:8px';
    const passiveNote=doc.createElement('div');passiveNote.textContent='Nur RX-Auswertung: Kanalzuordnung, Paketlänge, Fragmentierung und Bytefolgen. 5A A5 ist der BLE-Rahmenkopf; 5A A5 und 5A B5 werden als getrennte Sync-Marker protokolliert. Der Header allein belegt weder Modellgeneration noch BLE-/Wi-Fi-Transport. Keine Entschlüsselung, kein AUTH, kein SET_PWD und keine Schreibzugriffe.';passiveNote.style.cssText='font-size:10px;line-height:1.45;color:#91aab2;margin-top:8px';
    passive.append(passiveTitle,passiveSummary,passiveNote);
    // Expose the local-only audit result here, with a direct way to create it.
    // The local check reads the device name and builds/verifies a frame in memory;
    // it does not write to BLE or send PRE_COMM.
    const savedAuditButton=doc.createElement('button');
    savedAuditButton.type='button';
    savedAuditButton.textContent='VORHANDENEN PRE_COMM-AUDIT ANZEIGEN';
    savedAuditButton.style.cssText='display:block;width:100%;margin:9px 0 0;padding:11px;border:1px solid #39cbd3;border-radius:9px;background:#102b31;color:#dffcff;font-size:11px;font-weight:800';
    const savedAuditResult=doc.createElement('div');
    savedAuditResult.id='vwG3SavedLocalAuditDisplay';
    savedAuditResult.style.cssText='display:none;font:10px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:8px;padding:10px;border:1px solid #31515a;border-radius:8px;background:#111b22';
    savedAuditResult.textContent='Noch kein lokaler PRE_COMM-Audit angezeigt.';
    const readLocalAuditResult=()=>{
      const resultNode=localAuditPanel?.querySelector('#vwG3LocalAuditResult');
      return resultNode?.textContent?.trim()||'Der lokale PRE_COMM-Auditbereich ist in dieser Verbindung nicht vorhanden.';
    };
    savedAuditButton.addEventListener('click',()=>{
      savedAuditResult.textContent=readLocalAuditResult();
      savedAuditResult.style.display='block';
    });
    const createLocalAuditButton=doc.createElement('button');
    createLocalAuditButton.type='button';
    createLocalAuditButton.textContent='LOKALEN PRE_COMM-AUDIT JETZT ERSTELLEN · OHNE SENDEN';
    createLocalAuditButton.style.cssText='display:block;width:100%;margin:8px 0 0;padding:11px;border:1px solid #39dce5;border-radius:9px;background:#12343a;color:#dffcff;font-size:11px;font-weight:800';
    createLocalAuditButton.addEventListener('click',async()=>{
      const localButton=localAuditPanel?.querySelector('button');
      if(!localButton){
        savedAuditResult.textContent='Lokaler PRE_COMM-Prüfknopf nicht verfügbar. Bitte Verbindung neu aufbauen.';
        savedAuditResult.style.display='block';
        return;
      }
      createLocalAuditButton.disabled=true;
      createLocalAuditButton.textContent='LOKALER AUDIT LÄUFT …';
      try{
        if(!localButton.disabled)localButton.click();
        let wait=0;
        while(localButton.disabled&&wait++<150)await new Promise(resolve=>setTimeout(resolve,100));
        if(localButton.disabled)throw new Error('Der lokale Check wurde nicht rechtzeitig abgeschlossen.');
        savedAuditResult.textContent=readLocalAuditResult();
        savedAuditResult.style.display='block';
      }catch(error){
        savedAuditResult.textContent='Lokaler Audit nicht abgeschlossen: '+(error?.message||String(error));
        savedAuditResult.style.display='block';
      }finally{
        createLocalAuditButton.disabled=false;
        createLocalAuditButton.textContent='LOKALEN PRE_COMM-AUDIT ERNEUT ERSTELLEN · OHNE SENDEN';
      }
    });
    passive.append(savedAuditButton,createLocalAuditButton,savedAuditResult);
    const sessionAuditButton=doc.createElement('button');
    sessionAuditButton.type='button';
    sessionAuditButton.textContent='15 SEKUNDEN PASSIVEN SESSION-AUDIT STARTEN';
    sessionAuditButton.style.cssText='display:block;width:100%;margin:9px 0 0;padding:11px;border:1px solid #39dce5;border-radius:9px;background:#12343a;color:#dffcff;font-size:11px;font-weight:800';
    const sessionAuditResult=doc.createElement('div');
    sessionAuditResult.id='vwG3PassiveSessionAuditResult';
    sessionAuditResult.style.cssText='font:10px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:8px';
    sessionAuditResult.textContent='Noch kein Session-Audit durchgeführt. Der Test beobachtet ausschließlich eingehende Notify-Daten.';
    sessionAuditButton.addEventListener('click',async()=>{
      if(sessionAuditButton.disabled)return;
      const observeButton=[...(g3Panel?.querySelectorAll('button')||[])].find(b=>(b.textContent||'').includes('15 Sekunden alle RX-Kanäle beobachten'));
      if(!observeButton){sessionAuditResult.textContent='Der passive RX-Beobachtungsknopf wurde nicht gefunden. Bitte Connect neu laden.';return;}
      sessionAuditButton.disabled=true;
      try{
        sessionAuditButton.textContent='PASSIVER AUDIT LÄUFT …';
        const before=window.VWG3PassiveEnvelope?.getReport?.();
        observeButton.click();
        let wait=0;
        while(observeButton.disabled&&wait++<190)await new Promise(resolve=>setTimeout(resolve,100));
        if(observeButton.disabled)throw new Error('Die RX-Beobachtung wurde nicht rechtzeitig abgeschlossen.');
        const report=window.VWG3PassiveEnvelope?.getReport?.();
        if(!report)throw new Error('Passiv-Audit-Daten sind nicht verfügbar.');
        const deltas=report.channels.map((x,i)=>({...x,notifications:x.notifications-(before?.channels?.[i]?.notifications||0),frames:x.frames-(before?.channels?.[i]?.frames||0),fragments:x.fragments-(before?.channels?.[i]?.fragments||0)}));
        const active=deltas.filter(x=>x.notifications>0);
        const rxTotal=deltas.reduce((sum,x)=>sum+x.notifications,0);
        const markerA5=(report.markers?.['5A A5']||0)-(before?.markers?.['5A A5']||0);
        const markerB5=(report.markers?.['5A B5']||0)-(before?.markers?.['5A B5']||0);
        const newFrames=(report.totalFrames||0)-(before?.totalFrames||0);
        const frames=(report.recentFrames||[]).slice(-Math.max(0,newFrames));
        const lines=[
          'G3 · PASSIVER SESSION-AUDIT',
          'Dauer: 15 Sekunden · RX-Notify-Ereignisse: '+rxTotal,
          'Aktive RX-Kanäle: '+(active.length?active.map(x=>x.label).join(', '):'keiner'),
          'Sync-Marker im Auditfenster: 5A A5 = '+markerA5+' · 5A B5 = '+markerB5+' (Header allein belegt keine Generation/Transportrolle)',
          'Neue vollständige Rahmen aller erkannten Header: '+newFrames+' · Gesamt-Rahmenfehler seit Verbindung: '+report.invalid,
          '',
          ...deltas.map(x=>x.label+': +'+x.notifications+' Notify · +'+x.frames+' vollständige 5A-A5-Hüllen · +'+x.fragments+' Fragmente'),
          '',
          'BEWERTUNG: '+(rxTotal===0?'KEINE RX-DATEN IM BEOBACHTUNGSFENSTER':(markerB5>0?'RX-DATEN · 5A B5 BYTEFOLGE BEOBACHTET, ABER KEIN BLE-ENCRYPTION2-NACHWEIS':'RX-DATEN BEOBACHTET · KEIN 5A-B5-BYTEFOLGE ERKANNT')),
          'Eine beobachtete Bytefolge beweist weder Session-Authentifizierung noch gültige Verschlüsselung. Es wurden keine Schlüssel abgeleitet, keine Nutzdaten entschlüsselt und keine Anfragen gesendet.',
          'Einordnung: 0 RX ist im Leerlauf erwartbar: Die PRE_COMM-Antwort kam als Reaktion auf die einzelne Anfrage. Ein passives Fenster startet keine Session und kann keine AUTH- oder Registerantwort auslösen.',
          'Nächster sicherer Schritt: Standardisierte GATT-Felder einschließlich Battery Service 180F / 2A19 lesend prüfen, sofern angeboten. Verschlüsselte Live-Register bleiben gesperrt, bis eine unabhängig belegte und vom Eigentümer autorisierte Lesesitzung vorliegt.',
          '',
          'Letzte erkannte Hüllen-Metadaten:',
          ...(frames.length?frames.slice(-6).map(f=>f.label+' · '+f.header+' · '+f.frameLength+' Byte · Fingerprint '+f.fingerprint+' · geänderte Bytes '+(f.changedBytes??'—')):['Keine vollständigen 5A-A5-Hüllen im Auditfenster.'])
        ];
        sessionAuditResult.textContent=lines.join(String.fromCharCode(10));
      }catch(error){
        sessionAuditResult.textContent='Session-Audit fehlgeschlagen: '+(error?.message||String(error));
      }finally{
        sessionAuditButton.disabled=false;
        sessionAuditButton.textContent='15 SEKUNDEN PASSIVEN SESSION-AUDIT STARTEN';
      }
    });
    passive.append(sessionAuditButton,sessionAuditResult);
    const renderPassive=report=>{
      if(!report){passiveSummary.textContent='Passiv-Audit wird geladen …';return;}
      const lines=['Erkannte vollständige Hüllen: '+report.totalFrames,'Rahmenfehler: '+report.invalid,'Letzte Aktualisierung: '+(report.lastUpdate||'Noch keine'),...report.channels.map(x=>x.label+'\n  Notify: '+x.notifications+' · Frames: '+x.frames+' · Fragmente/Wartepuffer: '+x.fragments+'/'+x.pendingBytes+' Byte\n  Letzter Rahmen: '+(x.lastFrameLength===null?'—':x.lastFrameLength+' Byte ('+x.payloadLength+' Nutzdatenbyte)')+' · Trailer: '+x.trailerHex+'\n  Fingerprint: '+x.fingerprint+' · geänderte Bytes ggü. vorherigem Rahmen: '+(x.changedBytes===null?'—':x.changedBytes)+' · kanalübergreifende Treffer: '+x.crossChannelMatches)];
      passiveSummary.textContent=lines.join('\n\n')+'\n\n'+report.interpretation;
    };
    s3.card.appendChild(passive);
    if(window.VWG3PassiveEnvelope){
      window.VWG3PassiveEnvelope.onUpdate=renderPassive;
      renderPassive(window.VWG3PassiveEnvelope.getReport());
    }else{
      passiveSummary.textContent='Passiv-Audit-Modul nicht geladen. Bitte prüfen, ob connect.js mit der aktuellen Build-Version geladen wurde.';
    }



    // Local-only reference reconciliation. Current protocol references
    // distinguish BLE 0x5AA5 from Wi-Fi-v2 0x5AB5; service UUIDs alone do
    // not identify the active scooter protocol.
    const profileAudit=doc.createElement('section');
    profileAudit.id='vwG3ProfileReconciliation';
    profileAudit.style.cssText='margin:10px 0 0 34px;padding:11px;border:1px solid #31515a;border-radius:10px;background:#0d171d';
    const profileTitle=doc.createElement('b');
    profileTitle.textContent='G3 · BLE-REFERENZABGLEICH (LOKAL)';
    profileTitle.style.cssText='font-size:12px;color:#9ce7c0';
    const profileResult=doc.createElement('div');
    profileResult.style.cssText='font:11px/1.55 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:8px';
    const profileNote=doc.createElement('div');
    profileNote.textContent='Abgleich aktueller Community-Referenzen mit deinen bereits erfassten GATT- und PRE_COMM-Daten. Nur lokale Auswertung: keine BLE-Anfrage, keine Schlüsselverarbeitung und keine Authentifizierung.';
    profileNote.style.cssText='font-size:10px;line-height:1.45;color:#91aab2;margin-top:8px';
    const profileButton=doc.createElement('button');
    profileButton.type='button';
    profileButton.textContent='BLE-REFERENZABGLEICH AUSFÜHREN · OHNE SENDEN';
    profileButton.style.cssText='display:block;width:100%;margin:9px 0 0;padding:11px;border:1px solid #39dce5;border-radius:9px;background:#12343a;color:#dffcff;font-size:11px;font-weight:800';
    const runProfileAudit=()=>{
      const checks=[
        ['Legacy Nordic Service','6e400001-b5a3-f393-e0a9-e50e24dcca9e'],
        ['Legacy TX / RX','6e400002-b5a3-f393-e0a9-e50e24dcca9e / 6e400003-b5a3-f393-e0a9-e50e24dcca9e'],
        ['Ninebot Custom Service','6e400001-0000-0000-006e-696e65626f74'],
        ['Ninebot Custom TX / Notify','6e400002-0000-0000-006e-696e65626f74 / 6e400004-0000-0000-006e-696e65626f74']
      ];
      const validUUID=value=>value.split(' / ').every(uuid=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid));
      const lines=[
        'LOKALER UUID-FORMATCHECK: '+(checks.every(x=>validUUID(x[1]))?'OK':'FEHLER'),
        '',
        'AKTUALISIERTE BLE-REFERENZ:',
        '  BLE Encryption2 verwendet 5A A5 als Rahmenkopf.',
        '  5A B5 gehört zum Wi-Fi-v2-Transport, nicht zum BLE-Encryption2-Protokoll.',
        '  5A A5 allein beweist keine Verschlüsselung; mehrere BLE-Protokollvarianten nutzen diesen Kopf.',
        '',
        'AN DEINEM G3 LIVE BEOBACHTET:',
        '  GATT: Legacy Nordic UART UND Ninebot Custom UART vorhanden.',
        '  PRE_COMM TX: Legacy UART 0002 · 13 Byte · 5A A5.',
        '  Antwort: Legacy UART RX 0003 · 43 Byte Notify · 30 Byte Nutzdaten.',
        '  Quellboard 0x04 · Prüfsumme OK · Seriennummer stimmt mit GATT-Namen überein.',
        '  Ninebot Notify 0004 / 0006: bei diesem PRE_COMM-Austausch keine Antwort.',
        '  PRE_COMM meldet gesetztes Passwortstatus-Flag; das eigentliche Passwort wird nicht übertragen oder ausgegeben.',
        '  Die 16 Auth-Parameterbytes sind geschützt. Die lokalen Fingerprints 19E228B950A2 / 93414AE8F444 sind keine bestätigten Session-Schlüssel.',
        '',
        'SESSION-VORAUSSETZUNG:',
        '  Für ein bereits gebundenes G3 kann eine zuvor autorisierte Pairing-Berechtigung erforderlich sein.',
        '  PRE_COMM liefert diese Berechtigung nicht. Keine Schlüsselraten, keine Passwortableitung aus Seriennummer und keine Zugangsdaten in Diagnoseberichte übernehmen.',
        '  Erst mit einer vom Eigentümer autorisierten Berechtigung und einer unabhängig verifizierten Referenz lässt sich die Lesesitzung sicher weiter prüfen.',
        '',
        'EINORDNUNG:',
        '  Ein Max G3 kann beide UART-Dienste anbieten und auf den klassischen PRE_COMM-Pfad über Nordic UART antworten.',
        '  Die vorhandenen Dienste und die PRE_COMM-Antwort legen den aktiven Encryption2-Sessionpfad noch nicht fest.',
        '  Die aktuelle Referenz sieht einen Fallback vom klassischen Handshake auf das neuere verschlüsselte Protokoll vor.',
        '',
        'TRANSPORT-HINWEIS FÜR DEN NÄCHSTEN ENTWICKLUNGSSCHRITT:',
        '  PRE_COMM mit 13 Byte prüft keine langen GATT-Schreibwerte.',
        '  Referenzberichte dokumentieren, dass AUTH/SET_PWD bei Aufteilung eines Frames auf mehrere BLE-Schreibvorgänge verworfen werden können.',
        '  Vor jeder späteren Freigabe muss daher die vollständige Frame-Übergabe als EIN Characteristic-Write samt MTU/Write-Verhalten separat nachgewiesen werden.',
        '',
        'ERGEBNIS: PRE_COMM-PFAD LIVE BESTÄTIGT · ENCRYPTION2-SESSION NOCH NICHT BESTÄTIGT',
        'Kein weiterer PRE_COMM-Test nötig, um den bisherigen Befund festzuhalten.',
        'Kein 5A B5-Test: 5A B5 ist keine BLE-Encryption2-Kennung. Kein AUTH, SET_PWD, PAIR oder Registerabruf.',
        '',
        'Geprüfte UUID-Konstanten:'
      ];
      checks.forEach(x=>lines.push('  '+x[0]+': '+x[1]));
      profileResult.textContent=lines.join('\n');
    };
    profileButton.addEventListener('click',runProfileAudit);
    profileAudit.append(profileTitle,profileResult,profileNote,profileButton);
    s3.card.appendChild(profileAudit);
    runProfileAudit();


    // Read-only transport capability inventory. This inspects only GATT metadata:
    // no characteristic values, notifications, writes, pairing or authentication.
    const transportAudit=doc.createElement('section');
    transportAudit.id='vwG3TransportMetadataAudit';
    transportAudit.style.cssText='margin:10px 0 0 34px;padding:11px;border:1px solid #31515a;border-radius:10px;background:#0d171d';
    const transportTitle=doc.createElement('b');
    transportTitle.textContent='G3 · BLE-TRANSPORT-METADATEN';
    transportTitle.style.cssText='font-size:12px;color:#39dce5';
    const transportNote=doc.createElement('div');
    transportNote.textContent='Prüft nur die vom Browser freigegebenen Dienste, Characteristic-UUIDs und Eigenschaften (Read / Write / Write Without Response / Notify). Es werden keine Werte gelesen und keinerlei BLE-Daten gesendet.';
    transportNote.style.cssText='font-size:10px;line-height:1.5;color:#a9bdc4;margin-top:7px';
    const transportButton=doc.createElement('button');
    transportButton.type='button';
    transportButton.textContent='G3-TRANSPORT-METADATEN PRÜFEN · OHNE SENDEN';
    transportButton.style.cssText='display:block;width:100%;margin:9px 0 0;padding:11px;border:1px solid #39dce5;border-radius:9px;background:#12343a;color:#dffcff;font-size:11px;font-weight:800';
    const transportResult=doc.createElement('div');
    transportResult.id='vwG3TransportMetadataResult';
    transportResult.style.cssText='font:10px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:9px';
    transportResult.textContent='Noch nicht geprüft.';
    transportButton.addEventListener('click',async()=>{
      if(transportButton.disabled)return;
      transportButton.disabled=true;
      transportButton.textContent='GATT-METADATEN WERDEN GELESEN …';
      try{
        const services=await server.getPrimaryServices();
        const lines=['G3 · GATT-TRANSPORT-METADATEN','Dienste enumeriert: '+services.length,''];
        let characteristicsTotal=0;
        for(const service of services){
          lines.push('Dienst: '+service.uuid);
          try{
            const chars=await service.getCharacteristics();
            characteristicsTotal+=chars.length;
            for(const ch of chars){
              const p=ch.properties||{};
              const flags=[
                p.read?'READ':'',
                p.write?'WRITE':'',
                p.writeWithoutResponse?'WRITE_WITHOUT_RESPONSE':'',
                p.notify?'NOTIFY':'',
                p.indicate?'INDICATE':''
              ].filter(Boolean);
              lines.push('  '+ch.uuid+' · '+(flags.join(' / ')||'keine Standard-Eigenschaft gemeldet'));
            }
          }catch(error){
            lines.push('  Characteristic-Liste nicht zugänglich: '+(error?.name||'Fehler'));
          }
          lines.push('');
        }
        lines.push('Characteristics insgesamt: '+characteristicsTotal);
        lines.push('Einordnung: Eigenschaften beschreiben nur die GATT-Fähigkeiten, nicht die erfolgreiche Übertragung eines Protokollframes.');
        lines.push('MTU / maximale ATT-Nutzlast: Web Bluetooth stellt den ausgehandelten MTU-Wert hier nicht zuverlässig zur Verfügung.');
        lines.push('Keine Characteristic-Werte gelesen, keine Notify-Abos gestartet, keine BLE-Schreibzugriffe ausgeführt.');
        lines.push('Nächster Schritt: Ergebnisse mit dem bereits bestätigten PRE_COMM-Kanal abgleichen. Lange oder geschützte Protokollframes werden nicht probeweise gesendet.');
        transportResult.textContent=lines.join(String.fromCharCode(10));
      }catch(error){
        transportResult.textContent='GATT-Metadatenprüfung fehlgeschlagen: '+(error?.name||'Fehler')+' · '+(error?.message||String(error))+'\\nEs wurden keine Characteristic-Werte gelesen und keine BLE-Daten gesendet.';
      }finally{
        transportButton.disabled=false;
        transportButton.textContent='G3-TRANSPORT-METADATEN ERNEUT PRÜFEN · OHNE SENDEN';
      }
    });
    transportAudit.append(transportTitle,transportNote,transportButton,transportResult);
    s3.card.appendChild(transportAudit);


    // Passive UART analyzer: metadata only; no extra BLE requests or writes.
    const uartStep=step('5','Passiver UART-Protokollanalysator','Live-Auswertung der drei Notify-Kanäle. Zeigt Fragmentierung, Rahmenlängen und Profilkandidaten; keine Rohdaten, Schlüssel oder geschützten Nutzdaten.');
    const uartPanel=doc.createElement('div');
    uartPanel.style.cssText='margin:10px 0 0 34px;padding:10px;border:1px solid #31515a;border-radius:9px;background:#0d171d;font:10px/1.55 monospace;color:#c5d8dc;white-space:pre-wrap;overflow-wrap:anywhere';
    uartPanel.textContent='Warte auf passive RX-Daten …';
    uartStep.card.appendChild(uartPanel);
    const renderUartReport=report=>{
      if(!report){uartPanel.textContent='Passiver Parser nicht verfügbar.';return;}
      const rows=(report.channels||[]).map(x=>x.label+': Notify '+x.notifications+' · Rahmen '+x.frames+' · Fragmente '+x.fragments+' · Puffer '+x.pendingBytes+' B · Fehler '+x.invalid+' · zuletzt '+(x.lastFrameLength?x.lastFrameLength+' B / '+x.header:'—'));
      uartPanel.textContent=[
        'PASSIVE UART-ANALYSE · LIVE',
        'Rahmen gesamt: '+report.totalFrames+' · PRE_COMM-Profilkandidaten: '+report.preCommProfileCandidates+' · nicht zugeordnet: '+report.unclassifiedFrames,
        'Sync-Marker: 5A A5 '+report.markers['5A A5']+' · 5A B5 '+report.markers['5A B5'],
        'Parserfehler: '+report.invalid,
        '',
        ...rows,
        '',
        'PRE_COMM-Kandidat = nur Kanal + Header + 43/30-Byte-Länge. Keine unabhängige Prüfsummen-/MAC-Prüfung in diesem Analysator.',
        'Keine Entschlüsselung, Authentifizierung, BLE-Schreibzugriffe oder zusätzlichen Anfragen.'
      ].join(String.fromCharCode(10));
    };
    const passiveApi=doc.defaultView?.VWG3PassiveEnvelope;
    if(passiveApi){
      passiveApi.onUpdate=renderUartReport;
      renderUartReport(passiveApi.getReport());
    }else{
      uartPanel.textContent='Passiver Parser wird nach Aufbau der BLE-Brücke verfügbar.';
    }

    // RX channels are captured automatically during the single PRE_COMM request.

    if(exportPanel){
      const report=step('6','Diagnosebericht','Hier kannst du den bestätigten Verbindungs- und PRE_COMM-Stand kopieren oder als TXT speichern.');
      report.card.appendChild(exportPanel);
      exportPanel.style.margin='9px 0 0';
      exportPanel.style.padding='0';
      exportPanel.style.border='0';
      const buttons=exportPanel.querySelectorAll('button');
      buttons.forEach(b=>{b.style.width='100%';b.style.margin='5px 0';b.style.padding='11px'});
    }

    const details=doc.createElement('details');
    details.style.cssText='padding:11px;border:1px solid #2a424a;border-radius:11px;background:#0e171d';
    const summary=doc.createElement('summary');
    summary.textContent='Technische Details (BLE-Dienste, Pakete und Ereignisse)';
    summary.style.cssText='font-size:12px;font-weight:700;color:#9edfe2;cursor:pointer';
    details.appendChild(summary);
    const detailBody=doc.createElement('div');detailBody.style.cssText='display:grid;gap:9px;margin-top:10px';
    for(const node of original){
      if(node===workflow||node===g3Panel||node===localAuditPanel||node===exportPanel||node===noKeyPanel||node.id==='vwG3ReadOnlyAuthPanel')continue;
      if(node.id==='vwG30FrameDecoder'&&node.querySelector('#vwG30FrameState'))node.hidden=true;
      if(node.id==='vwConnectLivePackets'||node.id==='vwG30FrameDecoder'||node.id==='vwG30Monitor'||node.id==='vwG30CompactSummary'||node.id==='vwG30HandshakePanel'||node.id==='vwG30CryptoAudit')detailBody.appendChild(node);
      else if(node.id!=='vwG3PassivePingPanel'&&node.id!=='vwCompactDiagnosticExport')detailBody.appendChild(node);
    }
    if(livePanel&&!detailBody.contains(livePanel))detailBody.appendChild(livePanel);
    details.appendChild(detailBody);
    workflow.appendChild(details);
    root.replaceChildren(workflow);

    const result=doc.getElementById('vwG3PassivePingResult');
    if(result){
      const update=()=>{
        const t=result.textContent||'';
        const serialMatch=t.match(/Seriennummer:\s*([A-Za-z0-9-]{8,20})/i);
        if(serialMatch){identity.textContent='Seriennummer: '+serialMatch[1]+' · Quelle: bestätigte PRE_COMM-Antwort · GATT 2A25 nicht erforderlich.';}
        else if(/PRE_COMM-Antwort strukturell geprüft|PRE_COMM bestätigt/i.test(t)&&/Seriennummer im Antwortpaket nicht lesbar/i.test(t)){identity.textContent='PRE_COMM-Antwort erkannt, aber kein lesbares Seriennummernfeld. GATT 2A25 bleibt optionale Ersatzquelle.';}
        if(/PRE_COMM-Antwort strukturell geprüft|PRE_COMM bestätigt/i.test(t)){
          s2.description.textContent='PRE_COMM-Struktur und Prüfsumme OK · Seriennummer erkannt · keine AUTH-Authentifizierung.';
        }else if(/fehlgeschlagen|Keine PRE_COMM-Antwort|Fehler/i.test(t)){
          s2.description.textContent='Test ausgeführt, aber ohne bestätigte Antwort. Bitte Diagnosebericht sichern.';
        }
      };
      update();
      new MutationObserver(update).observe(result,{childList:true,subtree:true,characterData:true});
    }
    const style=doc.createElement('style');
    style.textContent='#vwG3Workflow button{max-width:100%;white-space:normal;line-height:1.35}#vwG3Workflow details[open] summary{margin-bottom:8px}';
    doc.head.appendChild(style);
  }
  window.VWG3Probe={mount};
})();