import { useState } from 'react';
import { Droplet, Check, X, ImageIcon, Clock, Loader2 } from 'lucide-react';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { formatQtd } from '@/lib/format';
function fmtData(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
import {
  Dialog, DialogContent, DialogTitle,
} from '@/components/ui/dialog';

// Preview integral: nunca recorta os números do painel para encaixar a foto.
function FotoConferencia({ url, onExpand }) {
  const [erro, setErro] = useState(false);

  if (!url || erro) {
    return (
      <div className="flex min-h-20 items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/30 p-3 text-xs text-muted-foreground md:min-h-28">
        <ImageIcon className="h-5 w-5 shrink-0" />
        {erro ? 'Foto indisponível' : 'Sem foto do painel'}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onExpand(url)}
      aria-label="Ampliar foto do painel do abastecedor"
      title="Clique para ampliar"
      className="relative flex w-full cursor-zoom-in items-center justify-center overflow-hidden rounded-lg border bg-muted/30 p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <img
        src={url}
        alt="Painel do abastecedor"
        onError={() => setErro(true)}
        className="h-36 w-full rounded-md object-contain md:h-[220px]"
      />
    </button>
  );
}

// Lista de abastecimentos pendentes para confirmação por usuário autorizado.
// A baixa do estoque só acontece ao confirmar aqui.
export default function AbastecimentoPendentes({
  pendentes,
  maquinas,
  produtos,
  savingId,
  onConfirm,
  onCancel,
}) {
  const [fotoAmpliada, setFotoAmpliada] = useState(null);

  if (pendentes.length === 0) {
    return (
      <Card className="p-8 text-center text-muted-foreground">
        <Clock className="w-8 h-8 mx-auto mb-2 opacity-40" />
        <p>Nenhum abastecimento aguardando confirmação.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {pendentes.map((abast) => {
        const maquina = maquinas.find((m) => m.id === abast.maquina_id);
        const produto = produtos.find((p) => p.id === abast.produto_id);
        const data = fmtData(abast.data);
        const busy = savingId === abast.id;
        return (
          <Card key={abast.id} className="gfarm-abast-review grid min-w-0 gap-3 p-3 md:grid-cols-2 md:grid-rows-[1fr_auto] md:gap-x-4">
            <div className="min-w-0 md:col-start-1 md:row-start-1 md:self-start">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 break-words font-semibold">{maquina?.nome || 'Máquina removida'}</span>
                {maquina && <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{maquina.codigo}</span>}
                <Badge variant="secondary" className="bg-amber-100 text-amber-800 hover:bg-amber-100">Pendente</Badge>
              </div>
              <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-muted-foreground">
                <Droplet className="h-4 w-4 shrink-0 self-center" />
                <span>{produto?.nome || 'Combustível removido'}</span>
                <span className="text-lg font-semibold tabular-nums text-foreground">
                  {formatQtd(abast.quantidade)} {abast.unidade || produto?.unidade || 'un'}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Clock className="h-3.5 w-3.5 shrink-0" /> {data}
                {abast.operador && <span>· {abast.operador}</span>}
              </div>
            </div>

            <div className="min-w-0 md:col-start-2 md:row-start-1 md:row-span-2">
              <FotoConferencia
                key={abast.foto_url || 'sem-foto'}
                url={resolveMediaUrl(abast.foto_url)}
                onExpand={setFotoAmpliada}
              />
            </div>

            <div className="flex min-w-0 gap-2 md:col-start-1 md:row-start-2 md:self-end">
              <Button size="sm" className="min-w-0 flex-1" disabled={busy} onClick={() => onConfirm(abast)}>
                {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Check className="h-4 w-4 mr-1" />}
                Confirmar baixa
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onCancel(abast)}>
                <X className="h-4 w-4 mr-1" />
                Cancelar
              </Button>
            </div>
          </Card>
        );
      })}

      <Dialog open={!!fotoAmpliada} onOpenChange={(o) => !o && setFotoAmpliada(null)}>
        <DialogContent className="max-w-4xl p-3">
          <DialogTitle className="sr-only">Foto do painel</DialogTitle>
          {fotoAmpliada && <img src={fotoAmpliada} alt="Painel do abastecedor" className="max-h-[82dvh] w-full rounded-lg object-contain" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
