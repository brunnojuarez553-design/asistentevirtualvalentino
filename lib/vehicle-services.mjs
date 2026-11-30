import {knownVehicleDetails} from './valentino-voice.mjs';
const norm=s=>String(s||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
const key=s=>norm(s).replace(/[^a-z0-9]/g,'');
// This index selects information, never authorizes a repair, price or fitment.
// Model/year rules are screening candidates across import markets, not VIN evidence.
export const vehicleApplications=[
 {model:'corolla',brand:'Toyota',from:2020,litres:'2.0',codes:['M20AFKS','M20AFXS'],family:'dynamic',label:'Corolla 2.0, desde 2020; distinguir híbrido y gasolina'},
 {model:'corolla cross',brand:'Toyota',from:2022,litres:'2.0',codes:['M20AFKS','M20AFXS'],family:'dynamic',label:'Corolla Cross 2.0; confirmar año, mercado y versión'},
 {model:'rav4',brand:'Toyota',from:2019,litres:'2.5',codes:['A25AFKS','A25AFXS'],family:'dynamic',label:'RAV4 2.5, desde 2019; distinguir híbrido y gasolina'},
 {model:'camry',brand:'Toyota',from:2018,litres:'2.5',codes:['A25AFKS','A25AFXS'],family:'dynamic',label:'Camry 2.5, desde 2018; no confundir con V6'},
 {model:'prado',brand:'Toyota',litres:'4.0',codes:['1GRFE'],family:'1gr',label:'Prado 4.0 V6; confirmar generación y versión'},
 {model:'4runner',brand:'Toyota',litres:'4.0',codes:['1GRFE'],family:'1gr',label:'4Runner 4.0 V6; confirmar generación y versión'},
 {model:'fj cruiser',brand:'Toyota',litres:'4.0',codes:['1GRFE'],family:'1gr',label:'FJ Cruiser 4.0 V6; confirmar versión'},
 {model:'tacoma',brand:'Toyota',from:2016,to:2023,litres:'3.5',codes:['2GRFKS'],family:'tacoma',label:'Tacoma 3.5 V6, 2016–2023; no incluye 2.7 ni nueva 2.4 turbo'},
 {model:'swift',brand:'Suzuki',litres:'1.2',codes:['Z12E','K12D'],family:'swift',label:'Swift 1.2; confirmar generación Z12E o K12D'}
];
function profile(s){
 const n=key((s.code||s.id||'')+' '+s.name);
 if(n.includes('dynamicforce'))return n.includes('entonacion')?'dynamic-maintenance':n.includes('hybrid')||n.includes('hibrido')&&!n.includes('nohibrido')?'dynamic-hybrid':'dynamic-petrol';
 if(n.includes('1grfe'))return '1gr';
 if(n.includes('tacoma')||n.includes('2grfks'))return 'tacoma';
 if(n.includes('swift'))return 'swift';
 if(n.includes('k320'))return 'K320';
 if(n.includes('ua80e'))return 'UA80E';
 return null;
}
export function serviceVehicleGuide(s){
 const p=profile(s),family=p?.startsWith('dynamic')?'dynamic':p;
 if(['K320','UA80E'].includes(p))return {models:['Según transmisión '+p+' verificada'],note:'No se asigna por marca, modelo ni por ser automática: confirmar la transmisión instalada.'};
 if(!family)return {models:[],note:'Aplicación según evaluación del vehículo; no implica compatibilidad universal.'};
 return {models:vehicleApplications.filter(a=>a.family===family).map(a=>a.label),note:'Identificación orientativa por modelo y versión; confirmar la aplicación específica antes de cotizar o intervenir.'};
}
export function vehicleServiceContext({text,history=[],vehicle={},services=[]}){
 const f=knownVehicleDetails(text,history,vehicle),model=norm(f.model),a=vehicleApplications.find(a=>a.model===model);
 const available=services.filter(s=>s.approved===true&&s.active!==false);
 const result={vehicle:f,status:'unmapped',services:[],question:null,technicalApproval:false};
 if(!a)return result;
 if(!available.some(s=>{const p=profile(s);return p===a.family||a.family==='dynamic'&&p?.startsWith('dynamic');}))return result;
 const ask=question=>({...result,status:'needs_details',question});
 if(f.brand&&norm(f.brand)!==norm(a.brand))return {...result,status:'review',question:'¿Nos confirma la marca y versión de su vehículo?'};
 const code=key(f.engineCode).toUpperCase(),litres=(f.engine.match(/\d[.,]\d/)||[])[0]?.replace(',','.');
 if(code&&!a.codes.includes(code))return {...result,status:'different_engine',question:null};
 if(f.year&&(Number(f.year)<(a.from||1900)||Number(f.year)>(a.to||9999)))return {...result,status:'review',question:'¿Nos indica la versión o comparte los datos de la ficha técnica para revisar el servicio adecuado?'};
 if(code&&f.hybrid!==null&&(/FXS$/.test(code)!==f.hybrid)&&a.family==='dynamic')return {...result,status:'review',question:'¿Nos confirma si es híbrido o gasolina? Los datos del motor y la versión no coinciden.'};
 if(litres&&litres!==a.litres)return {...result,status:'different_engine',question:null};
 if(!f.year)return ask('¿De qué año es su '+f.model+'?');
 if(!litres&&!code)return ask('¿Qué motorización o versión tiene su '+f.model+'? Si no la conoce, puede compartir una foto de la ficha técnica.');
 if(a.family==='dynamic'&&!code&&f.hybrid===null)return ask('¿Su '+f.model+' es híbrido o únicamente a gasolina?');
 // Swift 1.2 covers multiple unrelated generations: displacement alone is insufficient.
 if(a.family==='swift'&&!code)return ask('¿Qué versión de Swift 1.2 tiene? Una foto de la ficha técnica permite distinguir su generación sin que necesite conocer el código del motor.');
 let wanted=a.family;
 if(a.family==='dynamic')wanted=(code?/FXS$/.test(code):f.hybrid)?'dynamic-hybrid':'dynamic-petrol';
 result.services=available.filter(s=>{const p=profile(s);return p===wanted||a.family==='dynamic'&&p==='dynamic-maintenance'||f.transmissionCode&&p===f.transmissionCode;}).map(s=>({id:s.id||s.code,name:s.name}));
 return {...result,status:result.services.length?(code?'identified':'candidate'):'no_approved_service',family:a.family,hybrid:a.family==='dynamic'?(code?/FXS$/.test(code):f.hybrid):f.hybrid};
}
export function vehicleGuidance(c){
 if(c.question)return c.question;
 if(c.status==='different_engine')return 'Su '+c.vehicle.model+' tiene una motorización distinta de la aplicación que tenemos relacionada para ese pack. ¿Qué servicio necesita consultar para revisar la opción adecuada?';
 if(!c.services.length)return '';
 const names=c.services.map(s=>s.name).join(' y ');
 return 'Por los datos de su '+c.vehicle.model+', podemos orientarle sobre '+names+'. La aplicación específica se verifica antes de confirmar el trabajo y el presupuesto.';
}
