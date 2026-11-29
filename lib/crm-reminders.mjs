import {createHash} from 'node:crypto';
const fail=(status,message)=>Object.assign(Error(message),{status});
export function simpleTemplate(t){
 if(t.status!=='APPROVED'||!['UTILITY','MARKETING'].includes(t.category)||t.parameter_format==='NAMED')return null;
 const components=t.components||[];if(components.some(c=>!['BODY','FOOTER','HEADER'].includes(c.type)||c.type==='HEADER'&&(c.format!=='TEXT'||/\{\{/.test(c.text||''))))return null;
 const body=components.find(c=>c.type==='BODY');if(!body)return null;const variables=[...new Set([...String(body.text||'').matchAll(/\{\{(\d+)\}\}/g)].map(m=>Number(m[1])))].sort((a,b)=>a-b);if(variables.some((n,i)=>n!==i+1)||variables.length>10||/\{\{[^0-9]/.test(body.text||''))return null;
 return {name:t.name,language:t.language,category:t.category,text:body.text,parameters:variables.length};
}
export async function reminderTemplates(meta,businessId){const row=await meta.integration(businessId);if(!row.config.coexistenceVerified||!row.config.receivingEnabled)throw fail(409,'Conectá y verificá WhatsApp para programar envíos.');const r=await meta.graph(row,row.config.wabaId+'/message_templates?fields=name,language,status,category,parameter_format,components&limit=100');return {row,templates:(r.data||[]).map(simpleTemplate).filter(Boolean)};}
export async function validateReminder(meta,businessId,reminder,people,calendar){
 const staff=await meta.directory.request('vm_staff?'+new URLSearchParams({select:'role',business_id:'eq.'+businessId,user_id:'eq.'+reminder.consent?.by,active:'eq.true',limit:'1'}));if(!['owner','admin'].includes(staff[0]?.role))throw fail(409,'La persona que autorizó la programación ya no administra este negocio.');
 const p=people.find(p=>p.id===reminder.contactId);if(!p||p.whatsappOptOut||p.phone?.replace(/^\+/,'')!==reminder.recipient||reminder.consent?.granted!==true)throw fail(409,'El contacto cambió o no autoriza recordatorios.');
 if(reminder.kind==='turno'){
  const booking=await calendar.reconcile({businessId,role:'owner'},reminder.bookingId);if(booking.status!=='confirmed'||Date.parse(booking.start)<=Date.now())throw fail(409,'El turno no está confirmado, fue cancelado o ya pasó.');
 }
 const {row,templates}=await reminderTemplates(meta,businessId),template=templates.find(t=>t.name===reminder.template?.name&&t.language===reminder.template?.language);if(!template||template.parameters!==reminder.template.parameters.length)throw fail(409,'La plantilla aprobada o sus datos ya no coinciden.');return {row,template};
}
export async function sendReminder(meta,businessId,reminder,validated){
 const {row,template}=validated,key='crm-reminder:'+createHash('sha256').update(businessId+':'+reminder.id).digest('hex');
 try{await meta.directory.request('vm_meta_event_receipts',{method:'POST',body:{business_id:businessId,event_key:key,payload:{operation:'crm_reminder',reminderId:reminder.id},state:'pending'}});}catch(e){throw Object.assign(fail(409,'Este envío pudo haberse solicitado. Revisá el resultado antes de repetir.'),{uncertain:true});}
 try{
  const params=reminder.template.parameters;const body={messaging_product:'whatsapp',recipient_type:'individual',to:reminder.recipient,type:'template',template:{name:template.name,language:{code:template.language},...(params.length?{components:[{type:'body',parameters:params.map(text=>({type:'text',text}))}]}:{})}};
  const result=await meta.graph(row,row.config.phoneId+'/messages',body),messageId=result.messages?.[0]?.id;if(!messageId)throw Error('Meta no confirmó el envío.');
  await meta.directory.request('vm_meta_event_receipts?'+new URLSearchParams({business_id:'eq.'+businessId,event_key:'eq.'+key}),{method:'PATCH',body:{state:'processed',payload:{operation:'crm_reminder',reminderId:reminder.id,messageId}}});return {messageId,acceptedAt:new Date().toISOString()};
 }catch(e){throw Object.assign(fail(502,'No se pudo confirmar el resultado. Revisá Meta antes de repetir.'),{uncertain:true});}
}
// The CAS callback must never contain an external send: it may be re-evaluated.
export async function processReminders({load,mutate,meta,businessId,peopleFor,calendar,now=Date.now(),limit=20}){
 const snapshot=await load(),due=(snapshot.crm?.reminders||[]).filter(r=>r.mode==='whatsapp'&&['pending','blocked'].includes(r.status)&&Date.parse(r.dueAt)<=now).slice(0,limit),result={accepted:0,blocked:0,review:0,expired:0};
 for(const initial of due){
  if(initial.quoteId&&snapshot.crm.quotes?.some(q=>q.id===initial.quoteId&&['aceptado','rechazado'].includes(q.status))){await mutate(d=>{const r=d.crm?.reminders?.find(x=>x.id===initial.id);if(r&&['pending','blocked'].includes(r.status)&&d.crm.quotes?.some(q=>q.id===r.quoteId&&['aceptado','rechazado'].includes(q.status)))r.status='cancelled';});continue;}
  if(now-Date.parse(initial.dueAt)>48*3600000){await mutate(d=>{const r=d.crm?.reminders?.find(x=>x.id===initial.id);if(r&&['pending','blocked'].includes(r.status))r.status='expired';});result.expired++;continue;}
  // Validate first, then compare-and-swap the exact revision before claiming.
  let validated;try{validated=await validateReminder(meta,businessId,initial,peopleFor(snapshot),calendar);}catch(e){await mutate(d=>{const r=d.crm?.reminders?.find(x=>x.id===initial.id);if(r&&r.updatedAt===initial.updatedAt&&['pending','blocked'].includes(r.status)){r.status='blocked';r.lastError=e.message;r.checkedAt=new Date(now).toISOString();}});result.blocked++;continue;}
  const claimed=await mutate(d=>{const r=d.crm?.reminders?.find(x=>x.id===initial.id),p=peopleFor(d).find(x=>x.id===initial.contactId);if(r?.quoteId&&d.crm.quotes?.some(q=>q.id===r.quoteId&&['aceptado','rechazado'].includes(q.status)))return false;if(!r||!['pending','blocked'].includes(r.status)||r.updatedAt!==initial.updatedAt||!p||p.whatsappOptOut||p.phone?.replace(/^\+/,'')!==r.recipient)return false;r.status='processing';r.claimedAt=new Date(now).toISOString();return true;});if(!claimed)continue;
  try{const accepted=await sendReminder(meta,businessId,initial,validated);await mutate(d=>{const r=d.crm.reminders.find(x=>x.id===initial.id);if(r?.status==='processing')Object.assign(r,{status:'accepted',...accepted,lastError:null});});result.accepted++;}
  catch(e){await mutate(d=>{const r=d.crm?.reminders?.find(x=>x.id===initial.id);if(r?.status==='processing'){r.status='check_required';r.lastError=e.message;}});result.review++;}
 }
 return result;
}
