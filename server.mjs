import {crmReports} from './lib/crm-operations.mjs';
import {reminderTemplates,validateReminder,processReminders} from './lib/crm-reminders.mjs';
import {crmSnapshot,crmMutate,technicalPath,contacts as crmContacts} from './lib/crm.mjs';
import {InstagramComments,commentAutomation,commentPlan,defaultCommentAutomation} from './lib/instagram-comments.mjs';
import {MetaChannel} from './lib/meta-channel.mjs';
import {Instagram,instagramCookie,selectInstagramEvent} from './lib/instagram.mjs';
import {MetaOnboarding} from './lib/meta-onboarding.mjs';
import http from 'node:http';
import {AsyncLocalStorage} from 'node:async_hooks';
import {TenantDirectory,businessDefaults} from './lib/tenants.mjs';
import {GoogleCalendar,googleCookie} from './lib/google-calendar.mjs';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {respond} from './lib/engine.mjs';
import {knownVehicleDetails} from './lib/valentino-voice.mjs';
import {same,signature,metaEvents} from './lib/security.mjs';
import {Store} from './lib/store.mjs';
import {NormalizedInbox} from './lib/normalized-inbox.mjs';
import {NormalizedWriter} from './lib/normalized-writer.mjs';
import {analyzeMetaMedia} from './lib/media-analysis.mjs';
import {reconcileNormalized} from './lib/normalized-reconcile.mjs';
import {createProvider} from './lib/provider.mjs';
import {SupabaseCatalog,validateService,fromEngineService,toEngineService} from './lib/catalog.mjs';
import {PanelAuth} from './lib/panel-auth.mjs';
import {readBody,requireRawWebhook} from './lib/http-body.mjs';
import {MetaReview} from './lib/meta-review.mjs';

