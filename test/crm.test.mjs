import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {request} from 'node:http';
import {crmSnapshot,crmMutate,technicalPath} from '../lib/crm.mjs';
import {createApp} from '../server.mjs';
const user={id:'operator-a',email:'operator@example.com',role:'owner'};
const workspace=()=>({config:{business:{name:'Empresa A',hours:'9 a 18'},tone:{style:'private prompt'},instagramCommentAutomation:{enabled:true}},conversations:[{id:'real-ig',contact:'customer-ig',channel:'instagram',state:'revision',createdAt:new Date().toISOString(),instagramSource:{accountId:'secret-account',recipientId:'secret-recipient'},messages:[{id:'ig:real',role:'cliente',text:'Información del servicio',at:new Date().toISOString()}]},{id:'fake-wa',contact:'Prueba',channel:'whatsapp',state:'ia',messages:[{id:randomUUID(),role:'cliente',text:'Simulación'}]}],alerts:[],audit:[],events:[]});
test('CRM contains only verified conversations and never returns technical credentials or prompts',()=>{
 const d=workspace(),result=crmSnapshot(d,{id:'a',display_name:'Empresa A'},[{name:'Servicio aprobado',approved:true,public_copy:'Texto comercial',active:true},{name:'Privado',approved:false}]);
 assert.equal(result.conversations.length,1);assert.equal(result.contacts.length,1);assert.equal(result.services.length,1);
 assert.doesNotMatch(JSON.stringify(result),/secret-account|secret-recipient|private prompt|instagramCommentAutomation|fake-wa/);
});
test('CRM persists contacts, notes, opportunities and tasks without replacing unrelated workspace data',()=>{
 const d=workspace();const contact=crmMutate(d,'contacts',{name:'Juan',email:'juan@example.com',tags:'Toyota, diagnóstico'},user);
 crmMutate(d,'notes',{contactId:contact.id,text:'<script>alert(1)</script>'},user);
 const deal=crmMutate(d,'deals',{title:'Diagnóstico',contactId:contact.id,stage:'presupuesto',value:100,currency:'USD'},user);
 crmMutate(d,'deals',{...d.crm.deals[0],stage:'ganado'},user);
 const task=crmMutate(d,'tasks',{title:'Enviar presupuesto',contactId:contact.id,dueAt:new Date(Date.now()+3600000).toISOString()},user);
 crmMutate(d,'tasks',{...d.crm.tasks[0],done:true},user);
 assert.ok(deal.id&&task.id);assert.equal(d.crm.contacts[0].notes[0].text,'<script>alert(1)</script>');assert.equal(d.crm.tasks[0].done,true);assert.equal(d.crm.deals[0].stage,'ganado');assert.equal(d.config.tone.style,'private prompt');assert.equal(d.conversations.length,2);
});
test('CRM refuses foreign references, invalid values and unauthorized business profile changes',()=>{
 const d=workspace();assert.throws(()=>crmMutate(d,'contacts',{id:'foreign',name:'No'},user),{status:404});
 assert.throws(()=>crmMutate(d,'notes',{contactId:'foreign',text:'No'},user),{status:404});
 assert.throws(()=>crmMutate(d,'deals',{title:'No',contactId:'foreign',stage:'nuevo'},user),{status:400});
 assert.throws(()=>crmMutate(d,'tasks',{title:'No',dueAt:'2026-11-29T10:30'},user),{status:400});
 assert.throws(()=>crmMutate(d,'profile',{hours:'Changed'},{...user,role:'agent'}),{status:403});
 assert.throws(()=>crmMutate(d,'contacts',{name:'No'},{...user,role:'viewer'}),{status:403});
 assert.throws(()=>crmMutate(d,'conversation',{id:'fake-wa',action:'take'},user),{status:404});
 assert.throws(()=>crmMutate(d,'conversation',{id:'foreign',action:'take'},user),{status:404});
});
test('taking, releasing and resolving are scoped to one real conversation',()=>{
 const d=workspace();crmMutate(d,'conversation',{id:'real-ig',action:'take'},user);assert.equal(d.conversations[0].state,'humano');assert.equal(d.conversations[0].crm.assignedTo,user.email);
 crmMutate(d,'conversation',{id:'real-ig',action:'release'},user);assert.equal(d.conversations[0].state,'ia');
 crmMutate(d,'conversation',{id:'real-ig',action:'resolve'},user);assert.equal(d.conversations[0].state,'humano');assert.equal(d.conversations[0].crm.resolved,true);assert.equal(d.conversations[1].state,'ia');
});
test('technical panel policy protects configuration and simulations while allowing tenant operations',()=>{
 for(const path of ['/api/config','/api/simulate','/api/meta-review/send','/api/instagram/comment-automation','/api/services','/api/workspace','/api/instagram/reply'])assert.equal(technicalPath(path,'POST'),true,path);
 for(const path of ['/api/crm/workspace','/api/crm/reply','/api/whatsapp-connect/status','/api/instagram/connect','/api/calendar/book'])assert.equal(technicalPath(path,'POST'),false,path);
});
const bid='11111111-1111-4111-8111-111111111111';
test('CRM HTTP routes enforce authentication, tenant selection, persistence and production admin boundary',async t=>{
 const originalFetch=globalThis.fetch;let saved=workspace();
 globalThis.fetch=async(url)=>{if(String(url).includes('/auth/v1/user'))return Response.json({id:user.id,email:user.email,email_confirmed_at:new Date().toISOString()});if(String(url).includes('/rest/v1/vm_staff?'))return Response.json([{business_id:bid,role:'owner',active:true,business:{id:bid,slug:'company-a',display_name:'Empresa A',timezone:'America/Argentina/Buenos_Aires'}}]);throw Error('Unexpected external call');};
 t.after(()=>{globalThis.fetch=originalFetch;});
 const store={load:async()=>structuredClone(saved),save:async d=>{saved=structuredClone(d);}};
 const directory={platformAdmin:async()=>false,context:business=>({business,store,catalog:{list:async()=>[]}}),request:async()=>[]};
 const app=await createApp({NODE_ENV:'production',AUTH_MODE:'supabase',STORAGE:'supabase',SUPABASE_URL:'https://test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'public',SUPABASE_SERVICE_ROLE_KEY:'secret'},store,{tenantDirectory:directory});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>app.close(r)));const base='http://127.0.0.1:'+app.address().port;
 const fetch=originalFetch,headers={Authorization:'Bearer test-user-token-long-enough','Content-Type':'application/json','X-Business-Id':bid};
 let r=await fetch(base+'/crm');assert.equal(r.status,200);const html=await r.text();assert.match(html,/Austral CRM/);assert.doesNotMatch(html,/Simular mensaje|GROQ_API_KEY/);
 const hostPage=await new Promise((resolve,reject)=>{request(base+'/',{headers:{host:'crm.australwebstudio.com'}},response=>{let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>resolve({status:response.statusCode,text}));}).on('error',reject).end();});assert.equal(hostPage.status,200);assert.match(hostPage.text,/Austral CRM/);
 r=await fetch(base+'/api/crm/workspace');assert.equal(r.status,401);
 r=await fetch(base+'/api/cron/crm-reminders');assert.equal(r.status,401);
 r=await fetch(base+'/api/cron/crm-reminders',{headers:{Authorization:'Bearer wrong'}});assert.equal(r.status,401);
 r=await fetch(base+'/api/crm/contacts',{method:'POST',headers:{...headers,Origin:'https://another.example'},body:JSON.stringify({name:'Rejected'})});assert.equal(r.status,403);
 r=await fetch(base+'/api/crm/workspace',{headers:{...headers,'X-Business-Id':'22222222-2222-4222-8222-222222222222'}});assert.equal(r.status,403);
 r=await fetch(base+'/api/crm/contacts',{method:'POST',headers,body:JSON.stringify({name:'Cliente persistido'})});assert.equal(r.status,200);
 r=await fetch(base+'/api/crm/workspace',{headers});assert.equal(r.status,200);const result=await r.json();assert.ok(result.contacts.some(c=>c.name==='Cliente persistido'));
 r=await fetch(base+'/api/config',{method:'POST',headers,body:'{}'});assert.equal(r.status,403);assert.equal((await r.json()).crm,true);
 r=await fetch(base+'/api/crm/reply',{method:'POST',headers,body:JSON.stringify({id:'foreign',text:'No'})});assert.equal(r.status,409);
});

test('CRM tenant identity belongs only to verified Valentino business, never a matching display name',async()=>{
 const {crmBrand}=await import('../lib/crm.mjs');
 assert.equal(crmBrand({id:'7e06ba8f-2df5-41c1-8d6c-8fe471b3b6e4'}).key,'valentino');
 assert.equal(crmBrand({slug:'valentino-motors'}).key,'valentino');
 for(const b of [{id:'another',display_name:'Valentino Motors'},{slug:'australwebstudio'},null])assert.equal(crmBrand(b).key,'austral');
});
test('CRM quote line totals are calculated on the server and records remain tenant scoped',()=>{
 const d=workspace(),contact=crmMutate(d,'contacts',{name:'Cliente'},user);
 const input={title:'Diagnóstico',contactId:contact.id,status:'borrador',currency:'USD',lines:[{description:'Servicio',quantity:3,unitPrice:0.1}],total:999999};
 const result=crmMutate(d,'quotes',input,user),q=d.crm.quotes[0];assert.equal(q.total,0.3);assert.equal(q.number,'P-0001');assert.equal(q.lines[0].total,0.3);
 crmMutate(d,'quotes',{...input,id:result.id,status:'aceptado',lines:[{description:'Servicio completo',quantity:2,unitPrice:50.25}]},user);assert.equal(d.crm.quotes[0].number,'P-0001');assert.equal(d.crm.quotes[0].total,100.5);assert.equal(d.crm.quotes.length,1);
 const other=workspace();assert.throws(()=>crmMutate(other,'quotes',{...input,id:result.id},user),{status:404});
 for(const bad of [{contactId:'foreign'},{status:'sent'},{currency:'BAD'},{lines:[]},{lines:[{description:'No',quantity:-1,unitPrice:10}]},{lines:[{description:'No',quantity:1,unitPrice:Infinity}]},{validUntil:'not-a-date'}])assert.throws(()=>crmMutate(d,'quotes',{...input,...bad},user));
 assert.equal(d.crm.quotes.length,1);assert.equal(d.config.tone.style,'private prompt');
 assert.equal(crmSnapshot(d,{id:'a'}).quotes[0].total,100.5);
});
test('saved replies and conversation priorities persist without altering automation state',()=>{
 const d=workspace();const t=crmMutate(d,'templates',{title:'Solicitud de datos',text:'Indicanos marca, modelo, año y motor.'},user);
 crmMutate(d,'templates',{id:t.id,title:'Datos del vehículo',text:'Texto actualizado'},user);assert.equal(d.crm.templates.length,1);assert.equal(d.crm.templates[0].text,'Texto actualizado');
 crmMutate(d,'conversation',{id:'real-ig',action:'priority',priority:'alta'},user);crmMutate(d,'conversation',{id:'real-ig',action:'pin',pinned:true},user);
 assert.equal(d.conversations[0].state,'revision');assert.equal(d.conversations[0].crm.priority,'alta');assert.equal(d.conversations[0].crm.pinned,true);
 assert.throws(()=>crmMutate(d,'conversation',{id:'real-ig',action:'priority',priority:'urgent'},user),{status:400});
 assert.throws(()=>crmMutate(d,'templates',{id:'foreign',title:'No',text:'No'},user),{status:404});
 const snapshot=crmSnapshot(d,{id:'a'});assert.equal(snapshot.templates.length,1);assert.equal(snapshot.conversations[0].crm.pinned,true);assert.equal(d.config.instagramCommentAutomation.enabled,true);
});
