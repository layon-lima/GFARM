import { useState } from 'react';
import { Filter } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

const fields = {
  imagem: ['imagem','single'], nome: ['nome','text'], codigo: ['codigo','text'],
  referencia: ['referencia','text'], quantidade: ['quantidade','range'],
  unidade: ['unidade','multi'], reservado: ['reservado','range'], disponivel: ['disponivel','range'],
  valor_unit: ['valor_unit','range'], valor_total: ['valor_total','range'],
  setor: ['setor_id','multi'], deposito: ['deposito_id','multi'],
  maquina: ['maquina_id','multi'], gaveta: ['gaveta_id','multi'], status: ['estoque','single'],
};
const filled = value => Array.isArray(value) ? value.length > 0 : String(value ?? '').trim() !== '';
export const hasStockFilters = filtros => Object.values(filtros).some(filled);
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
function optionsFor(key, data) {
  const format = (rows, fn) => (rows || []).map(r => ({ value:r.id, label:fn(r) || String(r.id) }));
  const combined = (a,b) => [a,b].filter(Boolean).join(' — ');
  const options = {
    setor_id: format(data.setores, r=>r.nome),
    deposito_id: format(data.depositos, r=>combined(r.numero,r.nome)),
    maquina_id: format(data.maquinas, r=>combined(r.codigo,r.nome)),
    gaveta_id: format(data.gavetas, r=>combined(r.codigo,r.descricao)),
    unidade: [...new Set((data.produtos || []).map(p=>p.unidade).filter(Boolean))].map(v=>({value:v,label:v})),
    estoque: [{value:'ALTO',label:'Alto'},{value:'BAIXO',label:'Baixo'},{value:'ZERADO',label:'Zerado'}],
    imagem: [{value:'com',label:'Com imagem'},{value:'sem',label:'Sem imagem'}],
  };
  return (options[key] || []).sort((a,b)=>a.label.localeCompare(b.label,'pt-BR',{numeric:true}));
}

export default function StockColumnFilter({ column, filtros, setFiltros, data }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const field = fields[column.key];
  if (!field) return null;
  const [key,type] = field;
  const keys = type === 'range' ? [key+'_min',key+'_max'] : [key];
  const active = keys.some(k=>filled(filtros[k]));
  const set = (k,v) => setFiltros(prev=>({...prev,[k]:v}));
  const clear = () => setFiltros(prev=>({...prev,...Object.fromEntries(keys.map(k=>[k,type==='multi'?[]:'']))}));
  const selection = Array.isArray(filtros[key]) ? filtros[key] : [];
  const options = ['multi','single'].includes(type) ? optionsFor(key,data).filter(o=>norm(o.label).includes(norm(query))) : [];
  return <Popover open={open} onOpenChange={v=>{setOpen(v);if(!v)setQuery('');}}>
    <PopoverTrigger asChild>
      <button type="button" title={'Filtrar '+column.label+(active?' (ativo)':'')} aria-label={'Filtrar '+column.label} aria-expanded={open}
        className={'flex h-6 w-6 shrink-0 items-center justify-center rounded border transition-colors focus-visible:ring-2 focus-visible:ring-ring '+(active?'border-primary/25 bg-primary/10 text-primary':'border-transparent text-muted-foreground hover:border-border/50 hover:bg-accent/60 hover:text-foreground')}>
        <Filter className={'h-3.5 w-3.5 '+(active?'fill-current':'')} />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" className="gfarm-stock-filter-popover gfarm-stock-glass-popover w-64 max-w-[calc(100vw-24px)] space-y-2 p-2.5" onKeyDown={e=>{if(e.key==='Enter' && type==='text')setOpen(false);}}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold">Filtrar {column.label}</span>
        {active && <button type="button" onClick={clear} className="text-xs text-primary underline">Limpar</button>}
      </div>
      {type==='text' && <Input autoComplete="off" className="h-8" placeholder={'Buscar '+column.label.toLowerCase()+'...'} value={filtros[key] || ''} onChange={e=>set(key,e.target.value)} />}
      {type==='range' && <div className="grid grid-cols-2 gap-2">
        {keys.map((k,i)=><label key={k} className="space-y-1 text-xs">{i===0?'Mínimo':'Máximo'}<Input className="h-8" inputMode="decimal" value={filtros[k] || ''} onChange={e=>set(k,e.target.value)} /></label>)}
      </div>}
      {type==='multi' && <>
        <Input className="h-8" placeholder="Buscar opções..." value={query} onChange={e=>setQuery(e.target.value)} />
        <div className="max-h-52 overflow-auto space-y-0.5">
          <label className="flex items-center gap-2 rounded px-1 py-1.5 text-xs hover:bg-accent"><input type="checkbox" checked={!selection.length} onChange={clear} className="accent-primary" /> Todos</label>
          {options.map(o=><label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 text-xs hover:bg-accent"><input type="checkbox" className="accent-primary" checked={selection.includes(o.value)} onChange={e=>setFiltros(prev=>{const arr=Array.isArray(prev[key])?prev[key]:[];return {...prev,[key]:e.target.checked?[...new Set([...arr,o.value])]:arr.filter(v=>v!==o.value)};})} /><span className="min-w-0 break-words">{o.label}</span></label>)}
          {!options.length && <p className="p-1 text-xs text-muted-foreground">Nenhuma opção.</p>}
        </div>
      </>}
      {type==='single' && <div className="space-y-0.5">
        {[{value:'',label:'Todos'},...options].map(o=><button key={o.value} type="button" onClick={()=>{set(key,o.value);setOpen(false);}} className={'block w-full rounded px-2 py-1.5 text-left text-xs hover:bg-accent '+((filtros[key]||'')===o.value?'bg-primary/10 font-semibold text-primary':'')}>{o.label}</button>)}
      </div>}
      {type!=='single' && <Button type="button" size="sm" className="gfarm-stock-filter-done h-8 w-full" onClick={()=>setOpen(false)}>Concluir</Button>}
    </PopoverContent>
  </Popover>;
}
