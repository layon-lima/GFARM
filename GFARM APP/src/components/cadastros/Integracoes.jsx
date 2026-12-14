import { useEffect, useState } from 'react';
import { ArrowRight, Pause, Plus, RefreshCw } from 'lucide-react';
import { api } from '@/api/apiClient';
import SearchSelect from '@/components/SearchSelect';
import { Button } from '@/components/ui/button';

const origens = { ABASTECIMENTO: 'Abastecimento', SAIDA_CONSUMO: 'Saída para consumo' };
const inicial = { origem: 'ABASTECIMENTO', filtro: '', controle: '', devedor: '', modo: '', preco: '' };
const quando = data => new Date(data).toLocaleString('pt-BR');
const reais = valor => Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const campo = 'h-10 w-full rounded-md border bg-background px-3 text-sm';

export default function Integracoes() {
  const [dados, setDados] = useState(null);
  const [form, setForm] = useState(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  async function atualizar(acao) {
    setErro('');
    setOcupado(true);
    try {
      if (acao) {
        await acao();
        setForm(null);
      }
      setDados(await api.central.painel());
    } catch (e) {
      setErro(e.message);
    } finally {
      setOcupado(false);
    }
  }
  useEffect(() => { atualizar(); }, []);

  const destino = dados?.controles.find(c => c.id === form?.controle);
  const opcoes = dados?.opcoes[form?.origem] || [];
  const selecionado = opcoes.find(o => o.id === form?.filtro);
  const alterar = campos => setForm(f => ({ ...f, ...campos }));
  const preco = form?.modo === 'fixo' ? form.preco.replace(',', '.') : null;
  const valido = dados?.online && destino && selecionado && form.devedor && form.modo &&
    (preco === null || (/^\d{1,12}(\.\d{1,6})?$/.test(preco) && Number(preco) > 0));

  function ativar() {
    if (!valido) return;
    const valor = preco ? 'R$ ' + form.preco + ' por unidade' : 'custo do estoque';
    if (window.confirm('Ativar para movimentações futuras?\n' + selecionado.nome + ' → ' +
      destino.nome + '\nDébito de ' + destino[form.devedor] + ' pelo ' + valor + '.')) {
      atualizar(() => api.central.ativar({ origem: form.origem, filtro: form.filtro,
        destino, devedor: form.devedor, preco }));
    }
  }

  return <div className="space-y-4 p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 className="font-semibold">Regras de lançamento</h3>
        <p className="text-xs text-muted-foreground">
          {dados?.online ? 'Central conectada' : dados ? 'Central sem conexão' : 'Consultando a Central…'}
          {dados?.contato && ' · Último contato em ' + quando(dados.contato)}
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={ocupado || !!form} onClick={() => atualizar()}>
          <RefreshCw className="mr-2 h-4 w-4" />Atualizar
        </Button>
        <Button size="sm" disabled={ocupado || !!form || !dados} onClick={() => setForm(inicial)}>
          <Plus className="mr-2 h-4 w-4" />Nova regra
        </Button>
      </div>
    </div>
    {erro && <p role="alert" className="text-destructive">{erro}</p>}
    {dados && !dados.online && <p className="rounded-lg border bg-muted/40 p-3">
      A ativação fica disponível quando a Central enviar a lista de controles. As regras existentes permanecem salvas.
    </p>}
    {form && <div className="space-y-4 rounded-xl border bg-card p-4">
      <div className="grid gap-4 md:grid-cols-2">
        <label>Movimentação
          <select className={campo} value={form.origem} onChange={e => alterar({ origem: e.target.value, filtro: '', modo: '', preco: '' })}>
            {Object.entries(origens).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
        </label>
        <div>{form.origem === 'ABASTECIMENTO' ? 'Máquina' : 'Produto'}
          <SearchSelect placeholder="Buscar pelo nome ou código" value={form.filtro}
            options={opcoes.map(o => ({ value: o.id, label: o.nome }))} onChange={filtro => alterar({ filtro })} />
        </div>
        <div>Controle de acerto da Central
          <SearchSelect placeholder="Escolher controle" value={form.controle}
            options={dados.controles.map(c => ({ value: c.id, label: c.nome + ' · ' + c.A + ' × ' + c.B }))}
            onChange={controle => alterar({ controle, devedor: '' })} />
          {dados.online && !dados.controles.length && <p>Nenhum acerto ativo com participantes cadastrados.</p>}
        </div>
        <label>Quem fica devendo?
          <select className={campo} disabled={!destino} value={form.devedor} onChange={e => alterar({ devedor: e.target.value })}>
            <option value="">Escolher participante</option>
            {destino && ['A', 'B'].map(k => <option key={k} value={k}>{destino[k]}</option>)}
          </select>
        </label>
        <label>Valor do lançamento
          <select className={campo} value={form.modo} onChange={e => alterar({ modo: e.target.value })}>
            <option value="">Escolher cálculo</option>
            <option value="estoque">Custo total registrado no estoque</option>
            <option value="fixo">Quantidade × preço fixo</option>
          </select>
        </label>
        {form.modo === 'fixo' && <label>Preço por unidade do estoque (R$)
          <input inputMode="decimal" className={campo} value={form.preco} placeholder="0,00" onChange={e => alterar({ preco: e.target.value })} />
        </label>}
      </div>
      <p className="text-xs text-muted-foreground">Só entram novas movimentações. Estornos geram compensação no sentido inverso. Períodos fechados ficam pendentes para conferência.</p>
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={ocupado} onClick={() => setForm(null)}>Cancelar</Button>
        <Button disabled={!valido || ocupado} onClick={ativar}>Ativar regra</Button>
      </div>
    </div>}
    {dados?.regras.length === 0 && !form && <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">
      Nenhuma regra criada. Escolha uma máquina ou um produto e o controle que receberá os lançamentos.
    </p>}
    {dados?.regras.map(r => <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <div>
        <div className="flex flex-wrap items-center gap-2 font-semibold">
          {r.descricao}<ArrowRight className="h-4 w-4 text-primary" />{r.destino.nome}
        </div>
        <p>{origens[r.origem]} · Débito de {r.destino[r.devedor]} · {r.preco ? 'R$ ' + r.preco.replace('.', ',') + ' por unidade' : 'Custo do estoque'}</p>
        <p className="text-xs text-muted-foreground">{r.fim ? 'Pausada em ' + quando(r.fim) : 'Ativa desde ' + quando(r.inicio)}</p>
      </div>
      {r.fim ? <Button variant="outline" size="sm" disabled={ocupado || !!form}
        onClick={() => setForm({ origem: r.origem, filtro: r.filtro, controle: r.destino.id,
          devedor: '', modo: r.preco ? 'fixo' : 'estoque', preco: r.preco || '' })}>Usar como modelo</Button>
        : <Button variant="outline" size="sm" disabled={ocupado || !!form} onClick={() => {
          if (window.confirm('Pausar esta regra? Movimentações anteriores e seus estornos continuam vinculados.')) atualizar(() => api.central.pausar(r.id));
        }}><Pause className="mr-1 h-4 w-4" />Pausar</Button>}
    </div>)}
    {!!dados?.eventos.length && <div className="overflow-x-auto">
      <h3 className="mb-2 font-semibold">Pendências e últimos lançamentos</h3>
      <table className="w-full text-left text-xs">
        <thead><tr>{['Data', 'Movimentação', 'Controle', 'Valor', 'Situação'].map(c => <th className="p-2" key={c}>{c}</th>)}</tr></thead>
        <tbody>{dados.eventos.map(e => <tr key={e.id} className="border-t">
          <td className="p-2">{quando(e.criado)}</td><td>{e.acao === 'estorno' && 'Estorno · '}{e.numero}</td>
          <td>{e.destino}</td><td>{reais(e.valor)}</td>
          <td className={e.erro ? 'text-destructive' : ''}>{e.erro || (e.lancamento ? 'Lançamento nº ' + e.lancamento : 'Aguardando envio')}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </div>;
}
