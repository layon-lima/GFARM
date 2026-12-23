import { useMemo, useState } from 'react';
import { CheckCircle2, FileText, AlertTriangle, MinusCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import SearchSelect from '@/components/SearchSelect';
import EscolherProdutoDaNota from '@/components/movimentacoes/EscolherProdutoDaNota';
import NovoProdutoDaNota from '@/components/movimentacoes/NovoProdutoDaNota';
import { encontrarProdutoExatoDaNota } from '@/lib/correspondenciaProdutoNfe';
import { conferirItem, dadosFiscais, destinosDoProduto, validarPrecosAgrupados } from '@/lib/conferenciaMovimentosNfe';

const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const preco = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 10 });
const qtd = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 6 });
const dinheiro = (valor, fmt = moeda) => Number.isFinite(valor) ? fmt.format(valor) : '—';
const dataBR = data => data?.slice(0, 10).split('-').reverse().join('/') || '—';
const documento = n => (n || '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  .replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');

function Dado({ label, children, className = '' }) {
  return <div className={`min-w-0 ${className}`}>
    <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
    <div className="break-words text-sm font-semibold tabular-nums">{children}</div>
  </div>;
}

function Cabecalho({ nota, campos, alterar }) {
  const adicionais = [['Frete', nota.frete], ['Desconto', nota.desconto], ['Seguro', nota.seguro],
    ['IPI', nota.ipi], ['Outras despesas', nota.outros]].filter(([, valor]) => valor > 0);
  return <section aria-label="Dados da NF-e" className="space-y-2 rounded-xl border bg-card p-3">
    <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-12">
      <label className="min-w-0 text-xs font-medium md:col-span-2">Número da NF
        <Input className="mt-1 h-8" value={campos.nNF} onChange={e => alterar('nNF', e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-x-3 md:col-span-3 xl:col-span-2">
        <Dado label="Série">{nota.serie || '—'}</Dado>
        <Dado label="Emissão">{dataBR(nota.dhEmi)}</Dado>
      </div>
      <label className="col-span-2 min-w-0 text-xs font-medium md:col-span-7 xl:col-span-4">Fornecedor
        <span className="ml-2 font-normal text-muted-foreground">{documento(nota.documentoEmitente)}</span>
        <Input className="mt-1 h-8" value={campos.emitente} onChange={e => alterar('emitente', e.target.value)} />
      </label>
      <label className="col-span-2 min-w-0 text-xs font-medium md:col-span-12 xl:col-span-4">Chave de acesso
        <Input className="mt-1 h-8 font-mono text-xs" inputMode="numeric" value={campos.chave}
          readOnly={!!nota.chave} onChange={e => alterar('chave', e.target.value.replace(/\s/g, ''))} />
      </label>
    </div>
    <div className="grid grid-cols-2 gap-2 border-t pt-2 md:grid-cols-[2fr_1fr_1fr]">
      <Dado label="Destinatário" className="col-span-2 md:col-span-1">{nota.destinatario || '—'}
        <span className="ml-2 text-xs font-normal text-muted-foreground">{documento(nota.documentoDestinatario)}</span>
      </Dado>
      <Dado label="Total dos produtos">{dinheiro(nota.totalProdutos)}</Dado>
      <Dado label="Total da nota" className="text-primary">{dinheiro(nota.valorNota)}</Dado>
    </div>
    {!!adicionais.length && <div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-1.5 text-xs tabular-nums text-muted-foreground">
      {adicionais.map(([label, valor]) => <span key={label}>{label}: {dinheiro(valor)}</span>)}
    </div>}
  </section>;
}

function DetalheFiscal({ item }) {
  const calculado = item.vProd == null && item.vUnCom != null;
  const unitario = item.vUnCom ?? (item.vProd == null ? null : item.vProd / item.qCom);
  const total = calculado ? unitario * item.qCom : item.vProd;
  const detalhes = [item.cProd && `Cód. ${item.cProd}`, item.NCM && `NCM ${item.NCM}`, item.CFOP && `CFOP ${item.CFOP}`,
    item.qTrib && item.uTrib && (item.uTrib !== item.uCom || item.qTrib !== item.qCom) && `Tributável: ${qtd.format(item.qTrib)} ${item.uTrib}`,
    item.vDesc > 0 && `Desconto: ${dinheiro(item.vDesc)}`, item.vFrete > 0 && `Frete: ${dinheiro(item.vFrete)}`,
    item.lote && `Lote ${item.lote}`, item.validade && `Validade ${dataBR(item.validade)}`].filter(Boolean);
  return <div className="rounded-lg border border-border/70 bg-muted/30 p-2.5">
    <div className="grid grid-cols-2 items-start gap-x-3 gap-y-1.5 md:grid-cols-[2fr_1fr_1fr_1fr]">
      <Dado label="Produto da NF-e" className="col-span-2 md:col-span-1">{item.xProd || item.cProd}</Dado>
      <Dado label="Quantidade fiscal">{qtd.format(item.qCom)} {item.uCom}</Dado>
      <Dado label={item.vUnCom == null && unitario != null ? 'Valor unitário calculado' : 'Valor unitário'}>
        {dinheiro(unitario, preco)}{unitario != null && ` / ${item.uCom}`}
      </Dado>
      <Dado label={calculado ? 'Valor total calculado' : 'Valor total'}>{dinheiro(total)}</Dado>
    </div>
    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 break-words border-t pt-1.5 text-[11px] text-muted-foreground">
      {detalhes.map(txt => <span key={txt}>{txt}</span>)}
      {item.rastros?.length > 1 && item.rastros.map((r, i) => <span key={i}>
        Lote {r.lote || '—'} · {r.quantidade ?? '—'} {item.uCom} · Validade {dataBR(r.validade)}
      </span>)}
    </div>
  </div>;
}

function ResumoCusto({ linha }) {
  const { produto, item, conferencia: c } = linha;
  const unidade = produto?.unidade || item.uCom;
  const { medio, custo, valor } = c;
  return <div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5">
    <div className="grid grid-cols-2 gap-2">
      <Dado label={`Custo da entrada / ${unidade}`} className="text-primary">{dinheiro(custo, preco)}</Dado>
      <Dado label={`Média atual / ${unidade}`}>{dinheiro(medio, preco)}</Dado>
      <Dado label="Entra no estoque">{produto && c.base > 0 && !c.erro ? `${qtd.format(c.base)} ${unidade}` : '—'}</Dado>
      <Dado label="Valor da entrada">{dinheiro(valor)}</Dado>
    </div>
    <p className="mt-1.5 border-t border-primary/15 pt-1.5 text-[11px] text-muted-foreground">
      {c.semPreco ? 'Sem preço fiscal. O Gfarm usa a média vigente ou deixa o custo pendente se não houver média.' :
        'Preço da NF-e. O Gfarm recalcula a média ponderada ao confirmar.'}
    </p>
  </div>;
}

function Local({ titulo, options, onChange, ...props }) {
  return <div className="min-w-0 space-y-1 text-xs font-medium">
    <div>{titulo}</div>
    <SearchSelect {...props} options={options} className="h-9 min-w-0 text-xs"
      onChange={id => onChange(id === 'all' ? '' : id)} />
  </div>;
}

function ItemNota({ linha, cadastros, trocar, selecionar, cadastrar, podeCadastrar, onReload }) {
  const { item, dados, produto, edicao: e, conferencia: c } = linha;
  const { produtos, setores, depositos, gavetas, maquinas } = cadastros;
  const pesquisar = busca => trocar({ ...destinosDoProduto(null, item, cadastros), busca, manual: true });
  const inativo = !produto || !e.deposito_id;
  const aviso = c.erro || (c.semPreco ? 'Preço não informado na NF-e' : 'Pronto para entrada');
  const Status = e.ignorar ? MinusCircle : c.erro || c.semPreco ? AlertTriangle : CheckCircle2;
  return <article className="min-w-0 space-y-2 rounded-xl border bg-card p-3 shadow-sm">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <span className="font-semibold">Item {item.nItem}</span>
      <span className={`flex min-w-0 items-center gap-1 ${e.ignorar ? 'text-muted-foreground' : c.erro || c.semPreco ? 'text-amber-800' : 'text-emerald-700'}`}>
        <Status className="h-3.5 w-3.5 shrink-0" />{e.ignorar ? 'Fora desta entrada' : aviso}
      </span>
      <label className="ml-auto flex cursor-pointer items-center gap-1.5">
        <input type="checkbox" checked={!!e.ignorar} onChange={ev => trocar({ ignorar: ev.target.checked })} />Ignorar item
      </label>
    </div>
    <DetalheFiscal item={item} />
    {!e.ignorar && <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,2.5fr)_minmax(300px,1fr)]">
      <div className="grid min-w-0 grid-cols-1 items-start gap-x-2.5 gap-y-2 sm:grid-cols-2 lg:grid-cols-12">
        <div className="min-w-0 sm:col-span-2 lg:col-span-5">
          <EscolherProdutoDaNota dados={dados} produtos={produtos} setores={setores} onReload={onReload}
            selecionado={produto} busca={e.busca} identificacao={e.manual ? 'manual' : 'automatico'}
            onSearch={pesquisar} onClear={() => pesquisar('')} onSelect={selecionar}
            onCreate={cadastrar} podeCadastrar={podeCadastrar} />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <Local titulo="Depósito de destino *" value={e.deposito_id} placeholder="Buscar depósito…"
            quickCreate={produto ? { type:'deposito', setorId:produto.setor_id } : null}
            disabled={!produto} allLabel="Selecione" onChange={id => trocar({ deposito_id:id, maquina_id:'', gaveta_id:'' })}
            options={depositos.filter(d => !produto?.setor_id || d.setor_id === produto.setor_id)
              .map(d => ({ value:d.id, label:[d.numero, d.nome].filter(Boolean).join(' · ') }))} />
        </div>
        <div className="min-w-0 lg:col-span-3">
          <Local titulo="Gaveta" value={e.gaveta_id} disabled={inativo} allLabel="Sem gaveta" placeholder="Buscar gaveta…"
            quickCreate={inativo ? null : { type:'gaveta', depositoId:e.deposito_id }}
            onChange={id => trocar({ gaveta_id:id })}
            options={gavetas.filter(g => g.deposito_id === e.deposito_id).map(g => ({ value:g.id, label:g.codigo || g.nome }))} />
        </div>
        <label className="min-w-0 space-y-1 text-xs font-medium lg:col-span-3">
          <span>Quantidade recebida ({item.uCom})</span>
          <Input inputMode="decimal" className="h-9 tabular-nums" value={e.quantidade} onChange={ev => trocar({ quantidade:ev.target.value })} />
        </label>
        <label className="min-w-0 space-y-1 text-xs font-medium lg:col-span-3">
          <span>{produto ? `Conversão · 1 ${item.uCom} em ${produto.unidade}` : 'Fator de conversão'}</span>
          <Input disabled={!produto || c.padrao != null} placeholder={produto ? 'Informe o fator' : '—'}
            value={c.padrao == null ? e.fator : qtd.format(c.padrao)} inputMode="decimal" className="h-9 tabular-nums"
            onChange={ev => trocar({ fator:ev.target.value })} />
        </label>
        <div className="min-w-0 lg:col-span-3">
          <Local titulo="Máquina" value={e.maquina_id} disabled={inativo} placeholder="Buscar máquina…" allLabel="Sem máquina"
            onChange={id => trocar({ maquina_id:id })}
            options={maquinas.filter(m => m.deposito_id === e.deposito_id).map(m => ({ value:m.id, label:[m.codigo, m.nome].filter(Boolean).join(' — ') }))} />
        </div>
        <label className="min-w-0 space-y-1 text-xs font-medium lg:col-span-3">
          <span>Referência</span><Input value={e.codigo_referencia} disabled={!produto} className="h-9"
            onChange={ev => trocar({ codigo_referencia:ev.target.value })} />
        </label>
        {c.exigeValidade && <label className="min-w-0 space-y-1 text-xs font-medium lg:col-span-4">
          <span>Validade * · lote interno automático</span>
          <Input type="date" className="h-9" value={e.validade} onChange={ev => trocar({ validade:ev.target.value })} />
        </label>}
      </div>
      <ResumoCusto linha={linha} />
    </div>}
  </article>;
}

