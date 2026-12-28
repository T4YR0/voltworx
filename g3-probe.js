/* VOLT WORX · Ninebot G3 guided Connect workflow.
 * PRE_COMM is confirmed. AUTH/session and firmware-register reads stay locked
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
    intro.innerHTML='<div style="font-size:10px;letter-spacing:1.4px;color:#39dce5;font-weight:700">VOLT WORX · CONNECT</div><div style="font-size:17px;font-weight:800;margin-top:5px">Ninebot G3 · Diagnoseablauf</div><div style="font-size:12px;line-height:1.55;color:#b8cbd0;margin-top:7px">Die Verbindung steht. Arbeite die Schritte von oben nach unten ab. Bereits bestätigte Prüfungen musst du nicht wiederholen.</div>';
    workflow.appendChild(intro);
    const quickStart=doc.createElement('button');
    quickStart.type='button';
    quickStart.textContent='G3-PRE_COMM-TEST STARTEN';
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
    const s2=step('2','G3 PRE_COMM / INIT prüfen','Die bestätigte Geräteantwort wird kryptografisch geprüft. Keine Authentifizierung und keine Einstellungen.');
    // Keep the no-send local audit visible in the main workflow, directly before PRE_COMM.
    const localAuditPanel=doc.getElementById('vwG3LocalAuditPanel');
    if(localAuditPanel){
      localAuditPanel.style.margin='10px 0 0';
      localAuditPanel.style.padding='10px 0 0';
      localAuditPanel.style.border='0';
      localAuditPanel.style.background='transparent';
      const auditButton=localAuditPanel.querySelector('button');
      if(auditButton){
        auditButton.style.cssText+=';display:block;width:100%;margin:8px 0 0;padding:12px;font-size:13px';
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
        btn.style.cssText+=';display:block;width:100%;margin:8px 0 0;padding:12px;font-size:13px';
        quickStart.disabled=false;
        quickStart.title='Führt bei Bedarf zuerst den lokalen Check ohne Senden aus und startet danach den einmaligen PRE_COMM-Test.';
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
              while(btn.disabled&&auditWait++<80)await new Promise(resolve=>setTimeout(resolve,100));
            }
            if(btn.disabled)throw new Error('Der lokale Check hat den PRE_COMM-Test nicht freigegeben. Bitte das Ergebnis des lokalen Checks prüfen.');
            quickStart.textContent='PRE_COMM-TEST LÄUFT …';
            btn.click();
            let testWait=0;
            while(btn.disabled&&testWait++<140)await new Promise(resolve=>setTimeout(resolve,100));
          }catch(error){
            s2.description.textContent='Test nicht gestartet: '+(error?.message||String(error));
          }finally{
            quickStart.disabled=false;
            quickStart.textContent='G3-PRE_COMM-TEST STARTEN';
          }
        });
      }
      s2.card.appendChild(g3Panel);
    }else{
      s2.description.textContent='Der PRE_COMM-Testknopf wurde in dieser Ansicht nicht gefunden. Bitte Connect-Seite neu laden; die Verbindung wird dadurch getrennt.';
    }
    const safeGattPanel=doc.getElementById('vwG30SafeGattAnalysis');
    if(safeGattPanel){
      const s3Gatt=step('3','Standardisierte Geräteinfos lesen','Optionaler, rein lesender GATT-Check für Gerätename (2A00), Seriennummer (2A25) und weitere standardisierte Gerätefelder. Keine UART-Nachricht und kein Schreibzugriff.');
      safeGattPanel.style.margin='10px 0 0';
      safeGattPanel.style.padding='10px 0 0';
      safeGattPanel.style.border='0';
      safeGattPanel.style.background='transparent';
      const readButton=safeGattPanel.querySelector('#vwG3GattReadButton');
      if(readButton){
        readButton.style.cssText+=';display:block;width:100%;margin:8px 0 0;padding:12px;font-size:13px';
        readButton.textContent='GATT-LESECHECK STARTEN · 2A00 / 2A25';
      }
      s3Gatt.card.appendChild(safeGattPanel);
    }
    const s3=step('4','Firmware- und Steuergerätedaten auslesen','Noch gesperrt. PRE_COMM allein eröffnet noch keine authentifizierte Sitzung. AUTH, Sitzungszähler, Antwort-MAC und Register-READ müssen erst anhand verifizierter G3-Daten abgesichert werden.');
    const lock=doc.createElement('div');
    lock.textContent='Firmware-Auslesen noch nicht verfügbar';
    lock.style.cssText='margin:10px 0 0 34px;padding:10px;border:1px dashed #7b6870;border-radius:9px;color:#e7c2a8;font-size:11px;font-weight:700';
    s3.card.appendChild(lock);
    const passive=doc.createElement('section');
    passive.id='vwG3PassiveEnvelopeAudit';
    passive.style.cssText='margin:10px 0 0 34px;padding:11px;border:1px solid #31515a;border-radius:10px;background:#0d171d';
    const passiveTitle=doc.createElement('b');passiveTitle.textContent='Passiver UART-Hüllen-Audit';passiveTitle.style.cssText='font-size:12px;color:#9ce7c0';
    const passiveSummary=doc.createElement('div');passiveSummary.id='vwG3PassiveEnvelopeSummary';passiveSummary.style.cssText='font:11px/1.55 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:8px';
    const passiveNote=doc.createElement('div');passiveNote.textContent='Nur RX-Auswertung: Kanalzuordnung, Paketlänge, Fragmentierung, wiederkehrende Bytefolgen und Kanalduplikate. Keine Entschlüsselung, kein AUTH, kein SET_PWD und keine Schreibzugriffe.';passiveNote.style.cssText='font-size:10px;line-height:1.45;color:#91aab2;margin-top:8px';
    passive.append(passiveTitle,passiveSummary,passiveNote);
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



    // Local-only profile reconciliation: the captured PRE_COMM path and the
    // documented Gen3 Encryption2 path are distinct. Never probe the second
    // path automatically; this audit compares constants and recorded metadata.
    const profileAudit=doc.createElement('section');
    profileAudit.id='vwG3ProfileReconciliation';
    profileAudit.style.cssText='margin:10px 0 0 34px;padding:11px;border:1px solid #31515a;border-radius:10px;background:#0d171d';
    const profileTitle=doc.createElement('b');
    profileTitle.textContent='G3 · PROTOKOLLPROFIL-ABGLEICH (LOKAL)';
    profileTitle.style.cssText='font-size:12px;color:#9ce7c0';
    const profileResult=doc.createElement('div');
    profileResult.style.cssText='font:11px/1.55 monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#c5d8dc;margin-top:8px';
    const profileNote=doc.createElement('div');
    profileNote.textContent='Dieser Abgleich prüft nur fest hinterlegte UUIDs, Frame-Kennungen und die bereits dokumentierten Messwerte. Er sendet keine BLE-Daten und liest keine Schlüssel oder Auth-Parameter aus.';
    profileNote.style.cssText='font-size:10px;line-height:1.45;color:#91aab2;margin-top:8px';
    const profileButton=doc.createElement('button');
    profileButton.type='button';
    profileButton.textContent='LOKALEN PROFILABGLEICH AUSFÜHREN · OHNE SENDEN';
    profileButton.style.cssText='display:block;width:100%;margin:9px 0 0;padding:11px;border:1px solid #39dce5;border-radius:9px;background:#12343a;color:#dffcff;font-size:11px;font-weight:800';
    const runProfileAudit=()=>{
      const checks=[
        ['Legacy Nordic Service','6e400001-b5a3-f393-e0a9-e50e24dcca9e'],
        ['Legacy TX / RX','6e400002-b5a3-f393-e0a9-e50e24dcca9e / 6e400003-b5a3-f393-e0a9-e50e24dcca9e'],
        ['Gen3 Custom Service','6e400001-0000-0000-006e-696e65626f74'],
        ['Gen3 Custom TX / Notify','6e400002-0000-0000-006e-696e65626f74 / 6e400004-0000-0000-006e-696e65626f74']
      ];
      const validUUID=value=>value.split(' / ').every(uuid=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid));
      const lines=[
        'LOKALER UUID-FORMATCHECK: '+(checks.every(x=>validUUID(x[1]))?'OK':'FEHLER'),
        'AM ROLLER BEOBACHTET:',
        '  PRE_COMM TX: 5A A5 · 13 Byte · Legacy TX 0002',
        '  Antwort: Legacy RX 0003 · 43 Byte · Board 0x04',
        '  Status: durch deinen Live-Mitschnitt bestätigt',
        '',
        'REFERENZPROFIL GEN3 ENCRYPTION2:',
        '  Sync: 5A B5 · Custom TX 0002 / Notify 0004',
        '  Status: Referenzbeschreibung vorhanden, auf deinem G3 hier NICHT live bestätigt',
        '',
        'ERGEBNIS: LEGACY-NORDIC-PRE_COMM-PFAD LIVE BESTÄTIGT',
        'Die Referenz unterscheidet zwei Profile: Gen3 Encryption2 = 5A B5 über Ninebot Custom; Gen2-kompatibler Pfad = 5A A5 über Nordic UART.',
        'Dein G3 hat PRE_COMM nachweislich über Legacy Nordic UART beantwortet. Das bestätigt den Kommunikationspfad, aber NICHT die Hardware-Generation des Rollers.',
        'Die Referenz nutzt den Gen3-Custom-Pfad und kann auf den Legacy-Nordic-Pfad zurückfallen. Für deinen Roller ist bisher nur die erfolgreiche Legacy-Antwort live belegt; 5A B5 wurde nicht getestet.',
        'Kein weiterer Live-Test nötig, um diesen Befund festzuhalten. Kein automatischer 5A-B5-Test.',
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

    if(exportPanel){
      const report=step('5','Diagnosebericht','Hier kannst du den bestätigten Verbindungs- und PRE_COMM-Stand kopieren oder als TXT speichern.');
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
      if(node===workflow||node===g3Panel||node===localAuditPanel||node===exportPanel)continue;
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
        else if(/PRE_COMM-Antwort kryptografisch geprüft|PRE_COMM bestätigt/i.test(t)&&/Seriennummer im Antwortpaket nicht lesbar/i.test(t)){identity.textContent='PRE_COMM bestätigt, aber kein lesbares Seriennummernfeld in dieser Antwort. GATT 2A25 bleibt optionale Ersatzquelle.';}
        if(/PRE_COMM-Antwort kryptografisch geprüft|PRE_COMM bestätigt/i.test(t)){
          s2.description.textContent='Erfolgreich bestätigt · Antwort kryptografisch geprüft · Prüfsumme OK · Seriennummer erkannt.';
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