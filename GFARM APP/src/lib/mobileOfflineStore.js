const DB='gfarm-mobile-local-v1';
let dbPromise;
export const offlineEvent='gfarm:mobile-offline-change';
export const emitOffline=()=>window.dispatchEvent(new Event(offlineEvent));
export const mobileDevice=()=>typeof window!=='undefined'&&window.matchMedia('(max-width: 767px)').matches;
function db(){
  if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
    const r=indexedDB.open(DB,1);
    r.onupgradeneeded=()=>{for(const n of ['reads','inventories'])if(!r.result.objectStoreNames.contains(n))r.result.createObjectStore(n,{keyPath:'key'});};
    r.onsuccess=()=>{r.result.onversionchange=()=>{r.result.close();dbPromise=null;};resolve(r.result);};
    r.onerror=()=>{dbPromise=null;reject(r.error);};
  });
  return dbPromise;
}
async function read(store,key,all=false){
  const d=await db();
  return new Promise((resolve,reject)=>{const os=d.transaction(store).objectStore(store),r=all?os.getAll():os.get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
}
export const localGet=(s,k)=>read(s,k);
export const localAll=s=>read(s,null,true);
export async function localChange(store,key,fn,notify=true){
  const d=await db();
  const value=await new Promise((resolve,reject)=>{
    const tx=d.transaction(store,'readwrite'),os=tx.objectStore(store),r=os.get(key);let v,err;
    r.onsuccess=()=>{try{v=fn(r.result);if(v===null)os.delete(key);else if(v!==undefined)os.put(v);}catch(e){err=e;tx.abort();}};
    tx.oncomplete=()=>resolve(v);
    tx.onabort=tx.onerror=()=>reject(err||tx.error||new Error('Falha ao salvar no aparelho.'));
  });if(notify)emitOffline();return value;
}
export const currentToken=()=>localStorage.getItem('nh_access_token');
export const cachedUserId=()=>{try{return JSON.parse(localStorage.getItem('nh_cached_user')||'null')?.id||'';}catch{return '';}};
export const networkError=e=>e?.name==='AbortError'||e instanceof TypeError||[502,503,504].includes(e?.status);
let weak=false;
export function noteNetworkFailure(){if(!weak){weak=true;emitOffline();}}
export function noteNetworkOK(){if(weak){weak=false;emitOffline();}}
export const connectionWeak=()=>!navigator.onLine||weak;
export async function timedFetch(url,options={},ms=6500){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),ms),s=options.signal,abort=()=>c.abort();
  if(s?.aborted)c.abort();else s?.addEventListener('abort',abort,{once:true});
  try{return await fetch(url,{...options,signal:c.signal});}finally{clearTimeout(t);s?.removeEventListener('abort',abort);}
}
const readAllowed=(p,m)=>(m==='GET'&&/^\/(entities\/(Produto|Setor|Deposito|Gaveta|Maquina|Lote|Pessoa|Abastecimento|Inventario|InventarioItem|Lavoura|Cultura|AnoSafra)([/?]|$)|estoque\/saldos([?]|$)|informes-lavoura\/(referencias|minhas)([?]|$)|entrada-saldo-mobile\/minhas([?]|$))/.test(p))||(m==='POST'&&/^\/entities\/(Inventario|InventarioItem|Produto|Setor|Deposito|Gaveta|Maquina|Lote|Pessoa)\/filter([?]|$)/.test(p));
export async function mobileRead(path,options,token,load){
  if(!mobileDevice()||!token||!readAllowed(path,(options.method||'GET').toUpperCase()))return load(false);
  let key;
  try{const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));key=Array.from(new Uint8Array(h),x=>x.toString(16).padStart(2,'0')).join('')+'|'+path+'|'+(options.body||'');}catch{return load(true);}
  try{
    if(!navigator.onLine)throw new TypeError('Sem rede');
    const data=await load(true);if(data==null)throw new TypeError('Resposta incompleta');
    noteNetworkOK();await localChange('reads',key,()=>({key,data,at:Date.now()}),false).catch(()=>{});return data;
  }catch(e){
    if(!networkError(e))throw e;noteNetworkFailure();
    const saved=await localGet('reads',key).catch(()=>null);
    if(saved)return saved.data;
    throw new Error('Dados ainda não baixados. Abra esta tela com conexão uma vez.');
  }
}
