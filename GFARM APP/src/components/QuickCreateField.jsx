import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { hasPermission } from '@/lib/permissions';
import { api } from '@/api/apiClient';
import { invalidateEntidade } from '@/lib/useEntidades';
import { localizarPessoaExistente, normalizarNome, normalizarPlaca, localizarVeiculoExistente } from '@/lib/cadastroPesagemRapido';
import { proximoCodigoInterno } from '@/lib/produtoCodigo';
import { nextMaquinaCodigo } from '@/lib/maquinas';
import { nextDepositoNumber, depositoLabel } from '@/lib/depositos';
import { UNIDADES } from '@/lib/units';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

const tipos = {
  fornecedor: ['Pessoa', 'Fornecedor', 'is_fornecedor'],
  cliente: ['Pessoa', 'Cliente', 'is_cliente'],
  motorista: ['Pessoa', 'Motorista', 'is_motorista'],
  transportadora: ['Pessoa', 'Transportadora', 'is_transportadora'],
  pessoa: ['Pessoa', 'Pessoa'],
  produto: ['Produto', 'Produto'],
  maquina: ['Maquina', 'Máquina'],
  veiculo: ['Veiculo', 'Veículo'],
  deposito: ['Deposito', 'Depósito'],
  gaveta: ['Gaveta', 'Gaveta'],
  setor: ['Setor', 'Setor'],
  lavoura: ['Lavoura', 'Lavoura'],
  cultura: ['Cultura', 'Cultura'],
  safra: ['AnoSafra', 'Ano safra'],
};

const norm = normalizarNome;
const trim = (v) => String(v || '').trim();
const initial = (config, text) => ({
  nome: config.type === 'veiculo' || config.type === 'gaveta' ? '' : trim(text),
  placa: config.type === 'veiculo' ? normalizarPlaca(text) : '',
  codigo: config.type === 'gaveta' ? trim(text) : '',
  setor_id: config.setorId || '', deposito_id: config.depositoId || '',
  unidade: 'un', hectares: '', venda: Boolean(config.venda),
  permite_abastecimento: Boolean(config.abastecimento),
});
const optionsFor = (rows, label = r => r.nome) => rows.map(r => ({ value: r.id, label: label(r) }));