export default function NfePreviewDialog({ open, nfeInfo: nota, produtos, setores, maquinas, gavetas,
  depositos, importing, podeCadastrar, onReload, onClose, onConfirm }) {
  const [campos, setCampos] = useState({ nNF:nota.nNF, emitente:nota.emitente, chave:nota.chave });
  const [edicoes, setEdicoes] = useState({});
  const [criando, setCriando] = useState(null);
  const [criados, setCriados] = useState([]);
  const [ciente, setCiente] = useState(false);
  const todos = useMemo(() => [...criados.filter(p => !produtos.some(x => x.id === p.id)), ...produtos], [produtos, criados]);
  const cadastros = { produtos:todos, setores, depositos, maquinas, gavetas };
  const originais = useMemo(() => nota.items.map((item, i) => {
    const dados = dadosFiscais(nota, item, i);
    return { dados, item, automatico:encontrarProdutoExatoDaNota(dados, todos) };
  }), [nota, todos]);
  const linhas = originais.map(({ dados, item, automatico }, i) => {
    const ajuste = edicoes[i] || {};
    const produto = ajuste.manual ? todos.find(p => p.id === ajuste.produto_id) : automatico;
    const edicao = {
      ...destinosDoProduto(produto, item, cadastros),
      quantidade: String(item.qCom).replace('.', ','), validade:item.validade || '', ...ajuste,
    };
    return { item, dados, produto, edicao, conferencia:conferirItem(item, dados, edicao, produto, cadastros) };
  });
  const incluir = linhas.filter(l => !l.edicao.ignorar);
  const ignorados = linhas.length - incluir.length;
  const pendentes = incluir.filter(l => l.conferencia.erro).length;
  const parcial = ignorados || incluir.some(l => l.conferencia.quantidade < l.item.qCom);
  const semPreco = incluir.some(l => l.conferencia.semPreco);
  const chave = campos.chave.trim();
  const aviso = !campos.emitente.trim() || !campos.nNF.trim() ? 'Preencha o número e o fornecedor.' :
    !/^\d{44}$/.test(chave) ? 'Confira os 44 dígitos da chave.' :
    Number(chave.slice(25, 34)) !== Number(campos.nNF) ? 'Número da nota diferente da chave.' : validarPrecosAgrupados(incluir);
  const pronto = !aviso && incluir.length && !pendentes && (!(parcial || semPreco) || ciente);

  function trocar(i, patch) {
    setCiente(false);
    setEdicoes(prev => ({ ...prev, [i]:{ ...prev[i], ...patch } }));
  }
  function selecionar(i, produto) {
    trocar(i, { ...destinosDoProduto(produto, linhas[i].item, cadastros), manual:true, busca:undefined });
  }

  return <Dialog open={open} onOpenChange={aberto => { if (!aberto && !importing) onClose(); }}>
    <DialogContent className="flex max-h-[96dvh] w-[97vw] max-w-[1570px] flex-col gap-0 overflow-hidden p-0"
      onPointerDownOutside={ev => ev.preventDefault()} onOpenAutoFocus={ev => ev.preventDefault()}>
      <DialogHeader className="shrink-0 border-b px-4 py-3 pr-12 text-left">
        <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
          <FileText className="h-4 w-4 text-primary" />Conferir NF-e
          <span className="rounded-md bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary">{nota.formato}</span>
        </DialogTitle>
        <DialogDescription className="text-xs">Confira os valores e o destino de cada item antes de dar entrada no estoque.</DialogDescription>
      </DialogHeader>
      <fieldset disabled={importing} className="min-h-0 min-w-0 overflow-y-auto bg-muted/15 p-2.5 scrollbar-thin sm:p-3">
        <div className="space-y-2.5">
          <Cabecalho nota={nota} campos={campos} alterar={(k,v) => setCampos(prev => ({ ...prev, [k]:v }))} />
          {aviso && <p role="alert" className="text-xs text-amber-800">{aviso}</p>}
          {linhas.map((linha, i) => <ItemNota key={i} linha={linha} cadastros={cadastros}
            trocar={patch => trocar(i, patch)} selecionar={p => selecionar(i, p)} cadastrar={() => setCriando(i)}
            podeCadastrar={podeCadastrar} onReload={onReload} />)}
          {!!(parcial || semPreco) && !!incluir.length && !pendentes && <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
            <input type="checkbox" checked={ciente} onChange={ev => setCiente(ev.target.checked)} />
            <span>{parcial ? 'Confirmo a entrada parcial. Não será possível importar a mesma chave de novo para completar o saldo. ' : ''}
              {semPreco && 'Conferi os itens sem preço e aceito o uso da média vigente ou custo pendente.'}</span>
          </label>}
        </div>
      </fieldset>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t bg-card px-3 py-2.5">
        <span role="status" className="mr-auto text-xs font-medium text-muted-foreground">
          {incluir.length - pendentes} de {linhas.length} para entrada
          {!!pendentes && ` · ${pendentes} a revisar`}{!!ignorados && ` · ${ignorados} ignorado(s)`}
        </span>
        <Button variant="outline" disabled={importing} onClick={onClose}>Cancelar</Button>
        <Button disabled={!pronto || importing} onClick={() => onConfirm(linhas, campos)}>
          {importing ? 'Registrando…' : `Confirmar entrada (${incluir.length - pendentes})`}
        </Button>
      </footer>
      {criando != null && <NovoProdutoDaNota item={{ dados:linhas[criando].dados }} setores={setores} produtos={todos}
        depositos={depositos} gavetas={gavetas} onClose={() => setCriando(null)} onCreated={p => {
          setCriados(prev => [...prev.filter(x => x.id !== p.id), p]);
          selecionar(criando, p);
          setCriando(null);
        }} />}
    </DialogContent>
  </Dialog>;
}
