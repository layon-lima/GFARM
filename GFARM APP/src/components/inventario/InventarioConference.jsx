import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import InventarioTabela, { inventoryQty } from './InventarioTabela';
import { exportarInventarioPDF } from '@/lib/inventarioPdf';
import { parseCountAmount } from '@/lib/inventoryCountRevision.mjs';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import SearchSelect from '@/components/SearchSelect';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  Download,
  FolderOpen,
  RefreshCw,
  Save,
  Search,
  Warehouse,
} from 'lucide-react';
import { api } from '@/api/apiClient';
import { useToast } from '@/components/ui/use-toast';
import { useBackHandler } from '@/hooks/useBackHandler';
import { formatQtd } from '@/lib/format';
import { getDisplayName } from '@/lib/userName';
import {
  aplicarAjusteInventario,
  buildCriteriosDescricao,
  criteriosKey,
  filterProdutosParaInventario,
  nextInventarioNumber,
  parseInventarioCriterios,
  qtdSistema,
} from '@/lib/inventario';

const emptyCriterios = {
  deposito_id: '',
  setor_id: '',
  gaveta_id: '',
  maquina_id: '',
};

function depositoLabel(deposito) {
  if (!deposito) return '—';
  return `${deposito.numero || ''}${deposito.numero && deposito.nome ? ' · ' : ''}${deposito.nome || ''}` || '—';
}

function maquinaLabel(maquina) {
  if (!maquina) return '—';
  return `${maquina.codigo || ''}${maquina.codigo && maquina.nome ? ' · ' : ''}${maquina.nome || ''}` || '—';
}