export async function createApp(env=process.env, store=new Store(env.STORAGE==='supabase'?{url:env.SUPABASE_URL,key:env.SUPABASE_SERVICE_ROLE_KEY}:{}),{metaReviewFetcher,tenantDirectory,storeFactory,googleFetcher,metaChannelFetcher,backgroundTask}={}) {
  if(env.STORAGE==='supabase' && (!env.SUPABASE_URL?.startsWith('https://')||!env.SUPABASE_SERVICE_ROLE_KEY))throw Error('Supabase configuration missing');
  const authMode=env.AUTH_MODE || (env.NODE_ENV==='production'?'supabase':'token');
  if(env.NODE_ENV==='production' && (authMode!=='supabase'||env.STORAGE!=='supabase'))throw Error('Production requires Supabase Auth and Supabase storage');
  const panelAuth=authMode==='supabase'?
    new PanelAuth({url:env.SUPABASE_URL,publishableKey:env.SUPABASE_PUBLISHABLE_KEY,secretKey:env.SUPABASE_SERVICE_ROLE_KEY}):null;
  const defaults=JSON.parse(await readFile(new URL('./config/default.json',import.meta.url),'utf8'));
  const provider=createProvider(env);
  const metaReview=new MetaReview(env,{fetcher:metaReviewFetcher});
  const baseNormalizedWriter=env.NORMALIZED_WRITE_ENABLED==='true'?new NormalizedWriter({url:env.SUPABASE_URL,key:env.SUPABASE_SERVICE_ROLE_KEY,businessId:env.VM_BUSINESS_ID}):null;
  const baseNormalizedInbox=env.NORMALIZED_INBOX_ENABLED==='true'?new NormalizedInbox({url:env.SUPABASE_URL,key:env.SUPABASE_SERVICE_ROLE_KEY,businessId:env.VM_BUSINESS_ID}):null;
  const loginAttempts=new Map();
  const baseCatalog=env.STORAGE==='supabase' ? new SupabaseCatalog({url:env.SUPABASE_URL,key:env.SUPABASE_SERVICE_ROLE_KEY}) : null;
  const directory=tenantDirectory||(env.STORAGE==='supabase'?new TenantDirectory(env):null);
  const googleCalendar=new GoogleCalendar(env,directory,{fetcher:googleFetcher});
  const metaOnboarding=new MetaOnboarding(env,directory);
  const metaChannel=new MetaChannel(env,directory,metaChannelFetcher);
  const instagram=new Instagram(env,directory,metaChannelFetcher);
  const instagramComments=new InstagramComments(instagram);
  const requestScope=new AsyncLocalStorage();
  const scope=()=>requestScope.getStore()||{};
  const activeStore=()=>scope().store||store;
  const getCatalog=()=>scope().catalog??baseCatalog;
  const getDefaults=()=>businessDefaults(scope().business,defaults);
  const getWriter=()=>scope().writer??baseNormalizedWriter;
  const getInbox=()=>scope().inbox??baseNormalizedInbox;
  const queues=new Map();
  const queueKey=()=>scope().business?.id||'local';
  const currentQueue=()=>queues.get(queueKey())||Promise.resolve();
  const selectBusiness=business=>{
    const context=directory.context(business);
    if(storeFactory)context.store=storeFactory(business);
    if(env.NORMALIZED_WRITE_ENABLED==='true')context.writer=new NormalizedWriter({url:env.SUPABASE_URL,key:env.SUPABASE_SERVICE_ROLE_KEY,businessId:business.id});
    if(env.NORMALIZED_INBOX_ENABLED==='true')context.inbox=new NormalizedInbox({url:env.SUPABASE_URL,key:env.SUPABASE_SERVICE_ROLE_KEY,businessId:business.id});
    Object.assign(scope(),context);
  };
  // CAS prevents two Vercel instances from overwriting each other's workspace updates.
  // Retries re-evaluate the mutation against the latest snapshot, including duplicate-event checks.
  const mutate=fn=>{
    const key=queueKey();
    const next=currentQueue().then(async()=>{
      for(let attempt=0;attempt<5;attempt++){
        const snapshot=typeof activeStore().loadSnapshot==='function'?await activeStore().loadSnapshot():{data:await activeStore().load(),version:null};
        const data=snapshot.data;
        data.config ||= getDefaults();
        const result=await fn(data);
        const saved=typeof activeStore().saveConditional==='function'
          ?await activeStore().saveConditional(data,snapshot.version)
          :(await activeStore().save(data),true);
        if(saved){
          // Mirror only after the authoritative workspace commit. Failures are visible,
          // never falsely treated as successful; replay is idempotent by message UUID.
          if(getWriter()){try{await reconcileNormalized(getWriter(),data.conversations||[]);}catch(error){console.error('Normalized sync pending:',error.message);}}
          return result;
        }
      }
      throw Object.assign(Error('Workspace busy; retry the request'),{status:409});
    });
    queues.set(key,next.catch(()=>{}));
    next.finally(()=>{if(queues.get(key)===settled)queues.delete(key);}).catch(()=>{});
    const settled=queues.get(key);
    return next;
  };
  const audit=(d,action,id)=>d.audit.push({id:randomUUID(),at:new Date().toISOString(),action,conversationId:id});
  // Un único catálogo de origen: tablas vm_services en Supabase o workspace local en pruebas.
  const serviceRows=async d=>getCatalog()?await getCatalog().list():(d.config?.services||getDefaults().services).map(fromEngineService);
  const engineConfig=async d=>({...d.config,services:getCatalog()?await getCatalog().listForEngine():(await serviceRows(d)).map(toEngineService)});
  const localServiceSave=async (d,body)=>{
    d.config ||= getDefaults();
    d.config.services ||= [];
    const list=d.config.services;
    const previous=body.id?list.find(x=>x.id===body.id):null;
    if(body.id&&!previous)throw Object.assign(Error('No se encontró el servicio'),{status:404});
    const parsed=validateService(body,previous?{code:previous.id}:{});
    if(!previous&&list.some(x=>x.id===parsed.code))throw Object.assign(Error('Código de servicio duplicado'),{status:409});
    const record=fromEngineService({...toEngineService({...parsed,id:parsed.code}),...parsed,id:parsed.code});
    // Conservamos price rules sólo si existen y el negocio no está modificando precios especiales.
    const next={...parsed,id:parsed.code,referencePriceUsd:parsed.reference_price_usd,
      referenceCurrency:'USD',referenceOnly:true,prices:previous?.prices||[],approved:parsed.approved,
      publicCopy:parsed.public_copy,warranty:parsed.warranty_terms,imageUrl:parsed.image_url};
    if(previous)list.splice(list.indexOf(previous),1,next);else list.push(next);
    audit(d,previous?'servicio_editado':'servicio_creado');
    return {...record,...parsed,id:parsed.code};
  };
  async function incoming(d,{id=randomUUID(),contact='Cliente de prueba',text,channel='simulador',conversationId,vehicle,serviceId,mediaType,mediaId,outboundHuman=false,historical=false,at,instagramSelection,threadKey}) {
    if(d.events.includes(id))return {duplicate:true};
    let c=conversationId ? d.conversations.find(c=>c.id===conversationId) : d.conversations.find(c=>c.channel===channel&&(threadKey?c.threadKey===threadKey:c.contact===contact));
    if(conversationId&&!c)throw Object.assign(Error('Conversación inexistente'),{status:404});
    if(!c){c={id:randomUUID(),contact,channel,state:'ia',messages:[],createdAt:new Date().toISOString(),...(threadKey?{threadKey}: {})};d.conversations.unshift(c);}
    if(historical){
      c.messages.push({id,role:outboundHuman?'equipo':'cliente',text,at:at||new Date().toISOString(),delivery:'historial_whatsapp'});
      c.messages.sort((a,b)=>a.at.localeCompare(b.at));c.state='humano';c.draft=null;
      d.events.push(id);return c;
    }
    if(outboundHuman){
      c.messages.push({id,role:'equipo',text,at:new Date().toISOString(),delivery:channel==='instagram'?'enviado_desde_instagram':'enviado_desde_whatsapp_business'});
      c.state='humano';c.draft=null;c.reason='El equipo respondió desde '+(channel==='instagram'?'Instagram':'WhatsApp Business')+'. IA pausada hasta reactivación manual.';
      if(!d.alerts.some(a=>a.conversationId===c.id&&!a.resolved))d.alerts.unshift({id:randomUUID(),conversationId:c.id,text:c.reason,at:new Date().toISOString(),resolved:false});
      d.events.push(id);audit(d,'intervencion_whatsapp_business',c.id);return c;
    }
    const detected=knownVehicleDetails(text,c.messages||[],vehicle||c.vehicle||{});
    c.vehicle={make:detected.brand,model:detected.model,year:detected.year,engine:detected.engine,engineCode:detected.engineCode,transmissionCode:detected.transmissionCode,hybrid:detected.hybrid};
    let mediaAnalysis=null;
    if(mediaType && mediaId && ['audio','image'].includes(mediaType) && env.MEDIA_ANALYSIS_ENABLED==='true' && (!scope().business||scope().business.slug==='valentino-motors')){
      try{mediaAnalysis=await analyzeMetaMedia({mediaId,type:mediaType,token:env.META_ACCESS_TOKEN,groqKey:env.GROQ_API_KEY,visionKey:env.OPENAI_API_KEY,visionModel:env.VISION_MODEL});}
      catch(error){console.error('Media review fallback:',error.code||'processing_error');}
    }
    c.messages.push({id,role:'cliente',text:mediaAnalysis?.text||text,at:new Date().toISOString(),...(mediaType?{mediaType}: {}),...(mediaAnalysis?{mediaAnalysisKind:mediaAnalysis.kind}: {})});
    if(c.instagramPolicySkipped&&instagramSelection?.selected&&c.state==='revision')c.state='ia';
    c.instagramPolicySkipped=instagramSelection?.selected===false&&!instagramSelection.handoff;
    const result=c.state==='humano' ? {state:'humano',reply:null,reason:'Atención pausada para intervención del equipo.'} : instagramSelection?.selected===false
      ?{state:instagramSelection.handoff?'humano':'revision',reply:null,reason:instagramSelection.reason} : mediaType
      ?{state:'revision',reply:null,reason:mediaAnalysis?'Archivo ('+mediaType+') interpretado automáticamente; revisión humana obligatoria.':'El cliente envió un archivo ('+mediaType+'). Revisión humana requerida; no se interpretó el contenido.'}
      :await respond({text,conversation:c,config:await engineConfig(d),vehicle:c.vehicle,serviceId,provider});
    c.state=result.state;c.draft=result.draft??null;c.reason=c.reason && result.reason==='Atención pausada para intervención del equipo.' ? c.reason : (result.reason||c.reason||null);
    if(result.reply)c.messages.push({id:randomUUID(),role:'asistente',text:result.reply,at:new Date().toISOString(),delivery:channel==='simulador'?'simulada':'borrador_no_enviado'});
    if(c.state!=='ia' && !d.alerts.some(a=>a.conversationId===c.id&&!a.resolved))d.alerts.unshift({id:randomUUID(),conversationId:c.id,text:c.reason||'Nueva consulta pendiente',at:new Date().toISOString(),resolved:false});
    d.events.push(id);audit(d,'mensaje_recibido',c.id);return c;
  }
  const processInstagramComments=async(businessId,commentEvents)=>{
    const result=await mutate(async d=>{
            const services=await serviceRows(d);
            const automation=d.config.instagramCommentAutomation||defaultCommentAutomation();
            for(const event of commentEvents){
              const plan=event.channel==='instagram_comentario'?commentPlan(event,automation,services):null;
              const selection=plan?.matched?{selected:false,reason:'Consulta asociada a '+plan.serviceName+'.'}:{selected:false,reason:'Comentario recibido; sin regla automática coincidente.'};
              const c=await incoming(d,{...event,...(selection?{instagramSelection:selection}:{})});
              if(!c.duplicate&&['instagram','instagram_comentario'].includes(event.channel)&&!event.outboundHuman){
                c.instagramSource={accountId:event.externalAccountId,inboundId:event.id,recipientId:String(event.contact),commentId:event.threadKey?.replace(/^ig-comment:/,''),mediaId:event.mediaId||null,at:event.at||null};
                if(plan?.matched&&c.state!=='humano')c.draft=plan.privateText;
              }
            }
            return {automation,services};
          });
          // External sends MUST stay outside mutate: CAS retries may execute the callback again.
          for(const event of commentEvents){
            const snapshot=await activeStore().load(),c=snapshot.conversations.find(c=>c.threadKey===event.threadKey&&c.channel===event.channel);
            const currentAutomation=snapshot.config?.instagramCommentAutomation||defaultCommentAutomation();
            const outcome=await instagramComments.run(businessId,event,currentAutomation,await serviceRows(snapshot),{human:!c||c.state==='humano'});
            await mutate(d=>{const conversation=d.conversations.find(x=>x.id===c?.id);if(!conversation)return;
              conversation.commentAutomation={status:outcome.status,serviceCode:outcome.serviceCode||null,metaCode:outcome.metaCode||null};
              for(const message of outcome.messages||[])if(!conversation.messages.some(m=>m.id===message.id))conversation.messages.push({...message,role:'asistente'});
              if(outcome.status==='accepted'){conversation.draft=null;conversation.state='revision';conversation.reason='Privado y aviso público aceptados por Meta. La continuación requiere respuesta del cliente.';}
              if(outcome.status==='review'){conversation.state='revision';conversation.reason=outcome.reason;if(!d.alerts.some(a=>a.conversationId===conversation.id&&!a.resolved))d.alerts.unshift({id:randomUUID(),conversationId:conversation.id,text:outcome.reason,at:new Date().toISOString(),resolved:false});}
              audit(d,'comentario_instagram_'+outcome.status,conversation.id);
            });
            await instagramComments.finish(businessId,event,outcome);
          }
  };
  const handler=async(req,res)=>{
    const url=new URL(req.url,'http://localhost');
    const crmHost=String(req.headers.host||'').split(':')[0]==='crm.australwebstudio.com';
    const crmReturn=String(req.headers.cookie||'').split(';').some(v=>v.trim()==='__Host-aws-crm-return=1');
    const crmReturnCookie='__Host-aws-crm-return=1; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600';
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; img-src 'self' https: data:; frame-ancestors 'none'; base-uri 'none'");
    if((url.pathname==='/dashboard'||url.pathname==='/crm'||crmHost)&&metaOnboarding.configured()){
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://connect.facebook.net; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self' https://www.facebook.com https://graph.facebook.com; frame-src https://www.facebook.com; img-src 'self' https: data:; frame-ancestors 'none'; base-uri 'none'");
    }
    const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
    try {
      if(url.pathname==='/api/cron/crm-reminders'){
        if(req.method!=='GET'||!env.CRON_SECRET||!same(req.headers.authorization,'Bearer '+env.CRON_SECRET))return send(401,{error:'No autorizado'});
        if(!directory)return send(503,{error:'Almacenamiento no disponible'});
        const started=Date.now(),businesses=await directory.request('vm_businesses?select=id,slug,display_name,timezone&order=id&limit=100'),summary={businesses:0,accepted:0,blocked:0,review:0,expired:0,failed:0,limited:businesses.length===100};
        for(const b of businesses){if(Date.now()-started>240000){summary.limited=true;break;}await requestScope.run({},async()=>{selectBusiness(b);try{const out=await processReminders({load:()=>activeStore().load(),mutate,meta:metaChannel,businessId:b.id,peopleFor:crmContacts,calendar:googleCalendar});for(const k of ['accepted','blocked','review','expired'])summary[k]+=out[k];summary.businesses++;}catch{summary.failed++;}});}
        return send(200,summary);
      }
      if(url.pathname==='/health')return send(200,{ok:true,mode:'simulation',outbound:false});
      if(url.pathname==='/auth/mode' && req.method==='GET')return send(200,{mode:authMode});
      if(url.pathname==='/auth/login' && req.method==='POST'){
        if(!panelAuth)return send(404,{error:'Acceso con cuenta desactivado en entorno local'});
        const ip=req.socket.remoteAddress||'unknown';
        const now=Date.now();
        for(const [key,value] of loginAttempts)if(now-value.since>900000)loginAttempts.delete(key);
        const attempt=loginAttempts.get(ip);
        if(attempt?.count>=6)return send(429,{error:'Demasiados intentos. Probá más tarde.'});
        const raw=(await readBody(req,2048)).toString('utf8');
        let body;try{body=JSON.parse(raw)}catch{return send(400,{error:'Solicitud inválida'})}
        try{
          const session=await panelAuth.signIn(body?.email,body?.password);
          loginAttempts.delete(ip);
          return send(200,session);
        }catch(error){
          if(error.status===401){
            const old=loginAttempts.get(ip);
            loginAttempts.set(ip,old?{count:old.count+1,since:old.since}:{count:1,since:now});
          }
          return send(error.status||503,{error:error.status?error.message:'No se pudo verificar la cuenta'});
        }
      }
      if(url.pathname==='/webhooks/meta' && req.method==='GET'){
        if(env.META_WEBHOOKS_ENABLED!=='true')return send(503,{error:'Webhooks desactivados'});
        if(url.searchParams.get('hub.mode')!=='subscribe'||!same(url.searchParams.get('hub.verify_token'),env.META_VERIFY_TOKEN))return send(403,{error:'Verificación inválida'});
        const challenge=url.searchParams.get('hub.challenge');if(!challenge||challenge.length>200)return send(400,{error:'Challenge inválido'});res.writeHead(200,{'Content-Type':'text/plain'});return res.end(challenge);
      }
      if(url.pathname==='/integrations/instagram/callback'&&req.method==='GET'){
        const cookie=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(instagramCookie+'='))?.slice(instagramCookie.length+1);
        res.setHeader('Set-Cookie',[instagramCookie+'=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0','__Host-aws-crm-return=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0']);
        try{const businessId=await instagram.callback(url.searchParams,cookie);res.writeHead(302,{Location:(crmReturn?'/crm':'/dashboard')+'?instagram=connected&business='+encodeURIComponent(businessId)+(crmReturn?'#business':'#channels')});}
        catch{res.writeHead(302,{Location:crmReturn?'/crm?instagram=error#business':'/dashboard?instagram=error#channels'});}
        return res.end();
      }
      if(url.pathname==='/integrations/google/callback'&&req.method==='GET'){
        const cookie=String(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(googleCookie+'='))?.slice(googleCookie.length+1);
        res.setHeader('Set-Cookie',[googleCookie+'=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0','__Host-aws-crm-return=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0']);
        try{const business=await googleCalendar.callback(url.searchParams,cookie);res.writeHead(302,{Location:(crmReturn?'/crm':'/dashboard')+'?calendar=connected&business='+encodeURIComponent(business)+(crmReturn?'#business':'#calendar')});}
        catch{res.writeHead(302,{Location:crmReturn?'/crm?calendar=error#business':'/dashboard?calendar=error#calendar'});}
        return res.end();
      }
      if(!url.pathname.startsWith('/api/') && url.pathname!=='/webhooks/meta'){
        if(req.method!=='GET')return send(405,{error:'Método no permitido'});
        if(url.pathname==='/relevamiento'){
          res.writeHead(302,{Location:'/dashboard#onboarding','Cache-Control':'no-store'});return res.end();
        }
        const files={'/crm':'crm/index.html','/crm/':'crm/index.html','/crm/app.js':'crm/app.js','/crm/connections.js':'crm/connections.js','/crm/style.css':'crm/style.css','/crm/pro.js':'crm/pro.js','/crm/channels.js':'crm/channels.js','/crm/operations.js':'crm/operations.js','/crm/operations.css':'crm/operations.css','/crm/pro.css':'crm/pro.css','/crm/valentino-logo.jpg':'crm/valentino-logo.jpg','/home.css':'dashboard/home.css','/home.js':'dashboard/home.js','/austral-logo.svg':'dashboard/austral-logo.svg','/austral-theme.css':'dashboard/austral-theme.css','/privacy':'dashboard/privacy.html','/terms':'dashboard/terms.html','/data-deletion':'dashboard/data-deletion.html','/legal.css':'dashboard/legal.css','/':'dashboard/home.html','/dashboard':'dashboard/index.html','/app.js':'dashboard/app.js','/media-presentation.mjs':'dashboard/media-presentation.mjs','/style.css':'dashboard/style.css','/visual-system.css':'dashboard/visual-system.css'};
        if(crmHost&&['/','/dashboard'].includes(url.pathname))files[url.pathname]='crm/index.html';
        if(!files[url.pathname])return send(404,{error:'No encontrado'});
        const path=files[url.pathname];res.writeHead(200,{'Content-Type':(path.endsWith('.js')||path.endsWith('.mjs'))?'text/javascript; charset=utf-8':path.endsWith('.css')?'text/css; charset=utf-8':path.endsWith('.svg')?'image/svg+xml':path.endsWith('.jpg')?'image/jpeg':'text/html; charset=utf-8'});return res.end(await readFile(new URL(path,import.meta.url)));
      }
      if(url.pathname.startsWith('/api/')){
        if(panelAuth){
          const authorization=String(req.headers.authorization||'');
          if(!authorization.startsWith('Bearer '))return send(401,{error:'Iniciá sesión para continuar'});
          req.panelUser=await panelAuth.authenticate(authorization.slice(7),req.headers['x-business-id']);
          if(directory){if(!req.panelUser.business)throw Object.assign(Error('No se pudo resolver la empresa autorizada'),{status:403});selectBusiness(req.panelUser.business);}
          if(req.method!=='GET' &&
             ['/api/services','/api/service-image','/api/config','/api/ai/check','/api/conversation','/api/simulate','/api/ai/draft'].includes(url.pathname) &&
             !['owner','admin'].includes(req.panelUser.role))
            return send(403,{error:'No tenés permisos para modificar servicios y configuración'});
        }else if(env.DASHBOARD_TOKEN
          ? !same(req.headers.authorization,`Bearer ${env.DASHBOARD_TOKEN}`)
          : !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))
            return send(401,{error:'Acceso no autorizado'});
        if(req.headers.origin && req.headers.origin!==`http://${req.headers.host}` &&
           req.headers.origin!==`https://${req.headers.host}`)
          return send(403,{error:'Origen inválido'});
      }
      if(req.panelUser&&directory&&env.NODE_ENV==='production'&&technicalPath(url.pathname,req.method)){
        const reviewDemo=req.panelUser.business?.slug==='austral-meta-review-demo';
        if(!reviewDemo&&!await directory.platformAdmin(req.panelUser.id))return send(403,{error:'Esta función pertenece al panel de administración de Austral. Ingresá al CRM para atender tu negocio.',crm:true});
      }
      if(url.pathname.startsWith('/api/crm/')){
        if(!req.panelUser||!scope().business)return send(403,{error:'El CRM requiere una cuenta y un negocio autorizado.'});
        const action=url.pathname.slice('/api/crm/'.length);
        if(action==='session'&&req.method==='GET')return send(200,{user:{id:req.panelUser.id,email:req.panelUser.email,role:req.panelUser.role},business:scope().business,memberships:req.panelUser.memberships,platformAdmin:await directory.platformAdmin(req.panelUser.id)});
        if(action==='workspace'&&req.method==='GET'){
          await currentQueue();const d=await activeStore().load();
          const result=crmSnapshot(d,scope().business,await serviceRows(d));
          const [wa,ig,cal]=await Promise.allSettled([metaOnboarding.status(req.panelUser),instagram.status(req.panelUser),googleCalendar.status(scope().business)]);
          result.channels={whatsapp:wa.status==='fulfilled'?{configured:wa.value.configured,connected:wa.value.connected,receiving:wa.value.receivingEnabled,phone:wa.value.phone}:null,instagram:ig.status==='fulfilled'?{configured:ig.value.configured,connected:ig.value.connected,receiving:ig.value.receiving,username:ig.value.username}:null,calendar:cal.status==='fulfilled'?{configured:cal.value.configured,connected:cal.value.connected}:null};
          result.capabilities={whatsappReply:['owner','admin'].includes(req.panelUser.role),instagramReply:['owner','admin'].includes(req.panelUser.role),calendarBooking:['owner','admin'].includes(req.panelUser.role)};
          return send(200,result);
        }
        if(action==='reports'&&req.method==='GET'){await currentQueue();const d=await activeStore().load(),snapshot=crmSnapshot(d,scope().business);return send(200,crmReports((d.conversations||[]).filter(c=>snapshot.conversations.some(x=>x.id===c.id)),crmContacts(d),d.crm||{},Number(url.searchParams.get('days')||30)));}
        if(action==='reminder-templates'&&req.method==='GET'){if(!['owner','admin'].includes(req.panelUser.role))return send(403,{error:'Solo el responsable puede preparar envíos.'});return send(200,{templates:(await reminderTemplates(metaChannel,req.panelUser.businessId)).templates});}
        if(req.method!=='POST')return send(405,{error:'Método no permitido'});
        let input;try{input=JSON.parse((await readBody(req,16384)).toString('utf8'));}catch{return send(400,{error:'Datos inválidos.'});}
        if(action==='reply'){
          if(!['owner','admin'].includes(req.panelUser.role))return send(403,{error:'El envío requiere propietario o administrador.'});
          const snapshot=await activeStore().load(),c=snapshot.conversations.find(x=>x.id===input.id);
          if(!c||c.state!=='humano'||c.crm?.resolved)return send(409,{error:'Tomá el control de una conversación abierta antes de responder.'});
          if(!c.instagramSource&&!c.whatsappSource)return send(409,{error:'Esta conversación no tiene una conexión verificada para responder.'});
          const result=c.instagramSource?await instagram.sendReply(req.panelUser,c,input.text):await metaChannel.reply(req.panelUser,c,input.text);
          await mutate(d=>{const current=d.conversations.find(x=>x.id===c.id);if(!current)return;if(!current.messages.some(m=>m.id===result.id))current.messages.push({...result,role:'equipo'});current.draft=null;current.state='humano';audit(d,'respuesta_crm_'+c.channel,c.id);});
          return send(200,{accepted:true,delivered:false});
        }
        if(action==='reminders'&&input.mode==='whatsapp'){
          const snapshot=await activeStore().load(),draft=structuredClone(snapshot),record=crmMutate(draft,action,input,req.panelUser);const r=draft.crm.reminders.find(x=>x.id===record.id);await validateReminder(metaChannel,req.panelUser.businessId,r,crmContacts(draft),googleCalendar);
          // Recheck against current tenant contacts inside the authoritative write.
        }
        return send(200,await mutate(d=>crmMutate(d,action,input,req.panelUser)));
      }
      if(url.pathname.startsWith('/api/instagram/')){
        if(!directory||!req.panelUser)return send(403,{error:'Seleccioná una empresa autorizada'});
        const action=url.pathname.split('/').at(-1);
        if(action==='status'&&req.method==='GET'){const snapshot=await activeStore().load();return send(200,{...await instagram.status(req.panelUser),commentAutomation:snapshot.config?.instagramCommentAutomation||defaultCommentAutomation(),webhooks:await instagramComments.status(req.panelUser.businessId)});}
        if(req.method!=='POST')return send(405,{error:'Método no permitido'});
        if(!['owner','admin'].includes(req.panelUser.role))return send(403,{error:'Instagram requiere propietario o administrador'});
        if(action==='process-comments'){
          const pending=await instagramComments.pending(req.panelUser.businessId);
          await processInstagramComments(req.panelUser.businessId,pending);
          return send(200,{processed:pending.length});
        }
        if(action==='comment-automation'){
          let input;try{input=JSON.parse((await readBody(req,65536)).toString('utf8'));}catch{return send(400,{error:'Datos inválidos'});}
          const snapshot=await activeStore().load(),services=await serviceRows(snapshot);
          const config=commentAutomation(input,services);
          const previous=snapshot.config?.instagramCommentAutomation;
          config.enabledSince=config.enabled?(previous?.enabled&&previous.enabledSince?previous.enabledSince:new Date().toISOString()):null;
          if(config.enabled){const row=await instagram.connection(req.panelUser.businessId);if(!row?.config?.receiving||!Number.isFinite(Date.parse(row.config.expiresAt))||Date.parse(row.config.expiresAt)<=Date.now())return send(409,{error:'Primero conectá Instagram y habilitá la recepción.'});}
          await mutate(d=>{d.config.instagramCommentAutomation=config;audit(d,config.enabled?'automatizacion_comentarios_activada':'automatizacion_comentarios_guardada');});
          return send(200,{commentAutomation:config,outbound:config.enabled});
        }
        if(action==='comment-preview'){
          let input;try{input=JSON.parse((await readBody(req,65536)).toString('utf8'));}catch{return send(400,{error:'Datos inválidos'});}
          const snapshot=await activeStore().load(),services=await serviceRows(snapshot);
          const config=commentAutomation(input.config,services);
          if(typeof input.text!=='string'||input.text.length>4000)return send(400,{error:'Escribí un comentario de hasta 4000 caracteres.'});
          return send(200,{...commentPlan({channel:'instagram_comentario',text:input.text,mediaId:String(input.mediaId||'')},config,services),outbound:false});
        }
        if(action==='connect'){const input=JSON.parse((await readBody(req,2048)).toString('utf8'));const r=await instagram.start(req.panelUser);res.setHeader('Set-Cookie',input.returnTo==='crm'?[r.cookie,crmReturnCookie]:r.cookie);return send(200,{url:r.url});}
        if(action==='prepare')return send(200,await instagram.prepare(req.panelUser));
        if(action==='diagnose')return send(200,await instagram.diagnose(req.panelUser));
        if(action==='sync'||action==='sync-comments'){
          let input={};if(action==='sync-comments'){try{input=JSON.parse((await readBody(req,4096)).toString('utf8'));}catch{return send(400,{error:'Datos inválidos'});}}
          const {events,scanned,message}=await (action==='sync-comments'?instagram.latestVideoComment(req.panelUser,input.postUrl):instagram.recentMessages(req.panelUser));
          const rules=(await instagram.connection(req.panelUser.businessId))?.config?.rules;
          const result=await mutate(async d=>{let imported=0;for(const event of events){
            const c=await incoming(d,{...event,instagramSelection:selectInstagramEvent(event,rules)});
            if(c.duplicate)continue;
            c.instagramSource={accountId:event.externalAccountId,inboundId:event.id,recipientId:event.contact,commentId:event.threadKey?.replace(/^ig-comment:/,''),mediaId:event.mediaId||null,at:event.at};imported++;
          }audit(d,'sincronizacion_instagram');return {imported,scanned};});
          return send(200,{...result,...(message?{message}:{}),outbound:false});
        }
        if(action==='comment-test'){
          let input;try{input=JSON.parse((await readBody(req,4096)).toString('utf8'));}catch{return send(400,{error:'Datos inválidos'});}
          const snapshot=await activeStore().load(),conversation=snapshot.conversations.find(c=>c.id===input.id);
          if(!conversation)return send(404,{error:'Conversación inexistente'});
          const outcome=await instagramComments.sendTestPair(req.panelUser,conversation,input.serviceCode,await serviceRows(snapshot),input.confirm);
          await mutate(d=>{const c=d.conversations.find(x=>x.id===conversation.id);if(!c)return;
            for(const message of outcome.messages||[])if(!c.messages.some(m=>m.id===message.id))c.messages.push({...message,role:'equipo'});
            c.commentAutomation={status:outcome.status,source:'manual_api_test'};c.state='revision';c.draft=null;c.reason=outcome.status==='accepted'?'Prueba manual: privado y comentario aceptados por Meta. Esto no valida la recepción por webhook.':outcome.reason||'Prueba pendiente de revisión.';
            audit(d,'prueba_comentario_instagram_'+outcome.status,c.id);
          });
          return send(200,{...outcome,webhookValidated:false});
        }
        if(action==='reply'){
          let body;try{body=JSON.parse((await readBody(req,8192)).toString('utf8'));}catch{return send(400,{error:'Datos inválidos'});}
          const snapshot=await activeStore().load(),conversation=snapshot.conversations.find(c=>c.id===body.id);
          if(!conversation)return send(404,{error:'Conversación inexistente'});
          const result=await instagram.sendReply(req.panelUser,conversation,body.text);
          await mutate(d=>{const c=d.conversations.find(c=>c.id===body.id);if(!c)throw Object.assign(Error('Conversación inexistente'),{status:404});
            if(!c.messages.some(m=>m.id===result.id))c.messages.push({...result,role:'equipo'});
            c.draft=null;c.state='humano';c.reason='Respuesta aceptada por Meta. Atención a cargo del equipo.';audit(d,'respuesta_instagram_aceptada',c.id);
          });
          return send(200,{accepted:true,externalId:result.externalId});
        }
        if(action==='rules'){let body;try{body=JSON.parse((await readBody(req,8192)).toString('utf8'));}catch{return send(400,{error:'Datos inválidos'});}return send(200,await instagram.saveRules(req.panelUser,body));}
        return send(404,{error:'Acción desconocida'});
      }
      if(url.pathname.startsWith('/api/whatsapp-connect/')){
        if(!directory||!req.panelUser)return send(403,{error:'Seleccioná una empresa autorizada'});
        const action=url.pathname.split('/').at(-1);
        if(action==='status'&&req.method==='GET')return send(200,await metaOnboarding.status(req.panelUser));
        if(req.method!=='POST')return send(405,{error:'Método no permitido'});
        if(!['owner','admin'].includes(req.panelUser.role))return send(403,{error:'La conexión requiere propietario o administrador'});
        if(action==='prepare')return send(200,await metaChannel.prepare(req.panelUser.businessId));
        if(action==='test-send'){
          const input=JSON.parse((await readBody(req,4096)).toString('utf8'));
          return send(200,await metaChannel.sendTest(req.panelUser.businessId,input));
        }
        if(action==='start')return send(200,await metaOnboarding.start(req.panelUser));
        if(action==='finish'){
          let body;
          try{body=JSON.parse((await readBody(req,4096)).toString('utf8'));}catch{return send(400,{error:'Solicitud inválida'});}
          return send(200,await metaOnboarding.finish(req.panelUser,body));
        }
        return send(404,{error:'Acción desconocida'});
      }
      if(url.pathname.startsWith('/api/calendar/')){
        if(!scope().business||!req.panelUser)throw Object.assign(Error('La agenda requiere una empresa autorizada'),{status:503});
        const action=url.pathname.slice('/api/calendar/'.length);
        if(action==='status'&&req.method==='GET')return send(200,await googleCalendar.status(scope().business));
        if(action==='bookings'&&req.method==='GET')return send(200,{bookings:await googleCalendar.list(req.panelUser.businessId)});
        if(req.method!=='POST')return send(405,{error:'Método no permitido'});
        if(!['owner','admin'].includes(req.panelUser.role))return send(403,{error:'La administración de la agenda requiere propietario o administrador'});
        let body;try{body=JSON.parse((await readBody(req,4096)).toString('utf8'));}catch{return send(400,{error:'Solicitud inválida'});}
        if(action==='connect'){
          const result=await googleCalendar.start(req.panelUser);res.setHeader('Set-Cookie',body.returnTo==='crm'?[result.cookie,crmReturnCookie]:result.cookie);return send(200,{url:result.url});
        }
        if(action==='availability')return send(200,await googleCalendar.availability(scope().business,body));
        if(action==='book')return send(200,{booking:await googleCalendar.book(req.panelUser,body)});
        if(action==='reconcile')return send(200,{booking:await googleCalendar.reconcile(req.panelUser,body.id)});
        if(action==='disconnect'&&body.confirm===true)return send(200,await googleCalendar.disconnect(req.panelUser.businessId));
        return send(400,{error:'Acción de agenda inválida o sin confirmar'});
      }
      if(url.pathname==='/api/team'){
        if(!scope().business||!req.panelUser)throw Object.assign(Error('Seleccioná una empresa autorizada'),{status:403});
        const base={p_actor:req.panelUser.id,p_business_id:req.panelUser.businessId};
        if(req.method==='GET')return send(200,{members:await directory.request('rpc/vm_manage_team',{method:'POST',body:{...base,p_action:'list'}})});
        if(req.method!=='POST')return send(405,{error:'Método no permitido'});
        if(!['owner','admin'].includes(req.panelUser.role))return send(403,{error:'No tenés permisos para administrar el equipo'});
        let body;try{body=JSON.parse((await readBody(req,2048)).toString('utf8'));}catch{return send(400,{error:'Datos inválidos'});}
        if(!['add','disable'].includes(body.action)||typeof body.email!=='string'||body.email.length>254||!['admin','agent','owner'].includes(body.role||'agent'))return send(400,{error:'Revisá el correo y el rol'});
        return send(200,{members:await directory.request('rpc/vm_manage_team',{method:'POST',body:{...base,p_action:body.action,p_email:body.email,p_role:body.role||'agent'}})});
      }
      if(url.pathname==='/api/businesses'){
        if(!panelAuth||!directory)return send(200,{businesses:[],canCreate:false});
        if(req.method==='GET')return send(200,{businesses:req.panelUser.memberships||[],selected:req.panelUser.businessId,canCreate:await directory.platformAdmin(req.panelUser.id)});
        if(req.method==='POST'){
          let body;try{body=JSON.parse((await readBody(req,2048)).toString('utf8'));}catch{return send(400,{error:'Datos inválidos'});}
          return send(201,{business:await directory.createBusiness(req.panelUser.id,body)});
        }
        return send(405,{error:'Método no permitido'});
      }
      if(url.pathname==='/api/normalized/sync'&&req.method==='POST'){
        if(!getWriter())return send(503,{error:'Sincronización desactivada'});
        if(panelAuth&&!['owner','admin'].includes(req.panelUser.role))return send(403,{error:'Permisos insuficientes'});
        await currentQueue();
        const workspace=await activeStore().load();
        return send(200,{...await reconcileNormalized(getWriter(),workspace.conversations||[]),source:'workspace_reconciliation'});
      }
      if(url.pathname==='/api/normalized/conversations'&&req.method==='GET'){
        if(!getInbox())return send(503,{error:'Bandeja normalizada no habilitada'});
        const limit=url.searchParams.has('limit')?Number(url.searchParams.get('limit')):30;
        return send(200,{conversations:await getInbox().list({state:url.searchParams.get('state')||undefined,limit}),source:'normalized_read_only'});
      }
      if(url.pathname==='/api/normalized/conversation'&&req.method==='GET'){
        if(!getInbox())return send(503,{error:'Bandeja normalizada no habilitada'});
        const limit=url.searchParams.has('limit')?Number(url.searchParams.get('limit')):100;
        return send(200,{...await getInbox().detail(url.searchParams.get('id'),{limit}),source:'normalized_read_only'});
      }
      if(url.pathname==='/api/meta/status'&&req.method==='GET'){
        const checks={
          webhookEnabled:env.META_WEBHOOKS_ENABLED==='true',
          appSecretConfigured:Boolean(env.META_APP_SECRET),
          verifyTokenConfigured:Boolean(env.META_VERIFY_TOKEN),
          accessTokenConfigured:Boolean(env.META_ACCESS_TOKEN),
          phoneNumberConfigured:Boolean(env.META_PHONE_NUMBER_ID),
          wabaConfigured:Boolean(env.META_WABA_ID),
          coexistenceVerified:env.META_COEXISTENCE_VERIFIED==='true',
          manualTakeoverTested:env.META_MANUAL_TAKEOVER_TESTED==='true'
        };
        return send(200,{provider:'meta',checks,ready:Object.values(checks).every(Boolean),outboundEnabled:false,mode:'simulation'});
      }
      if(url.pathname.startsWith('/api/meta/review/')){
        metaReview.authorize(req.panelUser);
        const action=url.pathname.slice('/api/meta/review/'.length);
        if(action==='status'&&req.method==='GET')return send(200,metaReview.status());
        if(action==='templates'&&req.method==='GET')return send(200,await metaReview.templates());
        if(req.method!=='POST')return send(405,{error:'Método no permitido'});
        const reviewRaw=(await readBody(req,4096)).toString('utf8');
        let body;try{body=JSON.parse(reviewRaw);}catch{return send(400,{error:'JSON inválido'});}
        if(action==='connection')return send(200,await metaReview.connection());
        if(!['send','template'].includes(action))return send(404,{error:'No encontrado'});
        metaReview.ready();
        if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId||''))
          return send(400,{error:'Identificador de operación inválido'});
        const key=req.panelUser.id+':'+body.requestId;
        const reservationId=randomUUID();
        // Persist intent before calling Graph. CAS retries never repeat the external operation.
        const reservation=await mutate(d=>{
          d.metaReviewOperations ||= [];
          const old=d.metaReviewOperations.find(o=>o.key===key);
          if(old)return old;
          if(d.metaReviewOperations.some(o=>o.userId===req.panelUser.id&&Date.now()-Date.parse(o.at)<30000))
            throw Object.assign(Error('Esperá 30 segundos antes de iniciar otra operación de revisión.'),{status:429});
          const op={key,id:reservationId,userId:req.panelUser.id,action,at:new Date().toISOString(),state:'pending'};
          d.metaReviewOperations.push(op);audit(d,'meta_review_'+action+'_requested');return op;
        });
        if(reservation.id!==reservationId){
          if(reservation.state==='accepted')return send(200,{...reservation.result,replayed:true});
          return send(409,{error:'Esta operación ya se inició. Revisá WhatsApp o la lista de plantillas antes de crear otra.'});
        }
        try{
          const result=action==='send'?await metaReview.send(body):await metaReview.createTemplate(body);
          await mutate(d=>{
            const op=d.metaReviewOperations.find(o=>o.key===key);op.state='accepted';op.result=result;
            audit(d,'meta_review_'+action+'_accepted');
          });
          return send(200,result);
        }catch(error){
          try{await mutate(d=>{const op=d.metaReviewOperations.find(o=>o.key===key);op.state='check_required';});}catch{}
          throw error;
        }
      }
      if(url.pathname==='/api/ai/status'&&req.method==='GET'){
        return send(200,{enabled:!!provider,provider:provider?.provider||null,
          model:provider?.model||null,
          migratedModel:Boolean(provider?.configuredModel&&provider?.configuredModel!==provider?.model),
          outbound:false,mode:'simulation',connectionVerified:false});
      }
      if(url.pathname==='/api/services' && req.method==='GET'){
        await currentQueue();const d=await activeStore().load();return send(200,{services:await serviceRows(d)});
      }
      if(url.pathname==='/api/workspace'&&req.method==='GET') {
        await currentQueue();const data=await activeStore().load();
        return send(200,{...data,config:await engineConfig({...data,config:data.config||getDefaults()}),mode:'simulation',outbound:false,business:scope().business||null,role:req.panelUser?.role||'owner'});
      }
      if(req.method!=='POST')return send(405,{error:'Método no permitido'});
      if(url.pathname==='/api/service-image') {
        if(!getCatalog())return send(503,{error:'La subida de fotos requiere configurar Supabase en el servidor'});
        const image=await readBody(req,5242880);
        const imageUrl=await getCatalog().uploadImage(image,req.headers['content-type']);
        return send(200,{image_url:imageUrl});
      }
      if(url.pathname==='/webhooks/meta'&&env.META_WEBHOOKS_ENABLED!=='true')return send(503,{error:'Webhooks desactivados'});
      if(url.pathname==='/webhooks/meta')requireRawWebhook(req);
      const raw=(await readBody(req,url.pathname==='/webhooks/meta'?1048576:65536)).toString('utf8');
      if(url.pathname==='/webhooks/meta'&&!signature(raw,req.headers['x-hub-signature-256'],env.META_APP_SECRET))return send(403,{error:'Firma inválida'});
      let body;try{body=JSON.parse(raw);}catch{return send(400,{error:'JSON inválido'});}
      if(url.pathname==='/webhooks/meta') {
        if(!Array.isArray(body.entry))return send(400,{error:'Evento inválido'});
        if(directory&&body.object!=='instagram')await metaChannel.receive(body);
        const events=metaEvents(body);
        const grouped=new Map();
        for(const e of events){
          if(typeof e.text!=='string'||e.text.length>4000)continue;
          const key=directory?e.channel+':'+e.externalAccountId:'local';
          if(!grouped.has(key))grouped.set(key,[]);
          grouped.get(key).push(e);
        }
        for(const batch of grouped.values()){
          const e=batch[0];
          if(directory){
            let business;
            try{business=await directory.channelBusiness(e.externalAccountId,e.channel==='whatsapp'?'whatsapp':e.channel==='instagram_comentario'?'instagram_comment':'instagram_dm');}
            catch(error){if(error.status===409)continue;throw error;}
            selectBusiness(business);
          }
          const businessId=scope().business?.id;
          const igRules=directory&&e.channel!=='whatsapp'?(await instagram.connection(businessId))?.config?.rules:null;
          // Commit all signed comment events durably before any generation or network send.
          const commentEvents=[];
          if(directory)for(const event of batch.filter(x=>x.channel==='instagram_comentario')){
            const receipt=await instagramComments.capture(businessId,{...event,receivedAt:new Date().toISOString()});
            if(receipt.state!=='processed')commentEvents.push(event);
          }
          if(directory&&e.channel==='instagram_comentario'){
            const context={...scope()};
            const work=requestScope.run(context,async()=>{
              const pending=await instagramComments.pending(businessId);
              await processInstagramComments(businessId,pending);
            });
            if(backgroundTask)backgroundTask(work.catch(()=>console.error('Instagram comment processing pending; retained for recovery.')));
            else await work;
            continue;
          }
          await mutate(async d=>{for(const event of batch){
            const c=await incoming(d,{...event,...(igRules?{instagramSelection:selectInstagramEvent(event,igRules)}:{})});
            if(!c.duplicate&&event.channel==='whatsapp'&&!event.outboundHuman&&!event.historical)c.whatsappSource={phoneId:event.externalAccountId,inboundId:event.id,recipientId:String(event.contact),at:event.at||null};
            if(!c.duplicate&&event.channel==='instagram'&&!event.outboundHuman)c.instagramSource={accountId:event.externalAccountId,inboundId:event.id,recipientId:String(event.contact),at:event.at||null};
          }});
        }
        return send(200,{received:true,outbound:false});
      }
      if(url.pathname==='/api/services'){
        if(body.action==='archive'){
          if(getCatalog())return send(200,{service:await getCatalog().archive(body)});
          return send(200,{service:await mutate(d=>{
            const found=(d.config?.services||[]).find(s=>s.id===body.id);
            if(!found)throw Object.assign(Error('Servicio inexistente'),{status:404});
            found.active=false;found.approved=false;audit(d,'servicio_archivado');return fromEngineService(found);
          })});
        }
        const service=getCatalog()?await getCatalog().save(body):await mutate(d=>localServiceSave(d,body));
        return send(200,{service});
      }
      if(url.pathname==='/api/ai/check'){
        if(!provider)return send(503,{ok:false,code:'not_configured',message:'Groq no está configurado en Vercel.'});
        if(provider.provider!=='groq')return send(400,{ok:false,code:'unsupported',message:'El diagnóstico es exclusivo de Groq.'});
        try{
          const check=await provider.check();
          return send(200,{...check,outbound:false});
        }catch(error){
          return send(200,{ok:false,code:error?.code||'provider_unavailable',
            message:error?.publicMessage||'No pudimos validar la conexión con Groq.',
            model:provider.model,outbound:false});
        }
      }
      if(url.pathname==='/api/ai/draft'){
        if(!provider)return send(503,{error:'Groq todavía no está configurado en Vercel. Cargá la API key y activá AI_ENABLED=true.'});
        if(typeof body.id!=='string'||body.id.length>100)return send(400,{error:'Seleccioná una conversación de prueba'});
        return send(200,await mutate(async d=>{
          const conversation=d.conversations.find(c=>c.id===body.id);
          if(!conversation)throw Object.assign(Error('Conversación inexistente'),{status:404});
          const customer=[...conversation.messages].reverse().find(m=>m.role==='cliente');
          if(!customer)throw Object.assign(Error('No hay mensaje de cliente para redactar'),{status:400});
          const cfg=await engineConfig(d);
          const reply=await provider.draft({text:customer.text,history:conversation.messages||[],tone:cfg.tone,business:cfg.business,
            services:cfg.services.filter(s=>s.approved===true),
            catalog:cfg.services,firstReply:!conversation.messages.some(m=>m.role==='asistente'||m.role==='equipo'),
            kind:/precio|cu[aá]nto|cotiza|presupuesto|costo|valor/i.test(customer.text)?'price':'general',
            channel:conversation.channel,vehicle:conversation.vehicle||{}});
          conversation.draft=String(reply).slice(0,3000);
          audit(d,'borrador_groq_manual',conversation.id);
          // No añade mensaje como enviado y no cambia el estado humano o en revisión.
          return {draft:conversation.draft,state:conversation.state,outbound:false};
        }));
      }
      if(url.pathname==='/api/simulate'){
        if(typeof body.text!=='string'||!body.text.trim()||body.text.length>4000||body.contact?.length>120)return send(400,{error:'Ingresá un mensaje de hasta 4000 caracteres'});
        const channel=['simulador','whatsapp','instagram','instagram_comentario'].includes(body.channel)?body.channel:'simulador';
        return send(200,await mutate(async d=>{const c=await incoming(d,{...body,channel});if(!c.duplicate)c.simulated=true;return c;}));
      }
      if(url.pathname==='/api/config'){
        if(!body.tone || typeof body.tone.greeting!=='string'||!body.tone.greeting.trim()||
           typeof body.tone.style!=='string')return send(400,{error:'El tono de la IA es inválido'});
        await mutate(d=>{
          d.config ||= getDefaults();
          d.config={...d.config,tone:body.tone,business:body.business||d.config.business,
            notice:typeof body.notice==='string'?body.notice:d.config.notice};
          audit(d,'tono_actualizado');
        });
        return send(200,{ok:true});
      }
      if(url.pathname==='/api/conversation'){
        return send(200,await mutate(d=>{
          const c=d.conversations.find(c=>c.id===body.id);if(!c)throw Object.assign(Error('Conversación inexistente'),{status:404});
          if(body.action==='state'&&['ia','revision','humano'].includes(body.state)){c.state=body.state;audit(d,`estado_${body.state}`,c.id);}
          else if(body.action==='reply'&&typeof body.text==='string'&&body.text.trim()&&body.text.length<=4000){c.messages.push({id:randomUUID(),role:'equipo',text:body.text,at:new Date().toISOString(),delivery:'simulada'});c.draft=null;audit(d,'respuesta_humana_simulada',c.id);}
          else throw Object.assign(Error('Acción inválida'),{status:400});
          d.alerts.filter(a=>a.conversationId===c.id).forEach(a=>a.resolved=true);return c;
        }));
      }
      return send(404,{error:'No encontrado'});
    }catch(e){send(e.status||500,{error:e.status?e.message:'No se pudo completar la operación; los datos no se confirmaron.'});}
  };
  const scopedHandler=(req,res)=>requestScope.run({},()=>handler(req,res));
  return env.SERVERLESS==='true'?scopedHandler:http.createServer(scopedHandler);
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const app=await createApp();app.listen(Number(process.env.PORT||3000),'127.0.0.1',()=>console.log(`Valentino: http://127.0.0.1:${process.env.PORT||3000} · simulación, sin envíos reales`));}


