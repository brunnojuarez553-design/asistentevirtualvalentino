import {randomUUID} from 'node:crypto';
const fail=(s,m)=>Object.assign(Error(m),{status:s});
const str=(v,n=200)=>String(v??'').trim().slice(0,n);
const required=(v,n=200)=>{const t=str(v,n);if(!t)throw fail(400,'Completá los campos obligatorios.');return t;};
const iso=v=>{if(!v)return null;if(typeof v!=='string'||!/T.*(?:Z|[+-]\d\d:\d\d)$/.test(v)||!Number.isFinite(Date.parse(v)))throw fail(400,'Fecha inválida.');return new Date(v).toISOString();};
const num=(v,max=2000000)=>{if(v===''||v==null)return null;const n=Number(v);if(!Number.isInteger(n)||n<0||n>max)throw fail(400,'Valor numérico inválido.');return n;};
export const operationalActions=['vehicles','vehicle-service','reminders','reminder-state','quote-followup','operations-settings'];
export function operate(d,kind,input,user,people,now=new Date().toISOString()){
 const c=d.crm;c.vehicles ||= [];c.reminders ||= [];let item;
 const contact=id=>{const p=people.find(x=>x.id===id);if(!p)throw fail(400,'Seleccioná un contacto de este negocio.');return p;};
 const vehicle=id=>{const v=c.vehicles.find(x=>x.id===id);if(!v)throw fail(404,'Vehículo inexistente en este negocio.');return v;};
 if(kind==='vehicles'){
  const old=input.id?vehicle(input.id):null;contact(input.contactId);if(c.vehicles.length>=3000&&!old)throw fail(409,'Límite de vehículos alcanzado.');
  if(old&&old.contactId!==input.contactId&&((old.history||[]).length||c.reminders.some(r=>r.vehicleId===old.id&&['pending','blocked','processing'].includes(r.status))))throw fail(409,'El vehículo tiene historial o recordatorios. Conservá su contacto asociado.');
  const year=num(input.year, new Date(now).getUTCFullYear()+2);if(year&&year<1900)throw fail(400,'Año inválido.');
  item={id:old?.id||randomUUID(),contactId:input.contactId,brand:required(input.brand,70),model:required(input.model,100),year,engine:str(input.engine,120),plate:str(input.plate,30).toUpperCase(),mileage:num(input.mileage),notes:str(input.notes,2000),history:old?.history||[],createdAt:old?.createdAt||now,updatedAt:now};
  const index=c.vehicles.findIndex(x=>x.id===item.id);if(index<0)c.vehicles.push(item);else c.vehicles[index]=item;
 }else if(kind==='vehicle-service'){
  item=vehicle(input.vehicleId);const at=iso(input.at)||now;if(Date.parse(at)>Date.parse(now)+60000)throw fail(400,'Registrá solo trabajos ya realizados.');
  const mileage=num(input.mileage),entry={id:randomUUID(),title:required(input.title,160),notes:str(input.notes,2000),at,mileage,author:user.email||'Equipo'};
  item.history=[...(item.history||[]).slice(-99),entry];if(mileage!==null)item.mileage=Math.max(item.mileage||0,mileage);item.updatedAt=now;
 }else if(kind==='quote-followup'){
  item=c.quotes?.find(q=>q.id===input.id);if(!item)throw fail(404,'Presupuesto inexistente.');
  if(input.status&&!['borrador','presentado','aceptado','rechazado'].includes(input.status))throw fail(400,'Estado inválido.');
  if(input.status)item.status=input.status;const next=iso(input.followUpAt);item.followUpAt=['aceptado','rechazado'].includes(item.status)?null:next;item.outcomeReason=str(input.outcomeReason,1000);item.updatedAt=now;
  item.followupHistory=[...(item.followupHistory||[]).slice(-49),{id:randomUUID(),at:now,text:required(input.note,1500),actor:user.email||'Equipo',status:item.status}];
 }else if(kind==='reminders'){
  const old=input.id?c.reminders.find(r=>r.id===input.id):null;if(input.id&&!old)throw fail(404,'Recordatorio inexistente.');if(old&&!['pending','blocked'].includes(old.status))throw fail(409,'Este recordatorio ya se procesó.');
  if(!old&&(!/^[0-9a-f-]{36}$/i.test(input.requestId||'')||c.reminders.some(r=>r.requestId===input.requestId)))throw fail(409,'Esta programación ya se guardó o no tiene identificador válido.');
  const p=contact(input.contactId);if(c.reminders.length>=3000&&!old)throw fail(409,'Límite de recordatorios alcanzado.');
  if(!['turno','mantenimiento','presupuesto'].includes(input.kind))throw fail(400,'Tipo de recordatorio inválido.');
  const v=input.vehicleId?vehicle(input.vehicleId):null;if(v&&v.contactId!==p.id)throw fail(400,'El vehículo pertenece a otro contacto.');
  if(input.quoteId&&!c.quotes?.some(q=>q.id===input.quoteId&&q.contactId===p.id))throw fail(400,'Presupuesto no válido para este contacto.');
  const dueAt=iso(input.dueAt);if(!dueAt||Date.parse(dueAt)<Date.parse(now)-86400000||Date.parse(dueAt)>Date.parse(now)+732*86400000)throw fail(400,'Elegí una fecha entre hoy y los próximos dos años.');
  const mode=input.mode==='whatsapp'?'whatsapp':'internal';if(mode==='whatsapp'&&!['owner','admin'].includes(user.role))throw fail(403,'Solo el responsable puede programar envíos.');
  if(mode==='whatsapp'&&p.whatsappOptOut)throw fail(409,'Este contacto no autoriza recordatorios por WhatsApp.');
  if(mode==='whatsapp'&&(input.consent!==true||!str(input.consentNote,500)||!/^\+?\d{8,15}$/.test(p.phone||'')))throw fail(400,'Registrá un teléfono internacional y la autorización del cliente.');
  const template=mode==='whatsapp'?{name:required(input.template?.name,200),language:required(input.template?.language,20),parameters:Array.isArray(input.template?.parameters)?input.template.parameters.map(x=>required(x,1000)):[]}:null;
  if(template&&(!/^[a-z0-9_]+$/.test(template.name)||!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(template.language)||template.parameters.length>10))throw fail(400,'Plantilla inválida.');
  if(mode==='whatsapp'&&input.kind==='turno'&&!input.bookingId)throw fail(400,'Seleccioná un turno confirmado para el recordatorio automático.');
  item={id:old?.id||randomUUID(),requestId:old?.requestId||input.requestId,title:required(input.title,160),kind:input.kind,mode,contactId:p.id,vehicleId:v?.id||null,bookingId:str(input.bookingId,40)||null,quoteId:input.quoteId||null,dueAt,status:'pending',template,consent:mode==='whatsapp'?{granted:true,at:now,note:str(input.consentNote,500),by:user.id}:null,recipient:mode==='whatsapp'?p.phone.replace(/^\+/,''):null,notes:str(input.notes,1500),createdAt:old?.createdAt||now,updatedAt:now};
  const index=c.reminders.findIndex(x=>x.id===item.id);if(index<0)c.reminders.push(item);else c.reminders[index]=item;
 }else if(kind==='reminder-state'){
  item=c.reminders.find(x=>x.id===input.id);if(!item)throw fail(404,'Recordatorio inexistente.');
  if(!['cancel','complete'].includes(input.action)||['processing','accepted','check_required'].includes(item.status))throw fail(409,'Revisá el resultado antes de modificar este recordatorio.');
  if(item.mode==='whatsapp'&&!['owner','admin'].includes(user.role))throw fail(403,'Solo el responsable puede cancelar un envío.');item.status=input.action==='cancel'?'cancelled':'completed';item.updatedAt=now;
 }else if(kind==='operations-settings'){
  if(!['owner','admin'].includes(user.role))throw fail(403,'Solo el responsable puede ajustar las alertas.');const minutes=Number(input.unansweredMinutes);if(![15,30,60,120,240,1440].includes(minutes))throw fail(400,'Plazo de alerta inválido.');item=c.settings={...c.settings,unansweredMinutes:minutes};
 }else throw fail(404,'Acción desconocida.');
 c.activity.unshift({id:randomUUID(),at:now,actor:user.email||'Equipo',label:({vehicles:'Ficha de vehículo actualizada','vehicle-service':'Trabajo registrado en vehículo','quote-followup':'Seguimiento de presupuesto registrado',reminders:'Recordatorio programado','reminder-state':'Recordatorio actualizado','operations-settings':'Plazo de alertas actualizado'})[kind]});c.activity=c.activity.slice(0,300);return {saved:true,id:item.id||null};
}
export const isSent=m=>['equipo','asistente'].includes(m.role)&&['aceptado_por_meta','enviado_desde_whatsapp_business','enviado_desde_instagram','sent','delivered','read','historial_whatsapp'].includes(m.delivery);
export function operationAlerts(conversations,crm,now=Date.now()){
 const minutes=crm.settings?.unansweredMinutes||30,alerts=[];
 for(const c of conversations){if(c.crm?.resolved)continue;const incoming=(c.messages||[]).filter(m=>m.role==='cliente'&&Number.isFinite(Date.parse(m.at))).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).at(-1);if(!incoming)continue;const at=Date.parse(incoming.at);if(at>now||now-at<minutes*60000)continue;if(c.messages.some(m=>isSent(m)&&Date.parse(m.at)>=at))continue;alerts.push({id:'unanswered:'+c.id+':'+incoming.id,type:'unanswered',conversationId:c.id,channel:c.channel,title:c.contact||'Consulta pendiente',detail:'Sin respuesta enviada desde '+new Date(at).toISOString(),at:incoming.at,minutes:Math.floor((now-at)/60000)});}
 for(const q of crm.quotes||[])if(q.followUpAt&&Date.parse(q.followUpAt)<=now&&!['aceptado','rechazado'].includes(q.status))alerts.push({id:'quote:'+q.id+':'+q.followUpAt,type:'quote',quoteId:q.id,title:q.number+' · '+q.title,at:q.followUpAt,detail:'Seguimiento de presupuesto vencido'});
 for(const r of crm.reminders||[])if((['pending','blocked','check_required'].includes(r.status)||r.status==='processing'&&now-Date.parse(r.claimedAt)>900000)&&Date.parse(r.dueAt)<=now)alerts.push({id:'reminder:'+r.id,type:'reminder',reminderId:r.id,title:r.title,at:r.dueAt,detail:['check_required','processing'].includes(r.status)?'Revisar resultado del envío':r.mode==='internal'?'Recordatorio del equipo pendiente':'Recordatorio por WhatsApp pendiente'});
 return alerts.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
}
export function crmReports(conversations,people,crm,days=30,now=Date.now()){
 if(![7,30,90,365].includes(Number(days)))throw fail(400,'Período inválido.');days=Number(days);const from=now-days*86400000,inside=t=>Number.isFinite(Date.parse(t))&&Date.parse(t)>=from&&Date.parse(t)<=now;
 const channelFor=p=>{const kinds=new Set((p?.conversationIds||[]).map(id=>conversations.find(c=>c.id===id)?.channel).filter(Boolean).map(k=>k.startsWith('instagram')?'instagram':k));return kinds.size===1?[...kinds][0]:'unattributed';};
 const channels=['whatsapp','instagram','unattributed'].map(key=>({key,conversations:0,incoming:0,responded:0,responseTotal:0,responseSamples:0,won:0,lost:0,acceptedQuotes:0,quoteValues:{}}));const find=k=>channels.find(c=>c.key===k)||channels[2];
 const daily=[];for(let i=days-1;i>=0;i--)daily.push({date:new Date(now-i*86400000).toISOString().slice(0,10),incoming:0});
 for(const c of conversations){const row=find(c.channel?.startsWith('instagram')?'instagram':c.channel);const messages=(c.messages||[]).filter(m=>inside(m.at));const inbound=messages.filter(m=>m.role==='cliente');if(!inbound.length)continue;row.conversations++;row.incoming+=inbound.length;
  for(const m of inbound){const day=daily.find(d=>d.date===m.at.slice(0,10));if(day)day.incoming++;}
  const first=inbound.reduce((a,b)=>Date.parse(a.at)<Date.parse(b.at)?a:b),reply=(c.messages||[]).filter(m=>isSent(m)&&Date.parse(m.at)>=Date.parse(first.at)&&Date.parse(m.at)<=now).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))[0];if(reply){row.responded++;row.responseTotal+=(Date.parse(reply.at)-Date.parse(first.at))/60000;row.responseSamples++;}
 }
 for(const d of crm.deals||[])if(inside(d.updatedAt)&&['ganado','perdido'].includes(d.stage)){const r=find(channelFor(people.find(p=>p.id===d.contactId)));r[d.stage==='ganado'?'won':'lost']++;}
 for(const q of crm.quotes||[])if(q.status==='aceptado'&&inside(q.updatedAt)){const r=find(channelFor(people.find(p=>p.id===q.contactId)));r.acceptedQuotes++;r.quoteValues[q.currency]=(r.quoteValues[q.currency]||0)+q.total;}
 return {days,from:new Date(from).toISOString(),to:new Date(now).toISOString(),channels:channels.map(r=>({...r,averageResponseMinutes:r.responseSamples?Math.round(r.responseTotal/r.responseSamples):null,conversionPercent:r.won+r.lost?Math.round(100*r.won/(r.won+r.lost)):null})),daily,definitions:'Actividad recibida en el período. Respuesta = primer mensaje aceptado por el canal tras el primero del período; no acredita lectura. Conversión = ganadas / (ganadas + perdidas), según última actualización registrada. Presupuestos aceptados no son cobros. Contactos sin un único canal conocido: sin atribuir.'};
}