function QuickCreateDialog({ config, text, onClose, onCreated }) {
  const [form, setForm] = useState(() => initial(config, text));
  const [lists, setLists] = useState({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [existing, setExisting] = useState(null);
  const [entity, title, profile] = tipos[config.type];
  const set = (key, value) => { setForm(prev => ({ ...prev, [key]: value })); setExisting(null); setError(''); };

  useEffect(() => {
    let alive = true;
    const names = new Set([entity]);
    if (['Produto', 'Deposito'].includes(entity)) names.add('Setor');
    if (entity === 'Gaveta') names.add('Deposito');
    Promise.all([...names].map(async name => [name, await api.entities[name].list()]))
      .then(entries => { if (alive) setLists(Object.fromEntries(entries)); })
      .catch(err => { if (alive) setError(String(err?.message || err)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [entity]);

  async function finish(record) {
    // Refresh only master data. No stock operation or stock adjustment is called.
    try { await invalidateEntidade(entity); } catch { /* creation is already committed */ }
    await config.onRefresh?.();
    await onCreated(record);
    onClose();
  }

  async function save(event) {
    event.preventDefault();
    event.stopPropagation();
    if (lock.current || loading) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const rows = await api.entities[entity].list();
      let payload;
      const nome = trim(form.nome);
      if (entity !== 'Veiculo' && entity !== 'Gaveta' && !nome) throw Error('Informe o nome.');
      if (entity === 'Pessoa') {
        const matches = localizarPessoaExistente(rows, nome, form.documento);
        if (matches.length) {
          if (matches.length !== 1) throw Error('Há mais de um cadastro semelhante. Confira em Cadastros > Pessoas.');
          const match = matches[0];
          if (!profile || match[profile]) { await finish(match); return; }
          // Never mutate a profile silently; require a second, explicit action.
          setExisting(match); return;
        }
        payload = { nome, documento: trim(form.documento), telefone: trim(form.telefone),
          is_cliente: profile === 'is_cliente', is_fornecedor: profile === 'is_fornecedor',
          is_motorista: profile === 'is_motorista', is_transportadora: profile === 'is_transportadora',
          ...(profile === 'is_motorista' ? { cnh: trim(form.cnh) } : {}) };
      } else if (entity === 'Veiculo') {
        const placa = normalizarPlaca(form.placa);
        if (placa.length !== 7) throw Error('Informe uma placa de 7 caracteres.');
        const match = localizarVeiculoExistente(rows, placa);
        if (match) { await finish(match); return; }
        payload = { placa, modelo: trim(form.modelo) };
      } else if (entity === 'Produto') {
        if (!form.setor_id || !(lists.Setor || []).some(r => r.id === form.setor_id && (!config.allowedSectorIds || config.allowedSectorIds.includes(r.id)))) throw Error('Selecione um setor válido.');
        if (!UNIDADES.some(g => g.itens.some(u => u.value === form.unidade))) throw Error('Selecione uma unidade válida.');
        const match = rows.find(r => norm(r.nome) === norm(nome) && r.setor_id === form.setor_id &&
          norm(r.codigo_referencia) === norm(form.codigo_referencia) && r.unidade === form.unidade);
        if (match) {
          if (config.venda && !match.venda) throw Error('Produto existente não habilitado para venda. Confira o cadastro oficial.');
          await finish(match); return;
        }
        payload = { nome, codigo: proximoCodigoInterno(rows), codigo_referencia: trim(form.codigo_referencia),
          setor_id: form.setor_id, unidade: form.unidade, venda: Boolean(form.venda) };
        // Deliberately no quantidade, custo_unitario, lote, saldo, or movimentacao.
      } else if (entity === 'Maquina') {
        const match = rows.find(r => norm(r.nome) === norm(nome));
        if (match) {
          if (config.abastecimento && !match.permite_abastecimento) throw Error('Máquina existente não habilitada para abastecimento.');
          await finish(match); return;
        }
        payload = { nome, codigo: nextMaquinaCodigo(rows), descricao: trim(form.descricao),
          permite_abastecimento: Boolean(form.permite_abastecimento) };
      } else if (entity === 'Deposito') {
        if (config.setorId && form.setor_id !== config.setorId) throw Error('O setor precisa corresponder ao formulário original.');
        const match = rows.find(r => norm(r.nome) === norm(nome) && (r.setor_id || '') === (form.setor_id || ''));
        if (match) {
          if (config.excludedId === match.id) throw Error('Selecione outro depósito.');
          await finish(match); return;
        }
        payload = { nome, numero: nextDepositoNumber(rows), setor_id: form.setor_id || null, descricao: trim(form.descricao) };
      } else if (entity === 'Gaveta') {
        const codigo = trim(form.codigo);
        if (!codigo || !form.deposito_id || !(lists.Deposito || []).some(r => r.id === form.deposito_id)) throw Error('Informe o código e o depósito.');
        const match = rows.find(r => norm(r.codigo) === norm(codigo));
        if (match) {
          if (config.excludedId === match.id) throw Error('Selecione outra gaveta.');
          if (match.deposito_id !== form.deposito_id) throw Error('Este código já pertence a outro depósito.');
          await finish(match); return;
        }
        payload = { codigo, deposito_id: form.deposito_id, descricao: trim(form.descricao) };
      } else {
        const match = rows.find(r => norm(r.nome) === norm(nome));
        if (match) { await finish(match); return; }
        payload = { nome };
        if (entity === 'Lavoura') {
          const hectares = Number(String(form.hectares || '0').replace(',', '.'));
          if (!Number.isFinite(hectares) || hectares < 0) throw Error('Área inválida.');
          payload.hectares = hectares;
        }
        if (entity === 'Setor') Object.assign(payload, { descricao: trim(form.descricao), controla_validade: Boolean(form.controla_validade) });
      }
      const saved = await api.entities[entity].create(payload);
      if (!saved?.id) throw Error('O servidor não confirmou o cadastro.');
      await finish(saved);
    } catch (err) { setError(String(err?.message || err)); }
    finally { lock.current = false; setBusy(false); }
  }

  async function enableProfile() {
    if (!existing || lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const saved = await api.entities.Pessoa.update(existing.id, { [profile]: true });
      await finish(saved?.id ? saved : { ...existing, [profile]: true });
    } catch (err) { setError(String(err?.message || err)); }
    finally { lock.current = false; setBusy(false); }
  }

  const field = (key, label, required = false, type = 'text') => (
    <label className="grid gap-1 text-xs font-medium">{label}
      <Input value={form[key] || ''} required={required} type={type} onChange={e => set(key, e.target.value)} disabled={busy} />
    </label>
  );
  const select = (key, label, options, required, fixed = false) => (
    <label className="grid gap-1 text-xs font-medium">{label}
      <select className="h-9 w-full rounded-md border glass-input px-2 text-sm" value={form[key] || ''} required={required} disabled={busy || fixed} onChange={e => set(key, e.target.value)}>
        <option value="">Selecionar...</option>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  const check = (key, label, fixed = false) => <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(form[key])} disabled={busy || fixed} onChange={e => set(key, e.target.checked)} />{label}</label>;

  return (
    <Dialog open onOpenChange={open => { if (!open && !lock.current) onClose(); }}>
      <DialogContent className="max-w-md p-4" onPointerDownOutside={e => e.preventDefault()} onEscapeKeyDown={e => { if (lock.current) e.preventDefault(); }}>
        <DialogTitle>Cadastro de {title}</DialogTitle>
        <DialogDescription className="sr-only">Cadastro rápido no sistema oficial, sem alterar o formulário original.</DialogDescription>
        <form className="grid gap-3" onSubmit={save} onClick={e => e.stopPropagation()}>
          {entity === 'Veiculo' ? <>{field('placa', 'Placa *', true)}{field('modelo', 'Modelo')}</> :
            entity === 'Gaveta' ? field('codigo', 'Código da gaveta *', true) : field('nome', entity === 'Pessoa' ? 'Nome / razão social *' : 'Nome *', true)}
          {entity === 'Pessoa' && <>{field('documento', 'CPF / CNPJ')}{field('telefone', 'Telefone')}{profile === 'is_motorista' && field('cnh', 'CNH')}</>}
          {['Produto','Deposito'].includes(entity) && select('setor_id', entity === 'Produto' ? 'Setor *' : 'Setor', optionsFor((lists.Setor || []).filter(r => !config.allowedSectorIds || config.allowedSectorIds.includes(r.id))), entity === 'Produto', Boolean(config.setorId))}
          {entity === 'Gaveta' && select('deposito_id','Depósito *', optionsFor(lists.Deposito || [], depositoLabel), true, Boolean(config.depositoId))}
          {entity === 'Produto' && <>{select('unidade','Unidade *',UNIDADES.flatMap(g => g.itens),true)}{field('codigo_referencia','Código de referência')}{check('venda','Disponível para venda',Boolean(config.venda))}<p className="text-xs text-muted-foreground">Novo produto sem saldo. Entradas, lotes e custos são tratados pelo motor de estoque.</p></>}
          {entity === 'Maquina' && check('permite_abastecimento','Permite abastecimento',Boolean(config.abastecimento))}
          {entity === 'Lavoura' && field('hectares','Área (ha)')}
          {['Maquina','Deposito','Gaveta','Setor'].includes(entity) && field('descricao','Descrição')}
          {entity === 'Setor' && check('controla_validade','Controla validade')}
          {loading && <p className="text-xs text-muted-foreground">Carregando cadastros...</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {existing && <div className="space-y-2 rounded-md border p-2 text-sm"><p>{existing.nome} já está cadastrado. Habilitar também o perfil de {title.toLowerCase()}?</p><Button type="button" size="sm" onClick={enableProfile} disabled={busy}>Habilitar perfil e selecionar</Button></div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button type="submit" disabled={busy || loading || !lists[entity] || Boolean(existing)}>{busy ? 'Salvando...' : 'Salvar e selecionar'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function QuickCreateField({ config, text = '', disabled = false, onCreated, children }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [seed, setSeed] = useState('');
  const pointerSeed = useRef(null);
  const cfg = typeof config === 'string' ? { type: config } : config;
  const permitted = cfg && tipos[cfg.type] && (
    hasPermission(user, 'page.cadastros') ||
    (pathname.startsWith('/pesagem') && hasPermission(user, 'page.pesagem') &&
      ['motorista','transportadora','fornecedor','veiculo'].includes(cfg.type))
  );
  if (!permitted || disabled) return children;
  return (
    <div className="flex min-w-0 items-stretch gap-1">
      <div className="min-w-0 flex-1">{children}</div>
      <button type="button" className="gfarm-quick-create shrink-0 self-stretch rounded-md border glass-pill px-2 text-primary hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" title={'Cadastrar ' + tipos[cfg.type][1].toLowerCase()} aria-label={'Cadastrar ' + tipos[cfg.type][1].toLowerCase()} onPointerDown={() => { pointerSeed.current = text; }} onClick={e => { e.preventDefault(); e.stopPropagation(); setSeed(pointerSeed.current ?? text); pointerSeed.current = null; setOpen(true); }}>
        <Plus className="h-4 w-4" />
      </button>
      {open && <QuickCreateDialog config={cfg} text={seed} onClose={() => setOpen(false)} onCreated={onCreated} />}
    </div>
  );
}
