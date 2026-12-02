import QuickCreateField from '@/components/QuickCreateField';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Check, Loader2,
  Package, Pencil, Plus, Search, Send, ShieldCheck,
  Sprout, Trash2, X,
} from 'lucide-react';

import * as DialogPrimitive from '@radix-ui/react-dialog';

import { informesLavouraApi } from '@/api/informesLavouraClient';
import SearchSelect from '@/components/SearchSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/lib/AuthContext';
import { hasPermission } from '@/lib/permissions';
import { invalidateEntidade, invalidateEstoque } from '@/lib/useEntidades';

const novoItem = (produtoId = '') => ({ key: crypto.randomUUID(), produto_id: produtoId, quantidade: '' });
const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (value) => value ? new Date(value).toLocaleString('pt-BR') : '';

function parseNumero(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 0;
  const n = Number(raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw);
  return Number.isFinite(n) ? n : 0;
}


const normalizarBusca = (valor) => String(valor || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('pt-BR');


const NOVO_PRODUTO = '__novo_produto__';

function ItensEditor({ itens, onChange, produtos, bloqueado = false }) {
  const [selecionando, setSelecionando] = useState(null);
  const [buscaProduto, setBuscaProduto] = useState('');
  const [editandoQuantidade, setEditandoQuantidade] = useState(null);
  const [sheetViewport, setSheetViewport] = useState(null);
  const alturaInicialRef = useRef(0);
  const buscaRef = useRef(null);
  const quantidadeRef = useRef(null);
  const produtosMap = useMemo(
    () => new Map(produtos.map((produto) => [produto.id, produto])),
    [produtos]
  );

  const produtoAtual = itens.find((item) => item.key === selecionando);
  const produtosFiltrados = useMemo(() => {
    const busca = normalizarBusca(buscaProduto.trim());
    return produtos.filter((produto) =>
      normalizarBusca(`${produto.nome} ${produto.codigo || ''}`).includes(busca)
    ).sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  }, [produtos, buscaProduto]);

  useEffect(() => {
    if (editandoQuantidade) {
      const campo = quantidadeRef.current;
      campo?.focus();
      campo?.select();
    }
  }, [editandoQuantidade]);

  // No Android, o teclado reduz o visualViewport mas não necessariamente
  // o viewport usado pelo position: fixed. Mantenha o sheet acima dele.
  useEffect(() => {
    if (selecionando === null || typeof window === 'undefined') return undefined;
    const viewport = window.visualViewport;
    if (!viewport) return undefined;

    let frame = null;
    const medir = () => {
      const alturaVisivel = Math.max(0, viewport.height);
      const alturaLayout = window.innerHeight;
      const cobertoPeloTeclado = Math.max(
        0, Math.ceil(alturaLayout - viewport.offsetTop - alturaVisivel)
      );
      // Cobre também navegadores que redimensionam o próprio layout.
      const alturaReduzida = alturaInicialRef.current - alturaVisivel > 110;
      const tecladoAberto = viewport.scale <= 1.05
        && (cobertoPeloTeclado > 110 || alturaReduzida);
      const proximo = {
        tecladoAberto,
        deslocamentoInferior: Math.round(cobertoPeloTeclado),
        alturaVisivel: Math.max(0, Math.floor(alturaVisivel - 8)),
      };
      setSheetViewport((atual) => (
        atual?.tecladoAberto === proximo.tecladoAberto
        && atual?.deslocamentoInferior === proximo.deslocamentoInferior
        && atual?.alturaVisivel === proximo.alturaVisivel
          ? atual : proximo
      ));
    };

    const agendar = () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = null;
        medir();
      });
    };

    medir();
    viewport.addEventListener('resize', agendar);
    viewport.addEventListener('scroll', agendar);
    window.addEventListener('resize', agendar);
    window.addEventListener('orientationchange', agendar);
    return () => {
      viewport.removeEventListener('resize', agendar);
      viewport.removeEventListener('scroll', agendar);
      window.removeEventListener('resize', agendar);
      window.removeEventListener('orientationchange', agendar);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [selecionando]);

  function patch(key, campo, valor) {
    onChange(itens.map((item) => item.key !== key ? item : {
      ...item,
      [campo]: valor,
      ...(campo === 'produto_id' && valor !== item.produto_id
        ? { quantidade: '', deposito_id: '', gaveta_id: '' } : {}),
    }));
  }

  function abrirProdutos(key) {
    if (bloqueado) return;
    alturaInicialRef.current = window.visualViewport?.height || window.innerHeight;
    setSheetViewport(null);
    setEditandoQuantidade(null);
    setBuscaProduto('');
    setSelecionando(key);
  }

  function fecharProdutos() {
    setSelecionando(null);
    setBuscaProduto('');
  }

  function selecionarProduto(produto) {
    if (bloqueado || !selecionando) return;
    const adicionando = selecionando === NOVO_PRODUTO;
    if (!adicionando && !produtoAtual) return;
    const duplicado = itens.some((item) =>
      item.key !== selecionando && item.produto_id === produto.id
    );
    if (duplicado) return;

    if (adicionando) {
      // Só cria o item quando um produto for escolhido.
      // Cancelar a pesquisa não deixa um card vazio na tela.
      const novo = novoItem(produto.id);
      onChange([...itens, novo]);
      fecharProdutos();
      setEditandoQuantidade(novo.key);
    } else {
      const mudou = produtoAtual.produto_id !== produto.id;
      if (mudou) patch(produtoAtual.key, 'produto_id', produto.id);
      fecharProdutos();
      if (mudou || !produtoAtual.quantidade) {
        setEditandoQuantidade(produtoAtual.key);
      }
    }
  }

  return (
    <div className="mobile-informe-items">
      {itens.map((item, indice) => {
        const produto = produtosMap.get(item.produto_id);
        const locais = produto?.locais || [];
        const modoQuantidade = editandoQuantidade === item.key;
        return (
          <section key={item.key} className="mobile-informe-product-line">
            <div className="mobile-informe-product-card">
              <button type="button" className="mobile-informe-product-picker"
                disabled={bloqueado} onClick={() => abrirProdutos(item.key)}
                aria-label={produto ? `Trocar produto ${produto.nome}` : 'Escolher produto'}>
                <span className="mobile-informe-product-picker__icon">
                  <Package className="h-5 w-5" />
                </span>
                <span className="mobile-informe-product-picker__copy">
                  <strong>{produto?.nome || 'Escolher produto'}</strong>
                  {produto?.codigo && <small>{produto.codigo}</small>}
                </span>
              </button>
              <div className="mobile-informe-product-card__right">
                {modoQuantidade ? (
                  <div className="mobile-informe-quantity-inline is-editing">
                    <input ref={quantidadeRef} type="text" inputMode="decimal"
                      autoComplete="off" spellCheck={false} enterKeyHint="done"
                      aria-label={`Quantidade retirada de ${produto?.nome || `produto ${indice + 1}`}`}
                      placeholder="0,000" value={item.quantidade}
                      disabled={bloqueado}
                      onChange={(event) => patch(item.key, 'quantidade', event.target.value)}
                      onBlur={() => setEditandoQuantidade((key) => key === item.key ? null : key)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          event.currentTarget.blur();
                        }
                      }} />
                    <small>{produto?.unidade || '—'}</small>
                  </div>
                ) : (
                  <button type="button" className="mobile-informe-quantity-inline"
                    disabled={bloqueado}
                    onClick={() => setEditandoQuantidade(item.key)}
                    aria-label={`Quantidade de ${produto?.nome || 'produto'}: ${item.quantidade || 'não informada'}. Toque para alterar.`}>
                    <strong>{item.quantidade || 'Qtd.'}</strong>
                    <small>{produto?.unidade || '—'}</small>
                  </button>
                )}
                {itens.length > 1 && (
                  <button type="button" className="mobile-informe-product-line__remove"
                    aria-label={`Remover produto ${indice + 1}`}
                    disabled={bloqueado}
                    onClick={() => {
                      if (modoQuantidade) setEditandoQuantidade(null);
                      onChange(itens.filter((linha) => linha.key !== item.key));
                    }}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {locais.length > 1 && (
              <div className="mobile-informe-product-line__location">
                <Label>Local de retirada</Label>
                <SearchSelect
                  value={item.deposito_id
                    ? [item.deposito_id, item.gaveta_id || ''].join('|') : 'all'}
                  onChange={(value) => {
                    const [deposito_id, gaveta_id] = value === 'all'
                      ? ['', ''] : value.split('|');
                    onChange(itens.map((linha) => linha.key === item.key
                      ? { ...linha, deposito_id, gaveta_id } : linha));
                  }}
                  disabled={bloqueado}
                  allLabel="Escolher depósito/gaveta"
                  options={locais.map((loc) => ({
                    value: [loc.deposito_id, loc.gaveta_id || ''].join('|'),
                    label: loc.nome,
                  }))}
                />
              </div>
            )}
          </section>
        );
      })}

      <Button type="button" variant="outline"
        className="mobile-informe-add-product h-11 w-full gap-2"
        disabled={bloqueado || itens.length >= 50}
        onClick={() => abrirProdutos(NOVO_PRODUTO)}>
        <Plus className="h-4 w-4" /> {itens.length ? 'Adicionar produto' : 'Escolher produto'}
      </Button>

      <DialogPrimitive.Root open={selecionando !== null}
        onOpenChange={(aberto) => { if (!aberto) fecharProdutos(); }}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="mobile-informe-picker-overlay" />
          <DialogPrimitive.Content
            className={'mobile-informe-picker-sheet' +
              (sheetViewport?.tecladoAberto ? ' is-keyboard-open' : '')}
            style={sheetViewport?.tecladoAberto ? {
              bottom: `${sheetViewport.deslocamentoInferior}px`,
              height: `${sheetViewport.alturaVisivel}px`,
              maxHeight: `${sheetViewport.alturaVisivel}px`,
              minHeight: '0px',
            } : undefined}
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              buscaRef.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              // Não devolver foco para o botão Adicionar: o próximo passo
              // após escolher é digitar a quantidade no próprio card.
              if (editandoQuantidade) event.preventDefault();
            }}>
            <div className="mobile-informe-picker-handle" aria-hidden="true" />
            <div className="mobile-informe-picker-heading">
              <DialogPrimitive.Title>Escolher produto</DialogPrimitive.Title>
              <DialogPrimitive.Close className="mobile-informe-picker-close"
                aria-label="Fechar seleção">
                <X className="h-4 w-4" />
              </DialogPrimitive.Close>
            </div>
            <div className="mobile-informe-picker-search">
              <Search className="h-4 w-4" aria-hidden="true" />
              <input ref={buscaRef} type="search" aria-label="Buscar produto"
                placeholder="Buscar produto..." value={buscaProduto}
                onChange={(event) => setBuscaProduto(event.target.value)} />
            </div>

            <div className="mobile-informe-picker-results">
              {produtosFiltrados.map((produto) => {
                const escolhido = produto.id === produtoAtual?.produto_id;
                const indisponivel = itens.some((item) =>
                  item.key !== selecionando && item.produto_id === produto.id
                );
                return (
                  <button type="button" key={produto.id}
                    className={'mobile-informe-picker-result' +
                      (escolhido ? ' is-selected' : '')}
                    disabled={bloqueado || indisponivel}
                    onClick={() => selecionarProduto(produto)}>
                    <span className="mobile-informe-picker-result__icon">
                      <Package className="h-[19px] w-[19px]" />
                    </span>
                    <span className="mobile-informe-picker-result__copy">
                      <strong>{produto.nome}</strong>
                      <small>{indisponivel ? 'Já adicionado' : produto.codigo || 'Produto'}</small>
                    </span>
                    <span className="mobile-informe-picker-result__unit">
                      {produto.unidade || 'un'}
                    </span>
                    {escolhido && <Check className="h-[18px] w-[18px] text-emerald-700" />}
                  </button>
                );
              })}
              {!produtosFiltrados.length && (
                <p className="mobile-informe-picker-empty">Nenhum produto encontrado.</p>
              )}
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  );
}

