import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { calcularCustoEntrada } from '@/lib/custoEntrada.mjs';
import { parseQtd, formatMoeda } from '@/lib/format';

const fmt = (n, min, max) => n == null ? '' : n.toLocaleString('pt-BR', { minimumFractionDigits:min, maximumFractionDigits:max, useGrouping:false });

export default function CustoEntradaFields({ form, setForm, produto, prefix = 'mv' }) {
  const custo = calcularCustoEntrada(form, parseQtd(form.quantidade));
  const modo = form.custoModo === 'total' ? 'total' : 'unitario';
  const texto = form.custoTexto ?? '';
  const change = (custoModo, custoTexto) => setForm(prev => ({...prev,custoModo,custoTexto}));
  const unitario = modo === 'unitario' ? texto : fmt(custo.unitario,2,6);
  const total = modo === 'total' ? texto : fmt(custo.total,2,2);
  return <div className="space-y-1.5">
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <div className="space-y-1">
        <Label htmlFor={prefix+'-custo-unitario'}>Valor unitário (R$){produto?.unidade ? ' / '+produto.unidade : ''}</Label>
        <Input id={prefix+'-custo-unitario'} inputMode="decimal" type="text" value={unitario} placeholder="0,00" onChange={e=>change('unitario',e.target.value)} aria-invalid={!!custo.erro} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={prefix+'-custo-total'}>Valor total do produto (R$)</Label>
        <Input id={prefix+'-custo-total'} inputMode="decimal" type="text" value={total} placeholder="0,00" onChange={e=>change('total',e.target.value)} aria-invalid={!!custo.erro} />
      </div>
    </div>
    {custo.erro ? <p role="alert" className="text-xs text-destructive">{custo.erro}</p> : !texto.trim() ? <p className="text-xs text-muted-foreground">Sem valor informado: usa o custo médio vigente no motor{produto ? ' (atual: '+formatMoeda(produto.custo_unitario)+'/'+(produto.unidade||'un')+')' : ''}.</p> : <p className="text-xs text-muted-foreground">O custo informado será contabilizado pelo motor de estoque.</p>}
  </div>;
}
