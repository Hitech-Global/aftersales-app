'use strict';
// No persistent cache or credentials. Only the latest matching lookup may fill an empty
// category, and only values that this assistant inserted may be automatically cleared.
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.PsiCategoryAssist=api;
})(typeof globalThis==='object'?globalThis:this,function(){
 function create({read,lookup,write,status,delay=320,setTimer=setTimeout,clearTimer=clearTimeout}){
  let generation=0,timer=null,controller=null,active=false,owned=null;
  const cancel=()=>{generation++;if(timer!==null){clearTimer(timer);timer=null}if(controller){controller.abort();controller=null}};
  const identity=s=>s&&s.session!=null&&typeof s.brand==='string'&&typeof s.sku==='string'&&s.brand.trim()&&s.sku.trim()?JSON.stringify([s.session,s.brand.trim(),s.sku.trim()]):null;
  function stop(){active=false;cancel();owned=null;status('')}
  function start(){stop();active=true}
  function pause(){cancel();status('')}
  function manual(){pause();owned=null}
  function change(){
   if(!active)return;
   cancel();let s=read();if(!s)return;let key=identity(s);
   if(owned&&owned.key!==key){if(s&&s.session===owned.session&&s.category===owned.value)write('');owned=null;s=read();key=identity(s)}
   if(!key||s.category.trim()){status('');return}
   const turn=generation,session=s.session,brand=s.brand.trim(),sku=s.sku.trim();
   status('');
   timer=setTimer(async()=>{
    timer=null;if(!active||turn!==generation)return;
    const c=new AbortController();controller=c;
    const current=()=>{const v=read();return active&&turn===generation&&identity(v)===key&&v.category.trim()===''};
    if(!current())return;
    status('loading');
    try{
     const result=await lookup({brand,sku,signal:c.signal});
     if(!current())return;
     if(result?.status==='matched'&&result.source==='PSI_REST'&&result.sku_code===sku&&typeof result.brand==='string'&&result.brand.toLowerCase()===brand.toLowerCase()&&typeof result.category==='string'&&result.category.trim()&&result.category.length<=150){
      owned={key,session,value:result.category};write(result.category);status('matched');
     }else status('manual');
    }catch(_){if(current()&&!c.signal.aborted)status('manual')}
    finally{if(controller===c)controller=null}
   },delay);
  }
  return {start,stop,pause,manual,change};
 }
 return {create};
});