function validarFormulario(form, produtos) {
  if (!form.lavoura_id) throw new Error('Selecione a lavoura.');
  if (!form.itens?.length) throw new Error('Informe ao menos um produto.');
  const ids = new Set();
  const validos = form.itens.map((item) => {
    const produto = produtos.find((p) => p.id === item.produto_id);
    const qtd = parseNumero(item.quantidade);
    if (!produto) throw new Error('Selecione um produto válido em todas as linhas.');
    if (ids.has(produto.id)) throw new Error('Produto repetido. Some as quantidades na mesma linha.');
    if (qtd <= 0 || Number(qtd.toFixed(3)) !== qtd) {
      throw new Error('Quantidade deve ser positiva e ter até três casas decimais.');
    }
    if ((produto.locais || []).length > 1 && !item.deposito_id) {
      throw new Error(`Escolha o local de retirada do produto ${produto.nome}.`);
    }
    ids.add(produto.id);
    return {
      produto_id: produto.id, quantidade: qtd,
      deposito_id: item.deposito_id || null,
      gaveta_id: item.gaveta_id || null,
    };
  });
  return {
    lavoura_id: form.lavoura_id,
    observacao: String(form.observacao || '').trim(),
    itens: validos,
  };
}

export default function MobileInformeLavoura() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const podeSolicitar = hasPermission(user, 'mobile.informe_lavoura.solicitar');
  const podeRevisar = hasPermission(user, 'admin.informe_lavoura.revisar');
  const admTotal = user?.role === 'admin';

  const [aba, setAba] = useState(podeSolicitar ? 'solicitar' : 'revisar');
  const [referencias, setReferencias] = useState({ lavouras: [], produtos: [] });
  const [minhas, setMinhas] = useState([]);
  const [fila, setFila] = useState([]);
  const [custos, setCustos] = useState({ lavouras: [], informes: {} });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('PENDENTE');
  const [form, setForm] = useState({
    chave: crypto.randomUUID(), lavoura_id: '', itens: [], observacao: '',
  });
  const [editando, setEditando] = useState(null);
  const [confirmarId, setConfirmarId] = useState('');
  const [recusarId, setRecusarId] = useState('');
  const [motivo, setMotivo] = useState('');

  const lavouras = referencias.lavouras || [];
  const produtos = referencias.produtos || [];
  const lavouraAtual = lavouras.find((x) => x.id === form.lavoura_id);
  const lavourasFiltradas = useMemo(() => {
    const termo = busca.trim().toLocaleLowerCase('pt-BR');
    return lavouras.filter((l) =>
      !termo || [l.nome, l.numero].join(' ').toLocaleLowerCase('pt-BR').includes(termo)
    );
  }, [lavouras, busca]);

  async function carregar() {
    setLoading(true);
    try {
      const [refs, meus, lista, totais] = await Promise.all([
        podeSolicitar ? informesLavouraApi.referencias() : Promise.resolve({ lavouras: [], produtos: [] }),
        podeSolicitar ? informesLavouraApi.minhas() : Promise.resolve([]),
        podeRevisar ? informesLavouraApi.listaAdmin() : Promise.resolve([]),
        admTotal ? informesLavouraApi.custosAdmin() : Promise.resolve({ lavouras: [], informes: {} }),
      ]);
      if (podeRevisar && !podeSolicitar) {
        // Revisor sem permissão de solicitação recebe referências de edição
        // pela mesma rota, autorizada no backend para revisão.
        const publicas = await informesLavouraApi.referencias();
        setReferencias(publicas);
      } else {
        setReferencias(refs);
      }
      setMinhas(meus);
      setFila(lista);
      setCustos(totais);
    } catch (error) {
      setAviso({ erro: true, texto: error.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { if (podeSolicitar || podeRevisar) carregar(); }, [podeSolicitar, podeRevisar, admTotal]);

  async function enviar(event) {
    event.preventDefault();
    let payload;
    try { payload = validarFormulario(form, produtos); }
    catch (error) { setAviso({ erro: true, texto: error.message }); return; }
    setBusy(true);
    setAviso(null);
    try {
      await informesLavouraApi.solicitar({ chave: form.chave, ...payload });
      setForm({ chave: crypto.randomUUID(), lavoura_id: '', itens: [], observacao: '' });
      setBusca('');
      setMinhas(await informesLavouraApi.minhas());
      setAba('meus');
      setAviso({ erro: false, texto: 'Solicitação enviada. Aguardando aprovação.' });
    } catch (error) {
      setAviso({ erro: true, texto: error.message });
    } finally { setBusy(false); }
  }

  function iniciarEdicao(item) {
    setEditando({
      id: item.id, lavoura_id: item.lavoura_id, observacao: item.observacao || '',
      itens: (item.itens || []).map((it) => ({
        key: crypto.randomUUID(), produto_id: it.produto_id, quantidade: it.quantidade,
        deposito_id: it.deposito_id || '', gaveta_id: it.gaveta_id || '',
      })),
    });
    setConfirmarId('');
    setRecusarId('');
    setAviso(null);
  }

  async function executar(acao, item) {
    if (busy) return;
    setBusy(true);
    setAviso(null);
    try {
      let mensagem;
      if (acao === 'editar') {
        const body = validarFormulario(editando, produtos);
        await informesLavouraApi.editar(item.id, body);
        mensagem = 'Informe editado. Continua pendente, sem alterar estoque.';
        setEditando(null);
      } else if (acao === 'aprovar') {
        await informesLavouraApi.aprovar(item.id);
        await Promise.all([invalidateEntidade('Produto'), invalidateEstoque()]);
        mensagem = 'Baixa autorizada e registrada pelo motor oficial.';
        setConfirmarId('');
      } else {
        if (motivo.trim().length < 3) throw new Error('Informe o motivo da recusa.');
        await informesLavouraApi.recusar(item.id, motivo.trim());
        mensagem = 'Solicitação recusada. Nenhuma baixa realizada.';
        setRecusarId('');
        setMotivo('');
      }
      const [lista, totais] = await Promise.all([
        informesLavouraApi.listaAdmin(),
        admTotal ? informesLavouraApi.custosAdmin() : Promise.resolve({ lavouras: [], informes: {} }),
      ]);
      setFila(lista);
      setCustos(totais);
      setAviso({ erro: false, texto: mensagem });
    } catch (error) {
      setAviso({ erro: true, texto: error.message });
    } finally { setBusy(false); }
  }

  if (!podeSolicitar && !podeRevisar) return <Navigate to="/" replace />;

  const abasAdmin = [
    ...(podeSolicitar ? [{ key: 'solicitar', label: 'Informar' }] : []),
    ...(podeRevisar ? [{ key: 'revisar', label: 'Revisar' }] : []),
    ...(admTotal ? [{ key: 'custos', label: 'Custos' }] : []),
  ];

  return (
    <div className="mobile-page mobile-informe-v6 space-y-2 pb-8">
      <header className="flex items-center gap-2">
        <button type="button" aria-label="Voltar" onClick={() => {
          if (aba === 'meus') setAba('solicitar');
          else if (form.lavoura_id && aba === 'solicitar')
            setForm((prev) => ({ ...prev, lavoura_id: '' }));
          else navigate('/');
        }} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border bg-card">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-base font-bold">
          {aba === 'meus' ? 'Meus informes' : 'Saída para Lavoura'}
        </h1>
        {podeSolicitar && (
          <button type="button" className="mobile-informe-inline-action"
            onClick={async () => {
              setAviso(null);
              if (aba === 'meus') {
                setAba('solicitar');
                return;
              }
              setAba('meus');
              try { setMinhas(await informesLavouraApi.minhas()); }
              catch (error) { setAviso({ erro: true, texto: error.message }); }
            }}>
            {aba === 'meus' ? 'Informar' : 'Meus informes'}
          </button>
        )}
      </header>

      {abasAdmin.length > 1 && aba !== 'meus' && (
        <div className="flex gap-1 rounded-2xl border border-white/80 bg-white/60 p-1">
          {abasAdmin.map((tab) => (
            <button key={tab.key} type="button"
              onClick={() => { setAba(tab.key); setAviso(null); }}
              className={'min-w-0 flex-1 rounded-xl px-2 py-2 text-xs font-semibold ' +
                (aba === tab.key ? 'bg-emerald-700 text-white shadow-sm' : 'text-muted-foreground')}>
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {aviso && (
        <div role="status" className={'rounded-xl border px-3 py-3 text-sm ' +
          (aviso.erro ? 'border-red-200 bg-red-50 text-red-800'
            : 'border-emerald-200 bg-emerald-50 text-emerald-800')}>
          {aviso.texto}
        </div>
      )}
      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>
      ) : aba === 'solicitar' && podeSolicitar ? (
        <>
          {!form.lavoura_id ? (
            <section className="space-y-2">
              <div className="relative">
                <Search className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                <QuickCreateField config={{type:'lavoura',onRefresh:carregar}} text={busca} onCreated={r => setForm(prev => ({...prev,lavoura_id:r.id}))}><Input className="h-11 rounded-xl pl-9" placeholder="Pesquisar lavoura..."
                  value={busca} onChange={(event) => setBusca(event.target.value)} /></QuickCreateField>
              </div>
              <div className="mobile-informe-lavouras">
                {lavourasFiltradas.map((lavoura) => (
                  <button key={lavoura.id} type="button"
                    onClick={() => setForm((prev) => ({ ...prev, lavoura_id: lavoura.id }))}
                    className="mobile-informe-lavoura">
                    <Sprout className="mb-1 h-5 w-5 text-emerald-700" />
                    <strong>{lavoura.nome}</strong>
                    <small>{lavoura.numero || ''}{lavoura.hectares ? ` · ${lavoura.hectares} ha` : ''}</small>
                  </button>
                ))}
              </div>
              {!lavourasFiltradas.length && (
                <p className="p-5 text-center text-xs text-muted-foreground">Nenhuma lavoura encontrada.</p>
              )}
            </section>
          ) : (
            <form onSubmit={enviar} className="mobile-informe-form">
              <button type="button"
                className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-white/80 bg-white/75 px-3.5 py-2 text-left shadow-sm"
                onClick={() => setForm((prev) => ({ ...prev, lavoura_id: '' }))}>
                <Sprout className="h-5 w-5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1">
                  <small className="block text-[11px] text-muted-foreground">Lavoura</small>
                  <strong className="block truncate text-base">{lavouraAtual?.nome}</strong>
                </span>
                <span className="text-xs font-semibold text-primary">Alterar</span>
              </button>
              <ItensEditor itens={form.itens} produtos={produtos}
                bloqueado={busy} onChange={(itens) => setForm((prev) => ({ ...prev, itens }))} />
              <Button type="submit" disabled={busy} className="mobile-informe-submit h-12 w-full gap-2 rounded-xl text-sm font-semibold">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Enviar solicitação de baixa
              </Button>

            </form>
          )}
        </>
      ) : aba === 'meus' && podeSolicitar ? (
        <section className="space-y-2">
          {!minhas.length ? (
            <p className="rounded-2xl border bg-white/70 p-4 text-sm text-muted-foreground">Nenhuma solicitação enviada.</p>
          ) : minhas.map((item) => (
            <div key={item.id} className="mobile-informe-history-row">
              <div className="min-w-0 flex-1">
                <strong className="block truncate text-sm">{item.lavoura_nome}</strong>
                <small className="block pt-1">{dataBR(item.created_date)}</small>
                {item.motivo_recusa && <small className="block text-red-700">Recusa: {item.motivo_recusa}</small>}
              </div>
              <span className={'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ' +
                (item.status === 'APROVADO' ? 'bg-green-100 text-green-800' :
                 item.status === 'RECUSADO' ? 'bg-red-100 text-red-800' :
                 'bg-amber-100 text-amber-800')}>
                {item.status === 'APROVADO' ? 'Aprovado' : item.status === 'RECUSADO' ? 'Recusado' : 'Pendente'}
              </span>
            </div>
          ))}
        </section>
      ) : aba === 'revisar' && podeRevisar ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold">Solicitações</h2>
            <select aria-label="Filtrar solicitações" value={filtro} className="h-10 rounded-xl border px-3 text-xs"
              onChange={(event) => {
                setFiltro(event.target.value); setEditando(null); setConfirmarId(''); setRecusarId('');
              }}>
              <option value="PENDENTE">Pendentes</option>
              <option value="APROVADO">Aprovadas</option>
              <option value="RECUSADO">Recusadas</option>
            </select>
          </div>
          {fila.filter((x) => x.status === filtro || (filtro === 'PENDENTE' && x.status === 'PROCESSANDO')).map((item) => (
            <article key={item.id} className="space-y-3 rounded-2xl border bg-card p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{item.lavoura_nome}</h2>
                  <p className="text-[11px] text-muted-foreground">
                    {item.solicitante_nome} · {dataBR(item.created_date)}
                  </p>
                </div>
                <span className="text-[10px] font-semibold text-primary">{item.status}</span>
              </div>
              {editando?.id === item.id ? (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label>Lavoura</Label>
                    <SearchSelect quickCreate={{type:'lavoura',onRefresh:carregar}} value={editando.lavoura_id}
                      onChange={(value) => setEditando((prev) => ({ ...prev, lavoura_id: value }))}
                      options={lavouras.map((l) => ({ value: l.id, label: l.nome }))}
                      allLabel="Selecionar lavoura" />
                  </div>
                  <ItensEditor itens={editando.itens} produtos={produtos} bloqueado={busy}
                    onChange={(itens) => setEditando((prev) => ({ ...prev, itens }))} />
                  <div className="grid grid-cols-2 gap-2">
                    <Button type="button" variant="outline" disabled={busy} onClick={() => setEditando(null)}>Cancelar</Button>
                    <Button type="button" disabled={busy} onClick={() => executar('editar', item)}>
                      {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Check className="mr-1 h-4 w-4" />}
                      Salvar edição
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">Salvar a edição não movimenta o estoque.</p>
                </div>
              ) : (
                <>
                  <div className="space-y-1.5">
                    {(item.itens || []).map((prod, indice) => (
                      <div key={indice} className="flex justify-between gap-2 rounded-lg bg-muted/30 px-3 py-2 text-xs">
                        <span className="min-w-0 break-words">{prod.produto_nome}</span>
                        <strong className="shrink-0">{prod.quantidade} {prod.unidade}</strong>
                      </div>
                    ))}
                  </div>
                  {item.observacao && <p className="text-xs text-muted-foreground">{item.observacao}</p>}
                  {item.motivo_recusa && <p className="text-xs text-red-700">Motivo: {item.motivo_recusa}</p>}
                  {item.status === 'APROVADO' && (
                    <div className="rounded-lg bg-emerald-50 p-2.5 text-xs text-emerald-800">
                      Contabilizado pelo motor oficial. {admTotal && custos.informes?.[item.id] !== undefined &&
                        <strong> Custo: {money(custos.informes[item.id])}</strong>}
                    </div>
                  )}
                  {item.status === 'PROCESSANDO' && (
                    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                      <p className="text-xs text-amber-900">
                        Esta aprovação foi interrompida. A recuperação consulta o documento oficial para impedir baixa duplicada.
                      </p>
                      <Button type="button" variant="outline" className="w-full" disabled={busy}
                        onClick={() => executar('aprovar', item)}>
                        Verificar aprovação
                      </Button>
                    </div>
                  )}
                  {item.status === 'PENDENTE' && confirmarId !== item.id && recusarId !== item.id && (
                    <div className="grid grid-cols-3 gap-2">
                      <Button type="button" variant="outline" className="px-1 text-xs" disabled={busy}
                        onClick={() => iniciarEdicao(item)}><Pencil className="mr-1 h-3.5 w-3.5" /> Editar</Button>
                      <Button type="button" className="px-1 text-xs" disabled={busy}
                        onClick={() => { setConfirmarId(item.id); setRecusarId(''); }}>
                        <Check className="mr-1 h-3.5 w-3.5" /> Aprovar
                      </Button>
                      <Button type="button" variant="outline" className="px-1 text-xs text-destructive" disabled={busy}
                        onClick={() => { setRecusarId(item.id); setConfirmarId(''); }}>
                        <X className="mr-1 h-3.5 w-3.5" /> Recusar
                      </Button>
                    </div>
                  )}
                  {confirmarId === item.id && (
                    <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                      <p className="text-sm font-semibold">Confirmar baixa no estoque?</p>
                      <p className="text-xs">O motor validará o saldo, lotes e custo oficial. Não é possível editar depois de aprovada.</p>
                      <div className="grid grid-cols-2 gap-2">
                        <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmarId('')}>Voltar</Button>
                        <Button type="button" disabled={busy} onClick={() => executar('aprovar', item)}>
                          {busy ? 'Processando...' : 'Confirmar'}
                        </Button>
                      </div>
                    </div>
                  )}
                  {recusarId === item.id && (
                    <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
                      <Label>Motivo da recusa</Label>
                      <Textarea rows={2} maxLength={2000} value={motivo}
                        onChange={(event) => setMotivo(event.target.value)} placeholder="Justifique a recusa" />
                      <div className="grid grid-cols-2 gap-2">
                        <Button type="button" variant="outline" disabled={busy} onClick={() => setRecusarId('')}>Voltar</Button>
                        <Button type="button" variant="destructive" disabled={busy || motivo.trim().length < 3}
                          onClick={() => executar('recusar', item)}>Recusar</Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </article>
          ))}
          {!fila.some((item) => item.status === filtro || (filtro === 'PENDENTE' && item.status === 'PROCESSANDO')) && (
            <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
              Nenhum informe nesta situação.
            </div>
          )}
        </section>
      ) : aba === 'custos' && admTotal ? (
        <section className="space-y-3">
          <div className="flex items-center gap-2 rounded-xl border bg-card p-3">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <p className="text-xs text-muted-foreground">
              Custos reservados ao Administrador Total. Valores do documento oficial do motor.
            </p>
          </div>
          {[...custos.lavouras].sort((a, b) => b.custo_total - a.custo_total).map((item) => (
            <div key={item.lavoura_id} className="rounded-2xl border bg-card p-4">
              <h3 className="text-sm font-bold">{item.lavoura_nome}</h3>
              <strong className="mt-2 block text-xl tabular-nums">{money(item.custo_total)}</strong>
              <p className="mt-1 text-xs text-muted-foreground">
                {item.quantidade_informes} saída(s) aprovadas
              </p>
            </div>
          ))}
          {!custos.lavouras.length && <p className="rounded-xl border p-6 text-center text-xs text-muted-foreground">Nenhuma saída aprovada ainda.</p>}
        </section>
      ) : null}
    </div>
  );
}