export default function InventarioConference({
  open,
  onOpenChange,
  setores = [],
  produtos = [],
  depositos = [],
  maquinas = [],
  gavetas = [],
  saldos = [],
  user,
  onSaved,
  initialInventarioId,
  onForaEstoque,
}) {
  const { toast } = useToast();
  const [step, setStep] = useState('criterios');
  const [criterios, setCriterios] = useState(emptyCriterios);
  const [inventario, setInventario] = useState(null);
  const [items, setItems] = useState([]);
  const [itemsReady,setItemsReady]=useState(false);
  const [itemError,setItemError]=useState(false);
  const [savingCount,setSavingCount]=useState(false);
  const saveLock=useRef(false);
  const [abertos, setAbertos] = useState([]);
  const [busca, setBusca] = useState('');
  const [ativoId, setAtivoId] = useState(null);
  const [qtdInput, setQtdInput] = useState('');
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [concluindo, setConcluindo] = useState(false);
  const [confirmConcluir, setConfirmConcluir] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [aplicando, setAplicando] = useState(false);
  const [aplicado, setAplicado] = useState(null);
  const inputRef = useRef(null);

  useBackHandler(open && step === 'criterios', () => handleClose(false));
  useBackHandler(open && step === 'documento', () => handleClose(false));
  useBackHandler(open && step === 'resultado', () => handleClose(false));
  useBackHandler(open && !!confirmConcluir, () => setConfirmConcluir(false));
  useBackHandler(open && !!aviso, () => setAviso(null));

  useEffect(() => {
    if (!open) return;

    if (initialInventarioId) {
      abrirDocumento(initialInventarioId);
      return;
    }

    setStep('criterios');
    carregarAbertos();
  }, [open, initialInventarioId]);

  useEffect(() => {
    if (!inventario) return undefined;

    let active = true;
    setItemsReady(false);setItemError(false);
    api.entities.InventarioItem.filter({ inventario_id: inventario.id })
      .then((rows) => {
        if (active) {setItems(rows || []);setItemsReady(true);}
      })
      .catch(() => {if(active)setItemError(true);});

    const unsub = api.entities.InventarioItem.subscribe((event) => {
      const rec = event.data;
      if (rec && rec.inventario_id !== inventario.id) return;

      setItems((prev) => {
        if (event.type === 'delete') return prev.filter((item) => item.id !== event.id);
        const exists = prev.some((item) => item.id === event.id);
        return exists
          ? prev.map((item) => (item.id === event.id ? rec : item))
          : [...prev, rec];
      });
    });

    return () => {
      active = false;
      unsub?.();
    };
  }, [inventario?.id]);

  const criteriosDoc = useMemo(
    () => (inventario ? parseInventarioCriterios(inventario) : criterios),
    [inventario, criterios]
  );

  const depositoAtual = useMemo(
    () => depositos.find((d) => d.id === criteriosDoc.deposito_id) || null,
    [depositos, criteriosDoc.deposito_id]
  );

  const setorAtual = useMemo(
    () => setores.find((s) => s.id === criteriosDoc.setor_id) || null,
    [setores, criteriosDoc.setor_id]
  );

  const alvo = useMemo(
    () => filterProdutosParaInventario(produtos, saldos, criteriosDoc),
    [produtos, saldos, criteriosDoc]
  );

  const previewAlvo = useMemo(
    () => filterProdutosParaInventario(produtos, saldos, criterios),
    [produtos, saldos, criterios]
  );

  const itemMap = useMemo(() => new Map(items.map((item) => [item.produto_id, item])), [items]);
  const contadosIds = useMemo(() => new Set(items.map((item) => item.produto_id)), [items]);
  const pendentes = useMemo(() => alvo.filter((produto) => !contadosIds.has(produto.id)), [alvo, contadosIds]);
  const conferidosCount = alvo.length - pendentes.length;
  const total = alvo.length;
  const pct = total ? Math.round((conferidosCount / total) * 100) : 0;

  const produtoAtivo = useMemo(
    () => alvo.find((produto) => produto.id === ativoId) || null,
    [alvo, ativoId]
  );

  const depositoNome=depositoLabel(depositoAtual);
  const porGaveta=useMemo(()=>{try{return JSON.parse(inventario?.criterios||'{}').modo_contagem==='gaveta';}catch{return false;}},[inventario?.criterios]);
  const linhas=useMemo(()=>{
    const list=new Map(alvo.map(p=>[p.id,p]));
    for(const item of items)if(!list.has(item.produto_id))list.set(item.produto_id,produtos.find(p=>p.id===item.produto_id)||{id:item.produto_id,nome:item.nome,codigo:item.codigo,unidade:item.unidade});
    return [...list.values()].map(produto=>{
      const item=itemMap.get(produto.id);
      const atual=alvo.some(p=>p.id===produto.id)?qtdSistema(produto,saldos,criteriosDoc):Number(item?.qtd_sistema)||0;
      const contada=item?.qtd_contada==null?null:Number(item.qtd_contada);
      return {produto_id:produto.id,produto,nome:produto.nome||item?.nome,unidade:produto.unidade||item?.unidade||'un',deposito:depositoNome,qtd_sistema:atual,qtd_contada:contada,divergencia:contada==null?null:contada-atual};
    }).sort((a,b)=>String(a.nome||'').localeCompare(String(b.nome||''),'pt-BR'));
  },[alvo,items,itemMap,produtos,saldos,criteriosDoc,depositoNome]);
  const linhasVisiveis=useMemo(()=>{const t=busca.trim().toLocaleLowerCase('pt-BR');return linhas.filter(r=>!t||[r.nome,r.produto.codigo,r.produto.codigo_referencia].some(v=>String(v||'').toLocaleLowerCase('pt-BR').includes(t)));},[linhas,busca]);
  const linhasResultado=(resultado?.itens||[]).map(i=>({...i,deposito:depositoNome})).sort((a,b)=>String(a.nome||'').localeCompare(String(b.nome||''),'pt-BR'));
  function exportar(){
    try{exportarInventarioPDF({inventario,rows:step==='resultado'?linhasResultado:linhas,reference:step==='resultado'?'Saldo do sistema registrado no fechamento':'Saldo atual do sistema; itens não contados em branco',concluido:step==='resultado'});}
    catch(error){toast({variant:'destructive',title:'Erro ao exportar PDF',description:error?.message});}
  }

  const gavetasDisponiveis = useMemo(
    () => gavetas.filter((gaveta) => !criterios.deposito_id || gaveta.deposito_id === criterios.deposito_id),
    [gavetas, criterios.deposito_id]
  );

  const maquinasDisponiveis = useMemo(
    () =>
      maquinas.filter(
        (maquina) =>
          !criterios.deposito_id ||
          !maquina.deposito_id ||
          maquina.deposito_id === criterios.deposito_id
      ),
    [maquinas, criterios.deposito_id]
  );

  const abertosVisiveis = useMemo(() => {
    if (!criterios.deposito_id) return abertos.slice(0, 8);
    return abertos.filter(
      (doc) => parseInventarioCriterios(doc).deposito_id === criterios.deposito_id
    );
  }, [abertos, criterios.deposito_id]);

  useEffect(() => {
    if (step === 'documento' && produtoAtivo) {
      setQtdInput('');
      const timer = setTimeout(() => inputRef.current?.focus(), 80);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [produtoAtivo?.id, step]);

  async function carregarAbertos() {
    try {
      const rows = await api.entities.Inventario.filter({ status: 'aberto' }, '-data', 100);
      setAbertos(rows || []);
    } catch {
      setAbertos([]);
    }
  }

  function reset() {
    setStep('criterios');
    setCriterios(emptyCriterios);
    setInventario(null);
    setItems([]);
    setBusca('');
    setAtivoId(null);
    setQtdInput('');
    setAviso(null);
    setResultado(null);
    setAplicado(null);
    setConfirmConcluir(false);
  }

  function handleClose(value) {
    if (!value) reset();
    onOpenChange?.(value);
  }

  async function abrirDocumento(id) {
    setLoadingDoc(true);
    try {
      const doc = await api.entities.Inventario.get(id);
      const escopo = parseInventarioCriterios(doc);

      if (!escopo.deposito_id) {
        setCriterios({ ...emptyCriterios, setor_id: escopo.setor_id || '' });
        setInventario(null);
        setStep('criterios');
        toast({
          variant: 'destructive',
          title: 'Inventário antigo sem depósito',
          description: 'A nova estrutura exige um depósito. Selecione o depósito e abra um novo documento.',
        });
        return;
      }

      setCriterios(escopo);
      setInventario(doc);
      setItemsReady(false);
      setItems([]);
      setBusca('');
      setAtivoId(null);
      setQtdInput('');
      setAviso(null);
      setResultado(null);
      setAplicado(null);
      setStep('documento');
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erro ao abrir inventário',
        description: error?.message,
      });
    } finally {
      setLoadingDoc(false);
    }
  }

  function atualizarCriterio(campo, valor) {
    setCriterios((prev) => {
      const next = { ...prev, [campo]: valor === 'all' ? '' : valor };
      if (campo === 'deposito_id') {
        next.gaveta_id = '';
        next.maquina_id = '';
      }
      return next;
    });
  }

  async function iniciar() {
    if (!criterios.deposito_id) {
      toast({
        variant: 'destructive',
        title: 'Depósito obrigatório',
        description: 'Selecione o depósito que será contado.',
      });
      return;
    }

    setLoadingDoc(true);
    try {
      const key = criteriosKey(criterios);
      const documentosAbertos = await api.entities.Inventario.filter({ status: 'aberto' }, '-data', 200);
      const existente = (documentosAbertos || []).find(
        (doc) => criteriosKey(parseInventarioCriterios(doc)) === key
      );

      let doc = existente;
      if (existente) {
        toast({
          title: 'Documento em aberto',
          description: 'Retomando o inventário já existente para este mesmo escopo.',
        });
      } else {
        const todos = await api.entities.Inventario.list('-data', 500);
        const setorSelecionado = setores.find((s) => s.id === criterios.setor_id);
        doc = await api.entities.Inventario.create({
          numero: nextInventarioNumber(todos),
          data: new Date().toISOString(),
          setor_id: criterios.setor_id || '',
          setor_nome: setorSelecionado?.nome || '',
          criterios: key,
          criterios_descricao: buildCriteriosDescricao(
            criterios,
            depositos,
            setores,
            maquinas,
            gavetas
          ),
          status: 'aberto',
          responsavel: getDisplayName(user),
          total_itens: 0,
          total_acertos: 0,
          total_divergencias: 0,
          resultado: 'consistente',
        });
      }

      setInventario(doc);
      setItemsReady(false);
      setItems([]);
      setBusca('');
      setAtivoId(null);
      setQtdInput('');
      setResultado(null);
      setAplicado(null);
      setStep('documento');
      onSaved?.();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erro ao iniciar inventário',
        description: error?.message,
      });
    } finally {
      setLoadingDoc(false);
    }
  }

  function selecionarProduto(produto) {
    const itemExistente = itemMap.get(produto.id);
    if (itemExistente) {
      setAviso({ item: itemExistente, produto, qty: String(itemExistente.qtd_contada ?? '') });
      return;
    }

    setAtivoId(produto.id);
    setBusca('');
  }

  async function confirmar() {
    if (!produtoAtivo || !inventario || saveLock.current || !itemsReady || porGaveta) return;

    if (qtdInput.trim() === '') {
      toast({
        variant: 'destructive',
        title: 'Informe a quantidade',
        description: 'Digite a quantidade física encontrada.',
      });
      return;
    }

    const val=parseCountAmount(qtdInput);
    if(val===null){toast({variant:'destructive',title:'Quantidade inválida'});return;}
    saveLock.current=true;setSavingCount(true);
    try {
      const registrado = await api.entities.InventarioItem.create({
        inventario_id: inventario.id,
        produto_id: produtoAtivo.id,
        codigo: produtoAtivo.codigo,
        nome: produtoAtivo.nome,
        unidade: produtoAtivo.unidade || 'un',
        qtd_sistema: qtdSistema(produtoAtivo, saldos, criteriosDoc),
        qtd_contada: val,
        responsavel: getDisplayName(user),
        data: new Date().toISOString(),
      });
      setItems((current) => [...current.filter((item) => item.id !== registrado.id), registrado]);
      setAtivoId(null);
      setQtdInput('');
      setBusca('');
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erro ao registrar contagem',
        description: error?.message,
      });
    }finally{saveLock.current=false;setSavingCount(false);}
  }

  async function aplicarAviso(modo) {
    if (!aviso || saveLock.current || porGaveta) return;
    if (String(aviso.qty || '').trim() === '') {
      toast({ variant: 'destructive', title: 'Informe a quantidade' });
      return;
    }

    const val=parseCountAmount(aviso.qty);
    if(val===null){toast({variant:'destructive',title:'Quantidade inválida'});return;}
    saveLock.current=true;setSavingCount(true);
    try {
      const nova = modo === 'add'
        ? (Number(aviso.item.qtd_contada) || 0) + val
        : val;

      const atualizado = await api.entities.InventarioItem.update(aviso.item.id, {
        qtd_contada: nova,
        responsavel: getDisplayName(user),
        data: new Date().toISOString(),
      });

      setItems((current) => current.map((item) => item.id === atualizado.id ? atualizado : item));

      toast({ title: modo === 'add' ? 'Quantidade adicionada' : 'Contagem atualizada' });
      setAviso(null);
      setAtivoId(null);
      setQtdInput('');
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erro ao atualizar contagem',
        description: error?.message,
      });
    }finally{saveLock.current=false;setSavingCount(false);}
  }

  async function concluir() {
    if (!inventario || !itemsReady || saveLock.current) return;
    setConcluindo(true);

    try {
      const itensDb = await api.entities.InventarioItem.filter({ inventario_id: inventario.id });
      const contagemMap = new Map((itensDb || []).map((item) => [item.produto_id, item]));

      const itensResultado = alvo.map((produto) => {
        const sist = qtdSistema(produto, saldos, criteriosDoc);
        const item = contagemMap.get(produto.id);
        const cont = item ? Number(item.qtd_contada) || 0 : sist;
        const divergencia = cont - sist;

        return {
          produto_id: produto.id,
          codigo: produto.codigo,
          nome: produto.nome,
          unidade: produto.unidade || 'un',
          qtd_sistema: sist,
          qtd_contada: cont,
          divergencia,
          status: Math.abs(divergencia) < 0.0001 ? 'acerto' : 'divergencia',
          responsavel: item?.responsavel || '',
        };
      });

      const total_itens = itensResultado.length;
      const total_acertos = itensResultado.filter((item) => item.status === 'acerto').length;
      const total_divergencias = total_itens - total_acertos;
      const resultadoCalc = total_divergencias === 0 ? 'consistente' : 'divergente';

      await api.entities.Inventario.update(inventario.id, {
        itens: JSON.stringify(itensResultado),
        total_itens,
        total_acertos,
        total_divergencias,
        resultado: resultadoCalc,
        status: 'concluido',
        data_fechamento: new Date().toISOString(),
      });

      setResultado({
        itens: itensResultado,
        total_itens,
        total_acertos,
        total_divergencias,
        resultado: resultadoCalc,
      });
      setConfirmConcluir(false);
      setStep('resultado');
      onSaved?.();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erro ao concluir inventário',
        description: error?.message,
      });
    } finally {
      setConcluindo(false);
    }
  }

  async function aplicarAjustes() {
    if (!inventario || !resultado) return;
    setAplicando(true);

    try {
      const resposta = await aplicarAjusteInventario({
        inventario,
        itens: resultado.itens,
        produtos,
        setores,
        criterios: criteriosDoc,
      });

      setAplicado(resposta);
      toast({
        title: 'Ajustes postados',
        description: `${resposta.aplicados} de ${resposta.total} divergências foram enviadas ao motor de estoque.`,
      });
      onSaved?.();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Erro ao postar ajustes',
        description: error?.message,
      });
    } finally {
      setAplicando(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="inventory-conference flex max-h-[94vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1180px] max-sm:!h-[100dvh] max-sm:!max-h-none max-sm:!w-screen max-sm:!max-w-none max-sm:!left-0 max-sm:!top-0 max-sm:!translate-x-0 max-sm:!translate-y-0 max-sm:!rounded-none">
        <div className="flex items-center justify-between gap-3 border-b bg-muted/20 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700">
              <ClipboardList className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[9px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">
                Inventário físico
              </p>
              <DialogTitle className="truncate text-base font-semibold">
                {inventario ? inventario.numero : 'Novo documento'}
              </DialogTitle>
              {inventario ? (
                <p className="truncate text-xs text-muted-foreground">
                  {depositoLabel(depositoAtual)} · {setorAtual?.nome || 'Todos os setores'}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 pr-6">
            {inventario && (step==='documento'||step==='resultado') && <Button variant="outline" size="sm" className="gap-1.5" onClick={exportar} disabled={step==='documento'&&!itemsReady}><Download className="h-4 w-4"/> Exportar PDF</Button>}
            {step === 'documento' && inventario ? (
              <Button
                variant="outline"
                size="sm"
                className="gap-2"
                onClick={() => setConfirmConcluir(true)}
                disabled={concluindo || savingCount || !itemsReady || total === 0 || porGaveta}
              >
                <FileCheck2 className="h-4 w-4" />
                Concluir
              </Button>
            ) : null}

          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 scrollbar-thin">
          {step === 'criterios' ? (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="space-y-4">
                <Card className="overflow-hidden rounded-2xl border shadow-none">
                  <div className="border-b bg-muted/20 px-4 py-3">
                    <h3 className="text-sm font-semibold">Dados do documento</h3>
                    <p className="text-xs text-muted-foreground">
                      O depósito define o estoque físico a ser contado. O setor apenas restringe o escopo.
                    </p>
                  </div>

                  <div className="grid gap-4 p-4 md:grid-cols-2">
                    <div className="space-y-1.5 md:col-span-2">
                      <Label>Depósito *</Label>
                      <SearchSelect
                        quickCreate={'deposito'} value={criterios.deposito_id}
                        onChange={(value) => atualizarCriterio('deposito_id', value)}
                        allLabel="— Selecione o depósito —"
                        placeholder="Buscar depósito..."
                        options={depositos
                          .map((d) => ({ value: d.id, label: depositoLabel(d) }))
                          .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))}
                      />
                    </div>

                  </div>
                </Card>

                <Card className="rounded-2xl border p-4 shadow-none">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                        <Warehouse className="h-4 w-4" />
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Escopo calculado</p>
                        <p className="font-semibold">
                          {criterios.deposito_id
                            ? `${previewAlvo.length} produto(s) para contagem`
                            : 'Selecione um depósito'}
                        </p>
                      </div>
                    </div>

                    <Button
                      onClick={iniciar}
                      disabled={loadingDoc || !criterios.deposito_id}
                      className="gap-2 sm:min-w-[210px]"
                    >
                      <ClipboardList className="h-4 w-4" />
                      {loadingDoc ? 'Abrindo...' : 'Abrir inventário'}
                    </Button>
                  </div>
                </Card>
              </div>

              <Card className="h-fit overflow-hidden rounded-2xl border shadow-none">
                <div className="border-b bg-muted/20 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <FolderOpen className="h-4 w-4 text-amber-600" />
                    <h3 className="text-sm font-semibold">Inventários em aberto</h3>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">Retome uma contagem sem criar outro documento.</p>
                </div>

                <div className="max-h-[420px] space-y-2 overflow-y-auto p-3 scrollbar-thin">
                  {abertosVisiveis.length === 0 ? (
                    <div className="py-8 text-center text-xs text-muted-foreground">
                      Nenhum inventário em aberto neste escopo.
                    </div>
                  ) : (
                    abertosVisiveis.map((doc) => {
                      const escopo = parseInventarioCriterios(doc);
                      const dep = depositos.find((d) => d.id === escopo.deposito_id);
                      const set = setores.find((s) => s.id === escopo.setor_id);
                      return (
                        <button
                          type="button"
                          key={doc.id}
                          onClick={() => abrirDocumento(doc.id)}
                          className="w-full rounded-xl border p-3 text-left transition-colors hover:bg-accent"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-primary">{doc.numero}</span>
                            <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-700">
                              Aberto
                            </Badge>
                          </div>
                          <p className="mt-2 truncate text-sm font-medium">{depositoLabel(dep)}</p>
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {set?.nome || 'Todos os setores'}
                          </p>
                        </button>
                      );
                    })
                  )}
                </div>
              </Card>
            </div>
          ) : null}

          {step === 'documento' && inventario ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/>
                  <Input value={busca} onChange={e=>setBusca(e.target.value)} placeholder="Buscar produto..." className="h-8 pl-8"/>
                </div>
                <span className="text-xs text-muted-foreground tabular-nums">{linhas.filter(r=>r.qtd_contada!=null).length} / {linhas.length} contados</span>
                {onForaEstoque&&<Button variant="outline" size="sm" onClick={()=>onForaEstoque(inventario.id)}>Produto encontrado</Button>}
              </div>
              {porGaveta&&<p className="text-xs text-muted-foreground">Contagem por gaveta: consulte e exporte aqui. Edite ou conclua no mobile para preservar as contagens por posição.</p>}
              {itemError?<p role="alert" className="rounded-lg border p-3 text-xs text-destructive">Não foi possível carregar as contagens. Feche e reabra o inventário.</p>:
                <InventarioTabela rows={linhasVisiveis} loading={!itemsReady} reference="Saldo atual do depósito" renderCount={row=>{
                  if(porGaveta||!alvo.some(p=>p.id===row.produto_id))return inventoryQty(row.qtd_contada,row.unidade);
                  if(ativoId===row.produto_id)return <form className="flex items-center justify-end gap-1" onSubmit={e=>{e.preventDefault();confirmar();}}>
                    <Input ref={inputRef} aria-label={'Quantidade contada de '+row.nome} inputMode="decimal" value={qtdInput} onChange={e=>setQtdInput(e.target.value)} className="h-7 w-24 text-right" disabled={savingCount}/>
                    <Button size="sm" type="submit" className="h-7 px-2" disabled={savingCount}><Check className="h-3.5 w-3.5"/></Button>
                  </form>;
                  return <button type="button" disabled={savingCount} onClick={()=>selecionarProduto(row.produto)} className="rounded px-2 py-1 font-medium text-primary hover:bg-accent">{row.qtd_contada==null?'Contar':inventoryQty(row.qtd_contada,row.unidade)}</button>;
                }}/>}
            </div>
          ) : null}

          {step === 'resultado' && resultado ? (
            <div className="space-y-4">
              <Card className="overflow-hidden rounded-2xl border shadow-none">
                <div className={
                  resultado.resultado === 'consistente'
                    ? 'flex items-center gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-3'
                    : 'flex items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3'
                }>
                  {resultado.resultado === 'consistente' ? (
                    <CheckCircle2 className="h-7 w-7 shrink-0 text-emerald-700" />
                  ) : (
                    <AlertTriangle className="h-7 w-7 shrink-0 text-amber-700" />
                  )}
                  <div>
                    <p className="font-semibold">
                      {resultado.resultado === 'consistente' ? 'Inventário consistente' : 'Inventário com divergências'}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {resultado.total_acertos} de {resultado.total_itens} itens conferem · {resultado.total_divergencias} divergência(s)
                    </p>
                  </div>
                </div>

                <InventarioTabela rows={linhasResultado} reference="Saldo do sistema registrado no fechamento"/>
              </Card>

              {resultado.total_divergencias > 0 ? (
                <Card className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 shadow-none">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-3">
                      <Save className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                      <div>
                        <p className="text-sm font-semibold text-amber-900">Postagem das divergências</p>
                        <p className="mt-0.5 text-xs text-amber-800">
                          {aplicado
                            ? `${aplicado.aplicados} de ${aplicado.total} ajustes já foram enviados ao motor oficial de estoque.`
                            : 'A contagem está concluída. Poste os ajustes para atualizar o saldo oficial do depósito.'}
                        </p>
                      </div>
                    </div>

                    {!aplicado ? (
                      <Button
                        onClick={aplicarAjustes}
                        disabled={aplicando}
                        variant="outline"
                        className="gap-2 border-amber-300 bg-background text-amber-900 hover:bg-amber-100"
                      >
                        <RefreshCw className={aplicando ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
                        {aplicando ? 'Postando...' : 'Postar ajustes'}
                      </Button>
                    ) : (
                      <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">
                        <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Postado
                      </Badge>
                    )}
                  </div>
                </Card>
              ) : null}

              <div className="flex justify-end">
                <Button onClick={() => handleClose(false)} className="min-w-[140px]">Fechar</Button>
              </div>
            </div>
          ) : null}
        </div>

        {aviso ? (
          <div className="absolute inset-0 z-50 flex items-end justify-center sm:items-center">
            <button
              type="button"
              aria-label="Fechar recontagem"
              className="absolute inset-0 bg-black/40"
              onClick={() => setAviso(null)}
            />
            <Card className="relative z-10 w-full rounded-b-none rounded-t-2xl border p-4 shadow-xl sm:max-w-md sm:rounded-2xl">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                  <RefreshCw className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">Produto já conferido</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {aviso.produto?.nome} · atual {formatQtd(aviso.item?.qtd_contada)} {aviso.produto?.unidade || 'un'}
                  </p>
                </div>
              </div>

              <Input
                type="text"
                inputMode="decimal"
                autoFocus
                value={aviso.qty}
                onChange={(e) => setAviso({ ...aviso, qty: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') aplicarAviso('recontar');
                }}
                placeholder="Nova quantidade"
                className="mt-4 h-12 text-center text-lg font-semibold"
              />

              <div className="mt-3 flex gap-2">
                <Button variant="outline" className="flex-1" disabled={savingCount} onClick={() => aplicarAviso('add')}>
                  Somar quantidade
                </Button>
                <Button className="flex-1" disabled={savingCount} onClick={() => aplicarAviso('recontar')}>
                  Recontar
                </Button>
              </div>
            </Card>
          </div>
        ) : null}

        <AlertDialog open={confirmConcluir} onOpenChange={setConfirmConcluir}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Concluir inventário?</AlertDialogTitle>
              <AlertDialogDescription>
                {conferidosCount < total
                  ? `Foram conferidos ${conferidosCount} de ${total} produtos. Os ${total - conferidosCount} itens não contados serão mantidos com o saldo do sistema, sem gerar divergência.`
                  : 'Todos os produtos do escopo foram conferidos. O documento será fechado para revisão das divergências.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={concluindo}>Cancelar</AlertDialogCancel>
              <AlertDialogAction disabled={concluindo} onClick={concluir}>
                {concluindo ? 'Concluindo...' : 'Concluir documento'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
