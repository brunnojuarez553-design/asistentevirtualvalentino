import {test} from 'node:test';
import assert from 'node:assert/strict';
import {vehicleServiceContext,serviceVehicleGuide} from '../lib/vehicle-services.mjs';
import {knownVehicleDetails} from '../lib/valentino-voice.mjs';
import {respond} from '../lib/engine.mjs';
import {createProvider} from '../lib/provider.mjs';
import {crmSnapshot} from '../lib/crm.mjs';
const services=[
 ['toyota-dynamic-force','Blindaje Toyota Dynamic Force (no híbrido)'],
 ['toyota-dynamic-force-hybrid','Blindaje Toyota Dynamic Force Hybrid'],
 ['entonacion-dynamic-force','Entonación integral Toyota Dynamic Force'],
 ['entonacion-1gr-fe','Entonación integral Toyota 1GR-FE'],
 ['toyota-2gr-fks-fase1','Toyota Tacoma 2GR-FKS: restauración (fase 1)'],
 ['toyota-2gr-fks-fase2','Toyota Tacoma 2GR-FKS: reprogramación (fase 2)'],
 ['suzuki-swift-12','Pack Suzuki Swift 1.2 Z12E/K12D'],
 ['toyota-ua80e','Mantenimiento preventivo Toyota UA80E'],
 ['toyota-k320','Mantenimiento preventivo Toyota K320']
].map(([id,name])=>({id,name,approved:true,active:true,needs_technical_review:true,publicCopy:'Orientación aprobada.',prices:[]}));
const context=(text,history=[],vehicle={})=>vehicleServiceContext({text,history,vehicle,services});
const ids=c=>c.services.map(s=>s.id);
test('modelo, año y versión identifican pack sin que el cliente conozca el nombre Dynamic Force',()=>{
 const c=context('Tengo un Corolla 2022 2.0 no híbrido');
 assert.equal(c.status,'candidate');assert.ok(ids(c).includes('toyota-dynamic-force'));assert.ok(!ids(c).includes('toyota-dynamic-force-hybrid'));assert.equal(c.technicalApproval,false);
 const h=context('Toyota RAV 4 2021 2.5 híbrida');assert.ok(ids(h).includes('toyota-dynamic-force-hybrid'));assert.ok(!ids(h).includes('toyota-dynamic-force'));
});
test('no confunde Corolla híbrido 1.8 ni Camry V6 con Dynamic Force',()=>{
 for(const text of ['Corolla 2022 1.8 híbrido','Corolla 2022 2ZR-FXE','Camry 2020 3.5','Corolla Cross 2023 1.8 hybrid']){const c=context(text);assert.equal(c.status,'different_engine',text);assert.deepEqual(c.services,[]);}
});
test('pide únicamente año, motorización o variante faltantes a lo largo de la conversación',()=>{
 assert.match(context('Mi Corolla').question,/año/);
 assert.match(context('2022',[{role:'cliente',text:'Corolla'}]).question,/motorización o versión/);
 assert.match(context('2.0',[{role:'cliente',text:'Corolla 2022'}]).question,/híbrido o únicamente a gasolina/);
 const c=context('No es híbrido',[{role:'cliente',text:'Corolla 2022 2.0'}]);assert.equal(context('Gasolina',[{role:'cliente',text:'Corolla 2022 2.0'}]).vehicle.hybrid,false);assert.equal(c.question,null);assert.ok(ids(c).includes('toyota-dynamic-force'));
});
test('lee códigos sin guion; código declarado y versión contradictorios requieren verificación',()=>{
 assert.equal(context('RAV4 2022 A25A-FXS').status,'identified');
 assert.equal(context('RAV4 2022 A25AFKS híbrida').status,'review');
 assert.equal(knownVehicleDetails('Corolla M20A-FKS').hasEngine,true);
});
test('al cambiar de vehículo no arrastra híbrido, motor, transmisión ni año anteriores',()=>{
 const v=knownVehicleDetails('Ahora mi Suzuki Swift',[{role:'cliente',text:'Toyota RAV4 2021 2.5 A25AFXS híbrida P710'}]);
 assert.equal(v.hybrid,null);assert.equal(v.engineCode,'');assert.equal(v.transmissionCode,'');assert.equal(v.year,'');
 const correction=knownVehicleDetails('No, tiene 1.8',[{role:'cliente',text:'Corolla 2022 2.0 M20AFKS'}]);assert.equal(correction.engineCode,'');
});
test('Tacoma, 1GR y Swift se relacionan conservadoramente; otros motores y generaciones no se asignan',()=>{
 assert.equal(context('Tacoma 2020 3.5').services.length,2);
 assert.equal(context('Tacoma 2024 2.4').status,'review');
 assert.ok(ids(context('Prado 2012 4.0')).includes('entonacion-1gr-fe'));
 assert.equal(context('Swift 2024 1.2').status,'needs_details');
 assert.ok(ids(context('Swift 2024 Z12E')).includes('suzuki-swift-12'));
 assert.deepEqual(context('Swift 2022 K12M').services,[]);
});
test('transmisión automática nunca basta para asignar UA80E o K320',()=>{
 const rav=context('RAV4 2021 2.5 gasolina automática no híbrida');assert.ok(!ids(rav).includes('toyota-ua80e'));assert.ok(!ids(rav).includes('toyota-k320'));
 const confirmed=context('Camry 2020 2.5 no híbrido UA80E');assert.ok(ids(confirmed).includes('toyota-ua80e'));
 assert.match(serviceVehicleGuide(services.at(-1)).note,/No se asigna/);
});
test('no recomienda servicios desactivados ni no aprobados comercialmente',()=>{
 const c=vehicleServiceContext({text:'Corolla 2022 2.0 no híbrido',services:services.map(s=>({...s,approved:false}))});assert.equal(c.status,'unmapped');assert.deepEqual(c.services,[]);
});
test('motor de respuestas pregunta sin llamada IA y respaldo informa el pack correcto sin precio',async()=>{
 const cfg={business:{},services};let calls=0;
 const conversation={state:'ia',channel:'whatsapp',messages:[]};
 const r=await respond({text:'Tengo un Corolla 2022',config:cfg,conversation,provider:{draft:async()=>{calls++;return 'No';}}});assert.equal(calls,0);assert.match(r.reply,/motorización o versión/);
 const informed=await respond({text:'Cuánto cuesta para Corolla 2022 2.0 no híbrido',config:cfg,conversation});assert.match(informed.reply,/Blindaje Toyota Dynamic Force \(no híbrido\)/);assert.doesNotMatch(informed.reply,/USD|\$|Hybrid/);
 const general=await respond({text:'Corolla 2022',config:{business:{industry:'general'},services},conversation});assert.doesNotMatch(general.reply,/motorización/);
});
test('provider y CRM reciben el mismo índice; no filtra tarifas ni modifica otros negocios',async()=>{
 let prompt='';const provider=createProvider({AI_ENABLED:'true',AI_PROVIDER:'groq',GROQ_MODEL:'test',GROQ_API_KEY:'fake'},async(_,o)=>{prompt=JSON.parse(o.body).messages[0].content;return {ok:true,json:async()=>({choices:[{message:{content:'Orientación.'}}]})};});
 await provider.draft({text:'Corolla 2022 2.0 no híbrido',services,catalog:services,business:{}});assert.match(prompt,/RELACIÓN VEHÍCULO-SERVICIO/);assert.match(prompt,/candidate/);assert.match(prompt,/no es autorización técnica/);
 const d={conversations:[],config:{},crm:{contacts:[]}};
 const rows=services.map(s=>({...s,code:s.id,public_copy:s.publicCopy}));
 assert.ok(crmSnapshot(d,{slug:'valentino-motors'},rows).services[0].vehicleGuide.models.some(s=>s.includes('Corolla')));
 assert.equal(crmSnapshot(d,{slug:'otro'},rows).services[0].vehicleGuide,undefined);
});
