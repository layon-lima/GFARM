import {api} from '@/api/apiClient';
import { reviseCountSnapshot } from './inventoryCountRevision.mjs';
import {localGet,localAll,localChange,currentToken,cachedUserId,timedFetch,networkError,noteNetworkFailure,noteNetworkOK,emitOffline} from '@/lib/mobileOfflineStore';
const S='inventories',API=import.meta.env.VITE_API_URL||'/api',key=(u,id)=>String(u)+'|'+id;
const same=u=>!!u&&String(u)===String(cachedUserId())&&!!currentToken();
const copy=v=>JSON.parse(JSON.stringify(v));
export const inventoryRecords=async u=>(await localAll(S)).filter(r=>r.uid===String(u));
async function remote(u,id,body){
  if(!same(u))throw Error('Entre com o usuário que fez a contagem.');
  const token=currentToken();
  const r=await timedFetch(API+'/entities/Inventario/offline/'+encodeURIComponent(id),{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})},10000);
  const data=await r.json().catch(()=>null);
  if(!r.ok){const e=Error(typeof data?.detail==='string'?data.detail:'Falha ao sincronizar inventário.');e.status=r.status;throw e;}
  if(!data?.doc||!Array.isArray(data.items))throw new TypeError('Resposta incompleta');
  if(token!==currentToken()||!same(u))throw Error('Sessão alterada.');
  noteNetworkOK();return data;
}
export async function openInventory(u,doc){
  const k=key(u,doc.id),old=await localGet(S,k);
  if(old?.deleted||old?.deleting)throw Error('Inventário excluído ou em exclusão.');
  if(old?.pending)return old.desired;
  try{
    if(!navigator.onLine)throw new TypeError('Sem rede');
    const snap=await remote(u,doc.id);
    const row=await localChange(S,k,r=>r?.pending||r?.deleted||r?.deleting?r:{key:k,uid:String(u),base:snap,desired:snap,rev:0,pending:false,error:''});
    if(row.deleted||row.deleting)throw Error('Inventário excluído ou em exclusão.');
    return row.desired;
  }catch(e){
    if(!networkError(e))throw e;noteNetworkFailure();
    if(old)return old.desired;
    throw Error('Este inventário ainda não foi baixado. Abra-o com conexão uma vez.');
  }
}
export async function createInventory(u,doc){
  if(!same(u))throw Error('Sessão indisponível.');
  const id=crypto.randomUUID(),k=key(u,id),desired={doc:{...doc,id,numero:'INV-M-'+id.slice(0,13),created_by_id:String(u)},items:[]};
  await localChange(S,k,()=>({key:k,uid:String(u),base:null,desired,rev:1,pending:true,error:''}));
  kickInventorySync(u);return desired.doc;
}
async function edit(u,id,fn){
  if(!same(u))throw Error('Sessão indisponível.');
  const r=await localChange(S,key(u,id),old=>{
    if(!old||old.deleted||old.deleting)throw Error('Inventário não disponível neste aparelho.');
    if(old.desired.doc.status==='concluido')throw Error('Inventário já concluído.');
    return {...old,desired:fn(copy(old.desired)),rev:old.rev+1,pending:true};
  });kickInventorySync(u);return r.desired;
}
export async function patchInventory(u,id,patch){return (await edit(u,id,s=>({...s,doc:{...s.doc,...patch}}))).doc;}
export async function countInventory(u,id,payload,criteria){
  const snap=await edit(u,id,s=>{
    const prior=s.items.find(i=>i.produto_id===payload.produto_id);
    const item={...prior,...payload,id:prior?.id||crypto.randomUUID(),inventario_id:id};
    return {doc:criteria?{...s.doc,criterios:criteria}:s.doc,items:[...s.items.filter(i=>i.produto_id!==item.produto_id),item]};
  });return snap.items.find(i=>i.produto_id===payload.produto_id);
}
export async function reviseInventoryCount(u,id,revision){
  return edit(u,id,s=>reviseCountSnapshot(s,{...revision,data:new Date().toISOString()}));
}
export function overlayInventory(rows,records){
  const m=new Map((rows||[]).map(r=>[r.id,r]));
  for(const r of records){if(r.deleted){m.delete(r.desired.doc.id);continue;}if(r.pending||!m.has(r.desired.doc.id))m.set(r.desired.doc.id,r.desired.doc);}
  return [...m.values()];
}
let running=null,lastWarm=0;
export async function syncInventories(u){
  if(running)return running;
  if(!same(u)||!navigator.onLine)return;
  running=(async()=>{
    for(const original of await inventoryRecords(u)){
      if(!original.pending||original.error||original.deleted||original.deleting||!same(u))continue;
      const row=await localChange(S,original.key,r=>!r?.pending||r.error||r.deleted||r.deleting?r:r.flight?r:{...r,flight:{base:r.base,desired:r.desired,rev:r.rev}},false);
      if(!row?.flight||row.deleted||row.deleting)continue;
      try{
        const saved=await remote(u,row.desired.doc.id,row.flight);
        await localChange(S,row.key,r=>{
          if(!r||r.flight?.rev!==row.flight.rev)return r;
          const pending=r.rev!==row.flight.rev;
          return {...r,base:saved,desired:pending?r.desired:saved,pending,flight:null,error:''};
        });
      }catch(e){
        if(networkError(e)){noteNetworkFailure();break;}
        if(e.status===401||e.status===403)break;
        await localChange(S,row.key,r=>({...r,error:e.message||'Conflito de sincronização'}));
      }
    }
  })();
  try{await running;}finally{running=null;emitOffline();}
}
export const kickInventorySync=u=>{syncInventories(u).catch(()=>{});};
export async function warmInventories(u){
  if(!same(u)||!navigator.onLine||Date.now()-lastWarm<120000)return;
  lastWarm=Date.now();
  try{
    const rows=await api.entities.Inventario.list('-data',300);
    for(const doc of rows.filter(d=>d.status==='aberto')){
      if(!same(u)||!navigator.onLine)break;
      try{await openInventory(u,doc);}catch(e){if(networkError(e))break;}
    }
  }catch{}
}
export async function inventoryStatus(u){const rows=await inventoryRecords(u);return {pending:rows.filter(r=>r.pending).length,errors:rows.filter(r=>r.error).length,rows};}
// A local draft can be discarded offline only if it has never been sent.
// Existing server inventories require an explicit, version-checked deletion.
export async function deleteInventory(u,doc){
  if(!same(u)||doc.status!=='aberto')throw Error('Somente inventários em aberto podem ser excluídos.');
  const k=key(u,doc.id);
  const initial=await localChange(S,k,r=>{
    if(r?.deleted)return r;
    if(r?.deleting)throw Error('Exclusão em andamento.');
    if(r?.pending){
      if(!r.base&&!r.flight)return {...r,pending:false,deleted:true,error:''};
      throw Error('Há contagens pendentes. Sincronize antes de excluir.');
    }
    if(!navigator.onLine)throw Error('Conecte-se para excluir um inventário já enviado ao servidor.');
    return {...(r||{key:k,uid:String(u),base:null,desired:{doc,items:[]},rev:0,pending:false,error:''}),deleting:true};
  });
  if(initial.deleted)return;
  try{
    const token=currentToken();
    let snapshot=initial.base;
    if(!snapshot){
      try{snapshot=await remote(u,doc.id);}catch(e){if(e.status!==404)throw e;}
    }
    const res=await timedFetch(API+'/entities/Inventario/offline/'+encodeURIComponent(doc.id),{
      method:'DELETE',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({base:snapshot})
    },10000);
    const data=await res.json().catch(()=>null);
    if(!res.ok||data?.success!==true)throw Error(typeof data?.detail==='string'?data.detail:'Não foi possível confirmar a exclusão.');
    await localChange(S,k,r=>({...r,deleted:true,deleting:false,pending:false,error:''}));
  }catch(e){
    await localChange(S,k,r=>r?{...r,deleting:false}:r);
    throw e;
  }
}
export async function requireSyncedInventory(u,id){
  if(!navigator.onLine)throw Error('Conecte-se para aplicar ajustes de estoque.');
  await syncInventories(u);
  const r=await localGet(S,key(u,id));
  if(!r||r.pending||r.error||r.deleted||r.deleting)throw Error('Aguarde a sincronização antes de ajustar o estoque.');
  const fresh=await remote(u,id);
  if(fresh.doc.status!=='concluido'||fresh.doc.updated_date!==r.base?.doc.updated_date||JSON.stringify(fresh.items.map(i=>[i.id,i.updated_date]))!==JSON.stringify(r.base.items.map(i=>[i.id,i.updated_date])))throw Error('Inventário alterado no servidor. Confira antes de ajustar.');
  return fresh.doc;
}
