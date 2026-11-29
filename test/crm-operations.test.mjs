import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {crmMutate,crmSnapshot} from '../lib/crm.mjs';
import {operationAlerts,crmReports} from '../lib/crm-operations.mjs';
import {simpleTemplate,validateReminder,processReminders} from '../lib/crm-reminders.mjs';
const user={id:'owner-a',email:'owner@example.com',role:'owner'},now=Date.now(),at=ago=>new Date(now-ago*60000).toISOString();
function workspace(){return {config:{business:{}},crm:{contacts:[{id:'person-a',name:'Cliente',phone:'+584241234567',conversationIds:['c-a']}],quotes:[],deals:[],tasks:[],activity:[]},conversations:[],alerts:[]};}
const reminder=(extra={})=>({requestId:randomUUID(),title:'Mantenimiento',kind:'mantenimiento',contactId:'person-a',dueAt:new Date(now+60000).toISOString(),mode:'internal',...extra});
test('vehicle history is scoped, updates mileage monotonically and preserves existing data',()=>{
 const d=workspace();const v=crmMutate(d,'vehicles',{contactId:'person-a',brand:'Toyota',model:'Hilux',year:2020,mileage:10000},user);crmMutate(d,'vehicle-service',{vehicleId:v.id,title:'Cambio de aceite',at:at(10),mileage:11000,notes:'Trabajo realizado'},user);crmMutate(d,'vehicle-service',{vehicleId:v.id,title:'Diagnóstico previo',at:at(20),mileage:9000},user);
 assert.equal(d.crm.vehicles[0].mileage,11000);assert.equal(d.crm.vehicles[0].history.length,2);assert.equal(crmSnapshot(d,{id:'a'}).vehicles.length,1);
 assert.throws(()=>crmMutate(d,'vehicles',{id:v.id,contactId:'foreign',brand:'No',model:'No'},user),{status:400});assert.throws(()=>crmMutate(workspace(),'vehicle-service',{vehicleId:v.id,title:'No'},user),{status:404});assert.throws(()=>crmMutate(d,'vehicle-service',{vehicleId:v.id,title:'Futuro',at:new Date(now+86400000).toISOString()},user),{status:400});
});
test('quote follow-up closes pending reminders and records an explicit outcome history',()=>{
 const d=workspace();d.crm.quotes=[{id:'q-a',number:'P-0001',contactId:'person-a',status:'presentado'}];crmMutate(d,'quote-followup',{id:'q-a',note:'Se llamó al cliente',followUpAt:at(-30),outcomeReason:'Evaluando'},user);assert.ok(d.crm.quotes[0].followUpAt);crmMutate(d,'quote-followup',{id:'q-a',note:'Aceptó',status:'aceptado',outcomeReason:'Conforme',followUpAt:at(-30)},user);assert.equal(d.crm.quotes[0].followUpAt,null);assert.equal(d.crm.quotes[0].followupHistory.length,2);assert.throws(()=>crmMutate(workspace(),'quote-followup',{id:'q-a',note:'No'},user),{status:404});
});
test('unanswered alerts ignore drafts, disappear after actual sending, and exclude resolved conversations',()=>{
 const message={id:'in',role:'cliente',text:'Consulta',at:at(60)},c={id:'c-a',channel:'whatsapp',messages:[message,{id:'draft',role:'asistente',delivery:'borrador_no_enviado',at:at(59)}]};assert.equal(operationAlerts([c],{settings:{unansweredMinutes:30}},now).length,1);c.messages.push({role:'equipo',delivery:'aceptado_por_meta',at:at(50)});assert.equal(operationAlerts([c],{},now).length,0);c.messages.push({...message,id:'in2',at:at(40)});assert.equal(operationAlerts([c],{},now).length,1);c.crm={resolved:true};assert.equal(operationAlerts([c],{},now).length,0);
});
test('reminders enforce tenant ownership, consent, owner roles, opt-out, state and idempotent creation',()=>{
 const d=workspace(),input=reminder(),r=crmMutate(d,'reminders',input,user);assert.throws(()=>crmMutate(d,'reminders',input,user),{status:409});assert.throws(()=>crmMutate(d,'reminders',reminder({contactId:'foreign'}),user),{status:400});
 const wa=reminder({mode:'whatsapp',consent:true,consentNote:'Solicitado por el cliente en su consulta',template:{name:'mantenimiento',language:'es',parameters:[]}});assert.throws(()=>crmMutate(d,'reminders',wa,{...user,role:'agent'}),{status:403});assert.throws(()=>crmMutate(d,'reminders',{...wa,consent:false},user),{status:400});d.crm.contacts[0].whatsappOptOut=true;assert.throws(()=>crmMutate(d,'reminders',wa,user),{status:409});d.crm.contacts[0].whatsappOptOut=false;crmMutate(d,'reminders',wa,user);crmMutate(d,'reminder-state',{id:r.id,action:'cancel'},user);assert.equal(d.crm.reminders[0].status,'cancelled');assert.throws(()=>crmMutate(d,'reminders',{...input,id:r.id},user),{status:409});
});
test('reports use accepted responses, separate currencies and avoid claiming unattributed sales or cash receipts',()=>{
 const d=workspace();const c={id:'c-a',channel:'whatsapp',messages:[{id:'in',role:'cliente',at:at(60)},{role:'asistente',at:at(59),delivery:'borrador_no_enviado'},{role:'equipo',at:at(45),delivery:'aceptado_por_meta'}]};d.crm.quotes=[{contactId:'person-a',status:'aceptado',total:100,currency:'USD',updatedAt:at(20)},{contactId:'unknown',status:'aceptado',total:200,currency:'VES',updatedAt:at(20)}];d.crm.deals=[{contactId:'person-a',stage:'ganado',updatedAt:at(15)},{contactId:'person-a',stage:'perdido',updatedAt:at(15)}];const r=crmReports([c],d.crm.contacts,d.crm,7,now);assert.equal(r.channels[0].averageResponseMinutes,15);assert.equal(r.channels[0].conversionPercent,50);assert.deepEqual(r.channels[0].quoteValues,{USD:100});assert.deepEqual(r.channels[2].quoteValues,{VES:200});assert.equal(r.daily.length,7);assert.throws(()=>crmReports([],[],{},-1,now),{status:400});
});
const approved={name:'mantenimiento',language:'es',status:'APPROVED',category:'MARKETING',components:[{type:'BODY',text:'Hola {{1}}, tu próximo servicio es {{2}}.'}]};
function fixture({ambiguous=false,cancelled=false}={}){
 const d=workspace();const id=crmMutate(d,'reminders',reminder({mode:'whatsapp',consent:true,consentNote:'Autorizado',template:{name:'mantenimiento',language:'es',parameters:['Cliente','mantenimiento']}}),user).id;d.crm.reminders[0].dueAt=at(2);const receipts=new Set();let sends=0;
 const meta={directory:{request:async(path,options)=>{if(path.startsWith('vm_staff?'))return [{role:'owner'}];if(path==='vm_meta_event_receipts'){const key=options.body.event_key;if(receipts.has(key))throw Object.assign(Error('duplicate'),{status:409});receipts.add(key);return [options.body];}if(path.startsWith('vm_meta_event_receipts?'))return [];throw Error('Unexpected request');}},integration:async bid=>{assert.equal(bid,'a');return {business_id:'a',config:{coexistenceVerified:true,receivingEnabled:true,wabaId:'waba-a',phoneId:'phone-a'}};},graph:async(row,path,body)=>{assert.equal(row.business_id,'a');if(path.includes('message_templates'))return {data:[approved]};if(path.endsWith('/messages')){sends++;assert.equal(body.to,'584241234567');if(ambiguous)throw Error('network timeout');return {messages:[{id:'wamid.once'}]};}throw Error('Unexpected Meta request');}};
 const mutate=async fn=>fn(d),load=async()=>structuredClone(d),peopleFor=d=>d.crm.contacts,calendar={reconcile:async()=>({status:cancelled?'cancelled':'confirmed',start:new Date(now+86400000).toISOString()})};return {d,id,meta,args:{load,mutate,meta,businessId:'a',peopleFor,calendar,now},sends:()=>sends};
}
test('only approved positional simple-text templates are available for scheduled messages',()=>{
 assert.equal(simpleTemplate(approved).parameters,2);for(const t of [{...approved,status:'PENDING'},{...approved,parameter_format:'NAMED'},{...approved,components:[{type:'BODY',text:'{{2}}'}]},{...approved,components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:'Hola'}]},{...approved,category:'AUTHENTICATION'}])assert.equal(simpleTemplate(t),null);
});
test('concurrent reminder processors claim once and never repeat Meta-accepted sends',async()=>{
 const f=fixture();await Promise.all([processReminders(f.args),processReminders(f.args)]);assert.equal(f.sends(),1);assert.equal(f.d.crm.reminders[0].status,'accepted');await processReminders(f.args);assert.equal(f.sends(),1);
});
test('ambiguous reminder sending is retained for review and never retried automatically',async()=>{
 const f=fixture({ambiguous:true});await processReminders(f.args);assert.equal(f.d.crm.reminders[0].status,'check_required');await processReminders(f.args);assert.equal(f.sends(),1);
});
test('changed contact consent, cancelled appointments, stale reminders and closed quotes prevent sends',async()=>{
 const f=fixture();f.d.crm.contacts[0].whatsappOptOut=true;await processReminders(f.args);assert.equal(f.sends(),0);assert.equal(f.d.crm.reminders[0].status,'blocked');
 const g=fixture({cancelled:true});g.d.crm.reminders[0].kind='turno';g.d.crm.reminders[0].bookingId='b';await processReminders(g.args);assert.equal(g.sends(),0);
 const h=fixture();h.d.crm.reminders[0].dueAt=new Date(now-49*3600000).toISOString();await processReminders(h.args);assert.equal(h.sends(),0);assert.equal(h.d.crm.reminders[0].status,'expired');
 const q=fixture();q.d.crm.reminders[0].quoteId='closed';q.d.crm.quotes=[{id:'closed',status:'aceptado'}];await processReminders(q.args);assert.equal(q.sends(),0);assert.equal(q.d.crm.reminders[0].status,'cancelled');
});
