import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Download } from 'lucide-react';
import { parseInventarioCriterios } from '@/lib/inventario';
import { useToast } from '@/components/ui/use-toast';
import InventarioTabela from './InventarioTabela';
import { exportarInventarioPDF } from '@/lib/inventarioPdf';

export default function InventarioDetalhe({inventario,depositos=[],setores=[],open,onOpenChange}){
  const {toast}=useToast();
  let itens=[],invalid=false;
  try{itens=JSON.parse(inventario?.itens||'[]');if(!Array.isArray(itens))throw Error();}catch{itens=[];invalid=true;}
  const criterios=parseInventarioCriterios(inventario);
  const dep=depositos.find(d=>d.id===criterios.deposito_id);
  const deposito=dep?[dep.numero,dep.nome].filter(Boolean).join(' · '):(criterios.deposito_id?'Depósito não encontrado':'Inventário legado');
  const rows=itens.map(i=>({...i,deposito})).sort((a,b)=>String(a.nome||'').localeCompare(String(b.nome||''),'pt-BR'));
  const reference='Saldo do sistema registrado no fechamento';
  const exportar=()=>{try{exportarInventarioPDF({inventario,rows,reference,concluido:true});}catch(e){toast({variant:'destructive',title:'Erro ao exportar PDF',description:e.message});}};
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="flex max-h-[94vh] max-w-[1180px] flex-col gap-0 overflow-hidden p-0">
      <div className="flex items-center justify-between gap-3 border-b px-3 py-3 pr-11">
        <div className="min-w-0"><DialogTitle className="text-base">{inventario?.numero||'Inventário'}</DialogTitle>
          <p className="text-xs text-muted-foreground">{deposito} · {rows.length} itens · {inventario?.total_divergencias||0} divergências</p></div>
        <Button variant="outline" size="sm" onClick={exportar} disabled={invalid||!inventario} className="gap-1.5"><Download className="h-4 w-4"/> Exportar PDF</Button>
      </div>
      <div className="min-h-0 overflow-auto p-3">
        <p className="mb-2 text-xs text-muted-foreground">{reference}. O histórico não muda com movimentações posteriores.</p>
        {invalid?<p role="alert" className="text-sm text-destructive">Não foi possível ler o resultado registrado.</p>:<InventarioTabela rows={rows} reference={reference}/>}
      </div>
    </DialogContent>
  </Dialog>;
}
