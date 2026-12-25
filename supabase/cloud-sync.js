/* VOLT WORX – Supabase cloud sync
   Local storage remains the offline cache and backup. Cloud rows are scoped to the signed-in workspace. */
(function(){
 "use strict";
 try{if(new URLSearchParams(window.top.location.search).has("demo"))return;}catch(e){return;}
 const cfg=window.VOLT_WORX_SUPABASE;
 if(!window.supabase||!cfg?.url||!cfg?.publishableKey)return;
 const client=window.supabase.createClient(cfg.url,cfg.publishableKey);
 const tables={
  customers:"customers",vehicles:"vehicles",jobs:"repair_jobs",
  diagnostics:"diagnostics",history:"service_entries",reports:"model_reports",invoices:"invoices"
 };
 let workspaceId=null,ready=false,busy=false,queued=false,lastSnapshot=null,lastSyncError=null;
 window.VW_PERMISSIONS={canManageWorkshopModels:false,role:"member",ready:false};
 const status=document.getElementById("vwCloudStatus");
 if(!status)throw new Error("Cloud-Statusfeld in der Seitenleiste fehlt");
 status.textContent="Cloud · wird verbunden …";
 status.style.borderColor="#31515b";
 status.style.color="#bceff1";
 function say(message,error){
  status.textContent="Cloud · "+message;
  status.style.borderColor=error?"#8b4545":"#28545b";
  status.style.color=error?"#ffc4c4":"#bceff1";
 }
 function arr(group){return Array.isArray(db[group])?db[group]:[];}
 function snapshot(){
  const out={};
  Object.keys(tables).forEach(k=>out[k]=new Set(arr(k).map(x=>String(x.id))));
  return out;
 }
 function merge(local,remote){
  const map=new Map();
  (local||[]).forEach(x=>map.set(String(x.id),x));
  (remote||[]).forEach(x=>map.set(String(x.id),x));
  return [...map.values()];
 }
 function dateDE(value){
  if(!value)return "";
  const d=new Date(value);
  return Number.isNaN(d.getTime())?String(value):d.toLocaleDateString("de-DE");
 }
 function cloudError(error,where){if(error)throw new Error(where+": "+error.message);}
 async function getRows(table){
  const {data,error}=await client.from(table).select("*").eq("workspace_id",workspaceId);
  cloudError(error,"Laden "+table);return data||[];
 }
 async function upsertRows(table,rows){
  for(let i=0;i<rows.length;i+=100){
   const part=rows.slice(i,i+100);
   if(!part.length)continue;
   const {error}=await client.from(table).upsert(part,{onConflict:"workspace_id,local_id"});
   cloudError(error,"Speichern "+table);
  }
 }
 async function uploadAll(){
  const customers=arr("customers").map(c=>({
   workspace_id:workspaceId,local_id:String(c.id),name:c.name||"Unbenannter Kunde",
   contact:c.contact||null,email:c.email||null,notes:c.notes||null
  }));
  await upsertRows("customers",customers);
  const cRows=await getRows("customers");
  const customerIds=new Map(cRows.map(x=>[String(x.local_id),x.id]));
  const vehicles=arr("vehicles").map(v=>{
   const m=(db.models||[]).find(x=>String(x.id)===String(v.modelId));
   const modelText=v.modelText||((m?m.brand+" "+m.name:"")||"");
   return {workspace_id:workspaceId,local_id:String(v.id),
    customer_id:customerIds.get(String(v.customer))||null,
    model_id:v.modelId?String(v.modelId):null,
    brand:m?.brand||modelText.split(" ")[0]||null,
    model:m?.name||(modelText.split(" ").slice(1).join(" ")||null),
    custom_name:v.name||null,serial_number:v.serial||null,
    build_year:v.year?Number.parseInt(v.year,10)||null:null,
    mileage:v.km?Number.parseFloat(String(v.km).replace(",","."))||null:null,
    details:v.info||null};
  });
  await upsertRows("vehicles",vehicles);
  const vRows=await getRows("vehicles");
  const vehicleIds=new Map(vRows.map(x=>[String(x.local_id),x.id]));
  await upsertRows("repair_jobs",arr("jobs").map(j=>({
   workspace_id:workspaceId,local_id:String(j.id),
   vehicle_id:vehicleIds.get(String(j.vehicleId))||null,
   description:j.problem||"Reparaturauftrag",status:j.status||"Neu",
   job_number:j.number||null,received_date:j.receivedDate||null,promised_date:j.dueDate||null,
   labor_minutes:Number(j.laborMinutes||0),labor_amount:Number(j.laborAmount||0),
   internal_notes:j.internalNotes||null,customer_approved:!!j.customerApproved
  })));
  const jobRows=await getRows("repair_jobs");
  const jobIds=new Map(jobRows.map(x=>[String(x.local_id),x.id]));
  await upsertRows("diagnostics",arr("diagnostics").map(d=>({
   workspace_id:workspaceId,local_id:String(d.id),
   vehicle_id:vehicleIds.get(String(d.vehicleId))||null,
   code_or_reading:d.code||"Diagnose",
   job_id:jobIds.get(String(d.jobId))||null,
   result_note:JSON.stringify({note:d.note||"",extra:d.extra||"",km:d.km||"",date:d.date||""})
  })));
  await upsertRows("service_entries",arr("history").map(h=>({
   workspace_id:workspaceId,local_id:String(h.id),
   vehicle_id:vehicleIds.get(String(h.vehicleId))||null,
   work_type:h.type||null,work_performed:h.work||"Service",
   parts_used:h.parts||null,notes:[h.notes||"",h.km?"Kilometerstand: "+h.km+" km":""].filter(Boolean).join("\n")||null
  })));
  await upsertRows("model_reports",arr("reports").map(r=>({
   workspace_id:workspaceId,local_id:String(r.id),brand:r.brand||"Unbekannt",
   model:r.name||"Unbekannt",information:JSON.stringify({info:r.info||"",status:r.status||"",date:r.date||""})
  })));
  // Invoice numbers are unique per workspace in the database. If another device
  // created the same invoice with a different browser-local ID, reuse the cloud ID
  // so the existing invoice is updated instead of colliding with the unique number.
  const cloudInvoices=await getRows("invoices");
  const cloudInvoiceByNumber=new Map(cloudInvoices.filter(row=>row.invoice_number).map(row=>[String(row.invoice_number),row]));
  const localInvoiceNumbers=new Set();
  for(const invoice of arr("invoices")){
   const number=String(invoice.number||"").trim();
   if(!number)continue;
   if(localInvoiceNumbers.has(number))throw new Error("Doppelte Rechnungsnummer lokal: "+number+". Bitte Rechnungen prüfen; es wurde nichts überschrieben.");
   localInvoiceNumbers.add(number);
   const existing=cloudInvoiceByNumber.get(number);
   if(existing&&String(existing.local_id)!==String(invoice.id))invoice.id=String(existing.local_id);
  }
  localStorage.setItem(KEY,JSON.stringify(db));
  await upsertRows("invoices",arr("invoices").map(i=>({
   workspace_id:workspaceId,local_id:String(i.id),invoice_number:i.number||"",
   customer_id:customerIds.get(String(i.customerId))||null,vehicle_id:vehicleIds.get(String(i.vehicleId))||null,
   job_id:jobIds.get(String(i.jobId))||null,
   invoice_date:i.date||null,due_date:i.due||null,service_date:i.serviceDate||null,payment_terms:i.paymentTerms||null,status:i.status||"Offen",items:i.items||[],
   tax_rate:Number(i.taxRate||0),subtotal:Number(i.subtotal||0),tax_amount:Number(i.tax||0),total:Number(i.total||0),
   notes:i.notes||null,customer_snapshot:i.customerSnapshot||{},vehicle_snapshot:i.vehicleSnapshot||null,
   sender:i.sender||{},job_description:i.jobDescription||null,paid_at:i.paidAt||null
  })));
 }
 function fromCloud(rows,group,lookup){
  return rows.map(row=>{
   const id=String(row.local_id||("cloud-"+row.id));
   if(group==="customers")return {id,name:row.name,contact:row.contact||"",email:row.email||"",notes:row.notes||""};
   if(group==="vehicles"){
    const m=(db.models||[]).find(x=>String(x.id)===String(row.model_id));
    return {id,customer:lookup.customerByUuid.get(row.customer_id)||"",modelId:row.model_id||"",modelText:[row.brand,row.model].filter(Boolean).join(" "),name:row.custom_name||"",serial:row.serial_number||"",year:row.build_year==null?"":String(row.build_year),km:row.mileage==null?"":String(row.mileage),info:row.details||"",created:dateDE(row.created_at)};
   }
   if(group==="jobs")return {id,vehicleId:lookup.vehicleByUuid.get(row.vehicle_id)||"",customer:"",vehicle:"",problem:row.description||"",status:row.status||"Neu",date:dateDE(row.received_date||row.created_at),number:row.job_number||"",receivedDate:row.received_date||"",dueDate:row.promised_date||"",laborMinutes:Number(row.labor_minutes||0),laborAmount:Number(row.labor_amount||0),internalNotes:row.internal_notes||"",customerApproved:!!row.customer_approved};
   if(group==="diagnostics"){
    let details={};try{details=JSON.parse(row.result_note||"{}");}catch(e){details={note:row.result_note||""};}
    return {id,vehicleId:lookup.vehicleByUuid.get(row.vehicle_id)||"",vehicle:"",jobId:lookup.jobByUuid?.get(row.job_id)||"",code:row.code_or_reading||"",note:details.note||"",extra:details.extra||"",km:details.km||"",date:details.date||dateDE(row.created_at)};
   }
   if(group==="history")return {id,vehicleId:lookup.vehicleByUuid.get(row.vehicle_id)||"",customer:"",vehicle:"",type:row.work_type||"",work:row.work_performed||"",parts:row.parts_used||"",notes:row.notes||"",date:dateDE(row.created_at),km:""};
   if(group==="reports"){
    let details={};try{details=JSON.parse(row.information||"{}");}catch(e){details={info:row.information||""};}
    return {id,brand:row.brand,name:row.model,info:details.info||"",status:details.status||"Zu prüfen",date:details.date||dateDE(row.created_at)};
   }
   if(group==="invoices")return {id,number:row.invoice_number||"",customerId:lookup.customerByUuid.get(row.customer_id)||"",vehicleId:lookup.vehicleByUuid.get(row.vehicle_id)||"",jobId:lookup.jobByUuid?.get(row.job_id)||"",date:row.invoice_date||"",due:row.due_date||"",serviceDate:row.service_date||row.invoice_date||"",paymentTerms:row.payment_terms||"",status:row.status||"Offen",items:Array.isArray(row.items)?row.items:[],taxRate:Number(row.tax_rate||0),subtotal:Number(row.subtotal||0),tax:Number(row.tax_amount||0),total:Number(row.total||0),notes:row.notes||"",customerSnapshot:row.customer_snapshot||{},vehicleSnapshot:row.vehicle_snapshot||null,sender:row.sender||{},jobDescription:row.job_description||"",paidAt:row.paid_at||""};
   return {id};
  });
 }
 async function getDeletionRows(){
  const {data,error}=await client.from("workspace_record_deletions").select("table_name,local_id").eq("workspace_id",workspaceId);
  cloudError(error,"Laden Löschmarkierungen");return data||[];
 }
 function applyDeletionRows(rows){
  const deleted=new Map();
  (rows||[]).forEach(row=>{
   if(!tables[row.table_name])return;
   if(!deleted.has(row.table_name))deleted.set(row.table_name,new Set());
   deleted.get(row.table_name).add(String(row.local_id));
  });
  for(const [group,ids] of deleted){
   db[group]=arr(group).filter(item=>!ids.has(String(item.id)));
  }
 }
 async function publishLocalDeletions(){
  if(!lastSnapshot)return;
  const records=[];
  for(const group of Object.keys(tables)){
   const previous=lastSnapshot[group]||new Set();
   const current=new Set(arr(group).map(item=>String(item.id)));
   previous.forEach(id=>{
    if(!current.has(id))records.push({workspace_id:workspaceId,table_name:tables[group],local_id:id});
   });
  }
  if(!records.length)return;
  const {error}=await client.from("workspace_record_deletions").upsert(records,{onConflict:"workspace_id,table_name,local_id"});
  cloudError(error,"Übertragen der Löschmarkierungen");
 }
 async function downloadAll(){
  const names=Object.keys(tables);
  const [results,deletions]=await Promise.all([
   Promise.all(names.map(k=>getRows(tables[k]))),getDeletionRows()
  ]);
  const deleted=new Map();
  deletions.forEach(row=>{
   if(!deleted.has(row.table_name))deleted.set(row.table_name,new Set());
   deleted.get(row.table_name).add(String(row.local_id));
  });
  const raw={};names.forEach((k,i)=>raw[k]=results[i].filter(row=>!deleted.get(tables[k])?.has(String(row.local_id))));
  const customerByUuid=new Map(raw.customers.map(x=>[x.id,String(x.local_id||"cloud-"+x.id)]));
  const vehicleByUuid=new Map(raw.vehicles.map(x=>[x.id,String(x.local_id||"cloud-"+x.id)]));
  const jobByUuid=new Map(raw.jobs.map(x=>[x.id,String(x.local_id||"cloud-"+x.id)]));
  const lookup={customerByUuid,vehicleByUuid,jobByUuid};
  const cloud={};
  names.forEach(k=>cloud[k]=fromCloud(raw[k],k,lookup));
  Object.keys(tables).forEach(k=>{
   const ids=deleted.get(tables[k])||new Set();
   db[k]=merge(arr(k).filter(item=>!ids.has(String(item.id))),cloud[k]);
  });
  localStorage.setItem(KEY,JSON.stringify(db));
 }
 async function deleteCloudRowsFromMarkers(){
  const deletions=await getDeletionRows();
  applyDeletionRows(deletions);
  const groups=["invoices","diagnostics","jobs","history","vehicles","customers","reports"];
  for(const group of groups){
   const ids=deletions.filter(row=>row.table_name===tables[group]).map(row=>String(row.local_id));
   for(let i=0;i<ids.length;i+=100){
    const part=ids.slice(i,i+100);if(!part.length)continue;
    const {error}=await client.from(tables[group]).delete().eq("workspace_id",workspaceId).in("local_id",part);
    cloudError(error,"Löschen "+tables[group]);
   }
  }
 }
 async function syncNow(){
  if(!ready||busy)return;
  busy=true;
  try{
   await publishLocalDeletions();
   await deleteCloudRowsFromMarkers();
   await uploadAll();
   lastSnapshot=snapshot();
   localStorage.setItem(KEY,JSON.stringify(db));
   lastSyncError=null;
   say("Synchronisiert · Löschungen geräteübergreifend übernommen");
  }catch(e){lastSyncError=e.message;say("Synchronisierung fehlgeschlagen: "+e.message,true);console.error("VOLT WORX cloud sync",e);}
  finally{busy=false;if(queued&&ready){queued=false;syncNow();}}
 }
 function queueSync(){
  if(!ready)return;
  if(busy){queued=true;return;}
  Promise.resolve().then(syncNow);
 }
 const originalSave=window.saveDB;
 window.saveDB=function(){
  originalSave();
  queueSync();
 };
 async function clearGroup(group){
  if(!ready)throw new Error("Cloud ist noch nicht verbunden. Bitte kurz warten und erneut versuchen.");
  if(busy)throw new Error("Synchronisierung läuft gerade. Bitte kurz warten.");
  const old=arr(group).length;
  db[group]=[];
  originalSave();
  await syncNow();
  if(status.textContent.includes("fehlgeschlagen"))throw new Error(status.textContent.replace("Cloud · ",""));
  renderAll();
  return old;
 }
 async function clearCustomersAndRelated(){
  if(!ready)throw new Error("Cloud ist noch nicht verbunden. Bitte kurz warten und erneut versuchen.");
  if(busy)throw new Error("Synchronisierung läuft gerade. Bitte kurz warten.");
  const customerIds=new Set(arr("customers").map(x=>String(x.id)));
  const vehicleIds=new Set(arr("vehicles").filter(v=>customerIds.has(String(v.customer))).map(v=>String(v.id)));
  const counts={customers:arr("customers").length,vehicles:vehicleIds.size,jobs:0,diagnostics:0,history:0};
  counts.jobs=arr("jobs").filter(x=>vehicleIds.has(String(x.vehicleId))).length;
  counts.diagnostics=arr("diagnostics").filter(x=>vehicleIds.has(String(x.vehicleId))).length;
  counts.history=arr("history").filter(x=>vehicleIds.has(String(x.vehicleId))).length;
  db.customers=arr("customers").filter(x=>!customerIds.has(String(x.id)));
  db.vehicles=arr("vehicles").filter(x=>!vehicleIds.has(String(x.id)));
  db.jobs=arr("jobs").filter(x=>!vehicleIds.has(String(x.vehicleId)));
  db.diagnostics=arr("diagnostics").filter(x=>!vehicleIds.has(String(x.vehicleId)));
  db.history=arr("history").filter(x=>!vehicleIds.has(String(x.vehicleId)));
  originalSave();
  await syncNow();
  if(status.textContent.includes("fehlgeschlagen"))throw new Error(status.textContent.replace("Cloud · ",""));
  renderAll();
  return counts;
 }
 window.VW_CLEAR_DIAGNOSTICS=async function(){
  if(!confirm("Wirklich alle Diagnoseberichte unwiderruflich löschen?"))return;
  try{const n=await clearGroup("diagnostics");alert(n+" Diagnoseberichte wurden gelöscht und mit der Cloud synchronisiert.");}
  catch(e){alert("Löschen nicht vollständig bestätigt: "+e.message);}
 };
 window.VW_CLEAR_CUSTOMERS=async function(){
  if(!confirm("Wirklich alle Kunden und deren zugehörige Fahrzeugakten, Reparaturaufträge, Diagnosen und Serviceeinträge löschen? Der Modellkatalog bleibt erhalten."))return;
  try{const c=await clearCustomersAndRelated();alert("Gelöscht und synchronisiert: "+c.customers+" Kunden, "+c.vehicles+" Fahrzeuge, "+c.jobs+" Aufträge, "+c.diagnostics+" Diagnosen und "+c.history+" Serviceeinträge.");}
  catch(e){alert("Löschen nicht vollständig bestätigt: "+e.message);}
 };
 function installClearButtons(){
  const customers=document.getElementById("customers"),diagnostics=document.getElementById("diagnostics");
  if(customers&&!customers.querySelector("#vwClearCustomers")){
   const b=document.createElement("button");b.id="vwClearCustomers";b.className="danger";b.textContent="Alle Kunden & zugehörige Daten löschen";b.style.margin="0 0 14px";b.onclick=window.VW_CLEAR_CUSTOMERS;customers.insertBefore(b,customers.querySelector("#customerList"));
  }
  if(diagnostics&&!diagnostics.querySelector("#vwClearDiagnostics")){
   const b=document.createElement("button");b.id="vwClearDiagnostics";b.className="danger";b.textContent="Alle Diagnoseberichte löschen";b.style.margin="0 0 14px";b.onclick=window.VW_CLEAR_DIAGNOSTICS;diagnostics.insertBefore(b,diagnostics.querySelector("#diagList"));
  }
 }
 window.VW_CLEAR_CUSTOMERS_AND_RELATED=window.VW_CLEAR_CUSTOMERS;
 installClearButtons();
 const originalRemove=window.removeItem;
 if(typeof originalRemove==="function"){
  window.removeItem=function(group,id){
   const before=arr(group).length;
   if(group==="customers"){
    if(!confirm("Kunden wirklich löschen? Zugehörige Fahrzeugakten, Aufträge, Diagnosen und Serviceeinträge werden ebenfalls gelöscht."))return;
    const vehicleIds=new Set(arr("vehicles").filter(v=>String(v.customer)===String(id)).map(v=>String(v.id)));
    db.customers=arr("customers").filter(x=>String(x.id)!==String(id));
    db.vehicles=arr("vehicles").filter(x=>!vehicleIds.has(String(x.id)));
    db.jobs=arr("jobs").filter(x=>!vehicleIds.has(String(x.vehicleId)));
    db.diagnostics=arr("diagnostics").filter(x=>!vehicleIds.has(String(x.vehicleId)));
    db.history=arr("history").filter(x=>!vehicleIds.has(String(x.vehicleId)));
    originalSave();queueSync();renderAll();return;
   }
   if(group==="vehicles"){
    if(!confirm("Fahrzeugakte wirklich löschen? Zugehörige Aufträge, Diagnosen und Serviceeinträge werden ebenfalls gelöscht."))return;
    const vehicleIds=new Set([String(id)]);
    db.vehicles=arr("vehicles").filter(x=>String(x.id)!==String(id));
    db.jobs=arr("jobs").filter(x=>!vehicleIds.has(String(x.vehicleId)));
    db.diagnostics=arr("diagnostics").filter(x=>!vehicleIds.has(String(x.vehicleId)));
    db.history=arr("history").filter(x=>!vehicleIds.has(String(x.vehicleId)));
    originalSave();queueSync();renderAll();return;
   }
   return originalRemove.call(this,group,id);
  };
 }

 window.VW_CLOUD_LOGOUT=async function(){
  ready=false;queued=false;
  while(busy)await new Promise(resolve=>setTimeout(resolve,100));
  workspaceId=null;
  window.VW_PERMISSIONS={canManageWorkshopModels:false,role:"member",ready:false};
  const catalog=Array.isArray(db.models)?db.models:[];
  db={...emptyDB(),models:catalog,invoiceSettings:{}};
  renderAll();
  say("Abgemeldet · lokale Werkstattdaten ausgeblendet");
 };
 async function init(){
  try{
   const {data,error}=await client.auth.getSession();cloudError(error,"Sitzung");
   if(!data.session){say("Nicht angemeldet – lokale Speicherung aktiv");return;}
   const {data:member,error:memberError}=await client.from("workspace_members").select("workspace_id,role").eq("user_id",data.session.user.id).limit(1).maybeSingle();
   cloudError(memberError,"Werkstattzugang");
   if(!member?.workspace_id)throw new Error("Kein Werkstattbereich gefunden. Bitte einmal ab- und wieder anmelden.");
   workspaceId=member.workspace_id;
   if(typeof window.switchWorkspaceStorage==="function")window.switchWorkspaceStorage(workspaceId);
   else throw new Error("Werkstattbezogener lokaler Speicher ist nicht verfügbar. Bitte Seite aktualisieren.");
   const role=String(member.role||"member").toLowerCase();
   window.VW_PERMISSIONS={canManageWorkshopModels:["owner","admin"].includes(role),role,ready:true};
   renderModels();
   await downloadAll();
   ready=true;
   lastSnapshot=snapshot();
   await syncNow();
   renderAll();
   if(lastSyncError)say("Verbunden · Synchronisierung fehlgeschlagen: "+lastSyncError,true);
   else say("Synchronisiert · "+(window.VW_PERMISSIONS.canManageWorkshopModels?"Admin":"Mitglied")+" · "+arr("customers").length+" Kunden · "+arr("vehicles").length+" Fahrzeuge");
  }catch(e){say("Cloud nicht verfügbar: "+e.message,true);console.error("VOLT WORX cloud init",e);}
 }
 init();
})();