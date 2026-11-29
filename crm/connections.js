let sdkPromise=null,cancelSignup=null;
export function cancelConnections(){cancelSignup?.();cancelSignup=null;}
export async function prepareWhatsApp(api,feedback,onReady,isCurrent){
 const session=await api('whatsapp-connect/start',{});
 if(!isCurrent())return;
 if(!sdkPromise)sdkPromise=new Promise((resolve,reject)=>{if(window.FB)return resolve();const script=document.createElement('script');script.src='https://connect.facebook.net/es_LA/sdk.js';script.async=true;script.onload=resolve;script.onerror=()=>{sdkPromise=null;reject(Error('No se pudo cargar la ventana oficial de Meta.'));};document.head.append(script);});
 await sdkPromise;if(!isCurrent())return;window.FB.init({appId:session.appId,version:session.version,xfbml:false});
 feedback('Todo listo. Presioná «Continuar con Meta» para autorizar tu número.');
 onReady(()=>{cancelConnections();let code,assets,done=false;
  const cleanup=()=>{done=true;clearTimeout(timer);window.removeEventListener('message',receive);};cancelSignup=cleanup;
  const finish=async()=>{if(done||!code||!assets)return;cleanup();if(!isCurrent())return;feedback('Validando la cuenta autorizada…');try{await api('whatsapp-connect/finish',{state:session.state,code,...assets});if(!isCurrent())return;feedback('Cuenta autorizada. Ahora confirmamos la coexistencia y la recepción.');await api('whatsapp-connect/prepare',{});feedback('Recepción preparada. Actualizá el estado y coordiná una prueba con Austral.');}catch(e){feedback(e.message);}};
  function receive(event){if(!['https://www.facebook.com','https://web.facebook.com'].includes(event.origin)||!isCurrent())return;let msg;try{msg=typeof event.data==='string'?JSON.parse(event.data):event.data;}catch{return;}if(msg?.type!=='WA_EMBEDDED_SIGNUP')return;if(['FINISH','FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'].includes(msg.event)){assets={wabaId:msg.data?.waba_id,phoneId:msg.data?.phone_number_id};finish();}else if(['CANCEL','ERROR'].includes(msg.event)){cleanup();feedback('La autorización quedó incompleta. Prepará una conexión nueva.');}}
  window.addEventListener('message',receive);const timer=setTimeout(()=>{cleanup();feedback('La autorización venció. Prepará una conexión nueva.');},600000);
  try{window.FB.login(response=>{if(done||!isCurrent())return;code=response?.authResponse?.code;if(!code){cleanup();feedback('No se completó la autorización. Podés preparar una conexión nueva.');return;}finish();},{config_id:session.configId,response_type:'code',override_default_response_type:true,extras:{featureType:'whatsapp_business_app_onboarding',sessionInfoVersion:'3'}});}catch{cleanup();feedback('No se pudo abrir Meta. Permití la ventana emergente y prepará una conexión nueva.');}
 });
}
