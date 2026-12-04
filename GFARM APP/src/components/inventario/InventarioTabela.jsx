export const inventoryQty = (v,unidade) => v == null ? '—' : Number(v).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:6})+' '+(unidade||'un');
export const inventoryDiff = (v,unidade) => v == null ? '—' : (v>0?'+':'')+inventoryQty(Math.abs(v)<0.0001?0:v,unidade);

export default function InventarioTabela({rows,renderCount,reference='Saldo do sistema',loading=false}){
  return <div className="min-w-0 overflow-auto rounded-lg border border-foreground/10 max-h-[65vh]">
    <table className="w-full min-w-[660px] border-separate border-spacing-0 text-xs">
      <thead className="sticky top-0 z-10 bg-card">
        <tr>{['Nome do produto','Depósito','Quantidade contada','Quantidade atual','Diferença'].map((label,i)=>
          <th key={label} title={i===3?reference:undefined} className={'border-b border-r border-foreground/10 last:border-r-0 px-2.5 py-2 font-semibold '+(i<2?'text-left':'text-right')}>{label}</th>)}</tr>
      </thead>
      <tbody>{loading?<tr><td colSpan={5} className="p-6 text-center text-muted-foreground">Carregando contagens...</td></tr>:rows.length===0?<tr><td colSpan={5} className="p-6 text-center text-muted-foreground">Nenhum produto encontrado.</td></tr>:rows.map(row=>
        <tr key={row.produto_id} className="even:bg-primary/[.025] hover:bg-primary/[.045]">
          <td className="w-[35%] border-b border-r border-foreground/[.08] px-2.5 py-1.5 font-medium">{row.nome||'—'}</td>
          <td className="w-[25%] border-b border-r border-foreground/[.08] px-2.5 py-1.5 text-muted-foreground">{row.deposito||'—'}</td>
          <td className="border-b border-r border-foreground/[.08] px-2.5 py-1.5 text-right tabular-nums">{renderCount?renderCount(row):inventoryQty(row.qtd_contada,row.unidade)}</td>
          <td className="border-b border-r border-foreground/[.08] px-2.5 py-1.5 text-right tabular-nums">{inventoryQty(row.qtd_sistema,row.unidade)}</td>
          <td className={'border-b border-foreground/[.08] px-2.5 py-1.5 text-right font-medium tabular-nums '+(row.divergencia==null?'text-muted-foreground':Math.abs(row.divergencia)<.0001?'text-muted-foreground':row.divergencia>0?'text-emerald-700':'text-rose-600')}>{inventoryDiff(row.divergencia,row.unidade)}</td>
        </tr>)}</tbody>
    </table>
  </div>;
}
