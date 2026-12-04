// Count corrections are absolute snapshots, not stock movements.
export function parseCountAmount(raw) {
  const s=String(raw??'').trim();
  if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/.test(s) && !/^\d+\.\d+$/.test(s))return null;
  const normalized=s.includes(',')?s.replace(/\./g,'').replace(',','.'):
    /^\d{1,3}(?:\.\d{3})+$/.test(s)?s.replace(/\./g,''):s;
  const n=Number(normalized);
  return Number.isFinite(n)&&n>=0?n:null;
}
export function revisedQuantity(current,mode,amount){
  if(!Number.isFinite(current)||current<0||!Number.isFinite(amount)||amount<0||!['add','replace'].includes(mode))throw Error('Quantidade inválida.');
  if(mode==='add'&&amount===0)throw Error('Informe uma quantidade adicional maior que zero.');
  const result=mode==='add'?Number((current+amount).toPrecision(15)):amount;
  if(!Number.isFinite(result)||result<0)throw Error('Quantidade inválida.');
  return result;
}
export function reviseCountSnapshot(snapshot,{produtoId,gavetaId=null,mode,amount,expected,responsavel,data}){
  const prior=snapshot.items.find(i=>i.produto_id===produtoId);
  if(!prior)throw Error('Contagem não encontrada. Reabra o inventário.');
  const criteria=JSON.parse(snapshot.doc.criterios||'{}');
  const byDrawer=criteria.modo_contagem==='gaveta';
  if(byDrawer!==(gavetaId!==null))throw Error('Modo de contagem alterado. Reabra o inventário.');
  let current=Number(prior.qtd_contada),doc=snapshot.doc,total;
  if(byDrawer){
    const groups=criteria.progresso_gavetas||{};
    const group=groups[gavetaId];
    if(!group||!Object.prototype.hasOwnProperty.call(group,produtoId))throw Error('Contagem desta gaveta não encontrada.');
    current=Number(group[produtoId]);
    if(current!==expected)throw Error('A contagem foi alterada. Reabra o inventário e confira.');
    const quantity=revisedQuantity(current,mode,amount);
    const next={...groups,[gavetaId]:{...group,[produtoId]:quantity}};
    total=Object.values(next).reduce((sum,g)=>sum+Number(g?.[produtoId]??0),0);
    if(!Number.isFinite(total)||total<0)throw Error('Total por gaveta inválido.');
    total=Number(total.toPrecision(15));
    doc={...doc,criterios:JSON.stringify({...criteria,progresso_gavetas:next})};
  }else{
    if(current!==expected)throw Error('A contagem foi alterada. Reabra o inventário e confira.');
    total=revisedQuantity(current,mode,amount);
  }
  return {doc,items:snapshot.items.map(i=>i.produto_id===produtoId?{...i,qtd_contada:total,responsavel,data}:i)};
}
