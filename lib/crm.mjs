import {randomUUID} from 'node:crypto';
const fail=(status,message)=>Object.assign(Error(message),{status});
export const stages=['nuevo','contactado','presupuesto','turno','ganado','perdido'];
const text=(v,max=200)=>String(v??'').trim().slice(0,max);
function required(v,max=200){const s=text(v,max);if(!s)throw fail(400,'Completá los campos obligatorios.');return s;}
function date(v){if(!v)return null;const s=String(v);if(!/T.*(?:Z|[+-]\d\d:\d\d)$/.test(s)||!Number.isFinite(Date.parse(s)))throw fail(400,'Fecha inválida.');return new Date(s).toISOString();}
const isReal=c=>Boolean(c.instagramSource||c.whatsappSource)||c.simulated!==true&&(c.messages?.some(m=>['historial_whatsapp','enviado_desde_whatsapp_business'].includes(m.delivery))||c.messages?.some(m=>m.role==='cliente'&&/^wa:wamid\./.test(m.id||'')));
export function crmData(d){return d.crm||{version:1,contacts:[],deals:[],tasks:[],activity:[]};}
export function contacts(d){
 const saved=crmData(d).contacts||[],result=saved.map(c=>({...c}));
 for(const c of d.conversations||[]){
  if(!isReal(c)||result.some(x=>(x.conversationIds||[]).includes(c.id)))continue;
  result.push({id:'inbox:'+c.id,name:c.contact||'Contacto de Instagram',phone:c.channel==='whatsapp'?c.contact:'',email:'',vehicle:Object.values(c.vehicle||{}).filter(Boolean).join(' '),tags:[],notes:[],conversationIds:[c.id],createdAt:c.createdAt,source:c.channel});
 }
 return result;
}
export function crmSnapshot(d,business,services=[]){
 const crm=crmData(d),people=contacts(d);
 const conversations=(d.conversations||[]).filter(isReal).map(c=>({id:c.id,contact:c.contact,channel:c.channel,state:c.state,createdAt:c.createdAt,reason:c.reason||'',draft:c.draft||'',vehicle:c.vehicle||{},crm:c.crm||{},messages:(c.messages||[]).slice(-150).map(m=>({id:m.id,role:m.role,text:m.text,at:m.at,delivery:m.delivery||'',destination:m.destination||''})),canReply:Boolean(c.instagramSource||c.whatsappSource)&&c.state==='humano'&&!c.crm?.resolved,replySupported:Boolean(c.instagramSource||c.whatsappSource)}));
 return {business,profile:{name:d.config?.business?.name||business?.display_name||'Mi negocio',location:d.config?.business?.location||'',hours:d.config?.business?.hours||'',handoff:d.config?.business?.handoff||''},contacts:people,conversations,deals:crm.deals||[],tasks:crm.tasks||[],activity:(crm.activity||[]).slice(0,60),services:services.filter(s=>s.active!==false&&s.approved).map(s=>({code:s.code,name:s.name,description:s.public_copy||s.description||''})),updatedAt:new Date().toISOString()};
}
export function crmMutate(d,kind,input,user){
 if(!['owner','admin','agent'].includes(user?.role))throw fail(403,'No tenés permisos para modificar este negocio.');
 d.crm ||= {version:1,contacts:[],deals:[],tasks:[],activity:[]};const crm=d.crm;
 const now=new Date().toISOString();let item;
 const activity=(label)=>{crm.activity.unshift({id:randomUUID(),at:now,actor:user.email||'Equipo',label});crm.activity=crm.activity.slice(0,300);};
 if(kind==='contacts'){
  const existing=input.id?contacts(d).find(c=>c.id===input.id):null;
  if(input.id&&!existing)throw fail(404,'Contacto inexistente en este negocio.');
  if(crm.contacts.length>=3000&&!existing)throw fail(409,'El negocio alcanzó el límite de contactos.');
  item={...existing,id:existing?.id||randomUUID(),name:required(input.name,120),phone:text(input.phone,40),email:text(input.email,254),vehicle:text(input.vehicle,240),tags:typeof input.tags==='string'?input.tags.split(',').map(s=>text(s,30)).filter(Boolean).slice(0,12):existing?.tags||[],notes:existing?.notes||[],conversationIds:existing?.conversationIds||[],createdAt:existing?.createdAt||now,updatedAt:now};
  if(item.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email))throw fail(400,'Correo de contacto inválido.');
  const index=crm.contacts.findIndex(c=>c.id===item.id);if(index<0)crm.contacts.push(item);else crm.contacts[index]=item;activity('Contacto actualizado: '+item.name);
 }else if(kind==='notes'){
  const contact=contacts(d).find(c=>c.id===input.contactId);if(!contact)throw fail(404,'Contacto inexistente.');
  const index=crm.contacts.findIndex(c=>c.id===contact.id);item={...contact,notes:[...(contact.notes||[]).slice(-99),{id:randomUUID(),text:required(input.text,2000),at:now,author:user.email||'Equipo'}],updatedAt:now};if(index<0)crm.contacts.push(item);else crm.contacts[index]=item;activity('Nota interna en '+item.name);
 }else if(kind==='deals'){
  const previous=input.id?crm.deals.find(x=>x.id===input.id):null;if(input.id&&!previous)throw fail(404,'Oportunidad inexistente.');
  const contact=contacts(d).find(x=>x.id===input.contactId);if(!contact)throw fail(400,'Seleccioná un contacto del negocio.');
  if(!stages.includes(input.stage))throw fail(400,'Etapa inválida.');
  const value=Number(input.value||0);if(!Number.isFinite(value)||value<0||value>1e9)throw fail(400,'Importe inválido.');
  const currency=text(input.currency||'USD',3).toUpperCase();if(!['USD','ARS','EUR','VES','CLP'].includes(currency))throw fail(400,'Moneda inválida.');
  if(crm.deals.length>=3000&&!previous)throw fail(409,'Límite de oportunidades alcanzado.');
  item={id:previous?.id||randomUUID(),title:required(input.title,160),contactId:contact.id,stage:input.stage,value,currency,notes:text(input.notes,2000),createdAt:previous?.createdAt||now,updatedAt:now};const index=crm.deals.findIndex(x=>x.id===item.id);if(index<0)crm.deals.push(item);else crm.deals[index]=item;activity('Oportunidad: '+item.title);
 }else if(kind==='tasks'){
  const previous=input.id?crm.tasks.find(x=>x.id===input.id):null;if(input.id&&!previous)throw fail(404,'Tarea inexistente.');
  if(input.contactId&&!contacts(d).some(x=>x.id===input.contactId))throw fail(400,'Contacto inválido.');
  if(crm.tasks.length>=3000&&!previous)throw fail(409,'Límite de tareas alcanzado.');
  item={id:previous?.id||randomUUID(),title:required(input.title,200),contactId:input.contactId||null,dueAt:date(input.dueAt),done:input.done===true,createdAt:previous?.createdAt||now,updatedAt:now};const index=crm.tasks.findIndex(x=>x.id===item.id);if(index<0)crm.tasks.push(item);else crm.tasks[index]=item;activity((item.done?'Tarea completada: ':'Tarea guardada: ')+item.title);
 }else if(kind==='conversation'){
  item=(d.conversations||[]).find(c=>c.id===input.id&&isReal(c));if(!item)throw fail(404,'Conversación inexistente.');
  if(input.action==='take'){item.state='humano';item.reason='Atención a cargo del equipo.';item.crm={...item.crm,assignedTo:user.email||user.id,resolved:false};}
  else if(input.action==='release'){item.state='ia';item.reason='El equipo devolvió la conversación al asistente.';item.crm={...item.crm,assignedTo:null,resolved:false};}
  else if(input.action==='resolve'){item.state='humano';item.crm={...item.crm,resolved:true,resolvedAt:now};(d.alerts||[]).filter(a=>a.conversationId===item.id).forEach(a=>a.resolved=true);}
  else throw fail(400,'Acción inválida.');activity('Conversación actualizada: '+item.contact);
 }else if(kind==='profile'){
  if(!['owner','admin'].includes(user.role))throw fail(403,'Solo el responsable puede editar los datos del negocio.');
  d.config.business={...d.config.business,hours:text(input.hours,1200),location:text(input.location,1200),handoff:text(input.handoff,1200)};item=d.config.business;activity('Información del negocio actualizada');
 }else throw fail(404,'Acción de CRM desconocida.');
 return {saved:true,id:item.id||null};
}
export function technicalPath(path,method){
 if(!path.startsWith('/api/')||path.startsWith('/api/crm/'))return false;
 if(path.startsWith('/api/calendar/'))return false;
 if(/^\/api\/whatsapp-connect\/(status|start|finish|prepare)$/.test(path))return false;
 if(/^\/api\/instagram\/(status|connect|prepare)$/.test(path))return false;
 return true;
}
