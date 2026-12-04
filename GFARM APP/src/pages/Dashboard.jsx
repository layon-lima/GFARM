import { useMemo, useState } from 'react';
import { Card } from '@/components/ui/card';
import { PackageSearch } from 'lucide-react';
import StockColumnFilter, { hasStockFilters } from '@/components/StockColumnFilter';
import ProductsTable from '@/components/ProductsTable';
import SearchBar from '@/components/SearchBar';
import { useEntidades } from '@/lib/useEntidades';
import { filterProdutos, matchTerm, getStatusEstoque } from '@/lib/estoqueFilters';

const FILTROS_INICIAIS = {
  nome: '',
  imagem: '',
  reservado_min: '', reservado_max: '',
  disponivel_min: '', disponivel_max: '',
  setor_id: [],
  estoque: '',
  deposito_id: [],
  maquina_id: [],
  gaveta_id: [],
  unidade: [],
  codigo: '',
  referencia: '',
  quantidade_min: '',
  quantidade_max: '',
  valor_unit_min: '',
  valor_unit_max: '',
  valor_total_min: '',
  valor_total_max: '',
};

export default function Dashboard() {
  const [filtros, setFiltros] = useState(FILTROS_INICIAIS);
  const [busca, setBusca] = useState('');

  const { data, loading } = useEntidades({
    Produto: {},
    Setor: {},
    Maquina: {},
    Gaveta: {},
    Deposito: {},
    Lote: {},
    SaldoEstoque: {},
  });

  const {
    Produto: produtos = [],
    Setor: setores = [],
    Maquina: maquinas = [],
    Gaveta: gavetas = [],
    Deposito: depositos = [],
    Lote: lotes = [],
    SaldoEstoque: saldos = [],
  } = data;

  const porFiltros = useMemo(
    () => filterProdutos(produtos, { ...filtros, estoque: '' }, saldos),
    [produtos, filtros, saldos]
  );

  const pesquisados = useMemo(() => {
    const termos = busca
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    if (termos.length === 0) return porFiltros;

    return porFiltros.filter((produto) =>
      termos.every((termo) =>
        matchTerm(
          produto,
          termo,
          maquinas,
          gavetas,
          depositos,
          saldos,
          setores,
          lotes
        )
      )
    );
  }, [
    porFiltros,
    busca,
    maquinas,
    gavetas,
    depositos,
    saldos,
    setores,
    lotes,
  ]);

  // Status is classified against the same search result before the status
  // filter, so a selected status cannot change merely by selecting itself.
  const statusMedia = useMemo(() => {
    const positivos = pesquisados.filter(p => Number(p.quantidade) > 0);
    return positivos.reduce((sum, p) => sum + Number(p.quantidade), 0) / (positivos.length || 1);
  }, [pesquisados]);
  const filtered = useMemo(() => filtros.estoque
    ? pesquisados.filter(p => getStatusEstoque(p.quantidade, statusMedia) === filtros.estoque)
    : pesquisados, [pesquisados, filtros.estoque, statusMedia]);
  const filterData = { setores, maquinas, gavetas, depositos, produtos };
  const activeFilters = hasStockFilters(filtros);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center py-20">
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-muted border-t-primary" />
      </div>
    );
  }

  return (
    <div className="gfarm-stock-search flex min-w-0 flex-col gap-2 px-3 py-2 md:h-full md:min-h-0 lg:px-4">
      <header className="gfarm-stock-searchbar flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border bg-card p-2">
        <h1 className="flex shrink-0 items-center gap-1.5 text-lg font-semibold tracking-tight">
          <PackageSearch className="h-4 w-4 text-primary" /> Pesquisa de Estoque
        </h1>
        <div className="min-w-[min(100%,240px)] flex-1">
          <SearchBar compact
            value={busca} onChange={setBusca} produtos={porFiltros}
            maquinas={maquinas} gavetas={gavetas} depositos={depositos}
            saldos={saldos} setores={setores} lotes={lotes}
          />
        </div>
      </header>
      <Card className="gfarm-stock-panel flex min-h-0 min-w-0 flex-1 flex-col rounded-xl border p-1.5 shadow-none">
        <ProductsTable compact
          produtos={filtered} setores={setores} maquinas={maquinas}
          gavetas={gavetas} depositos={depositos} statusMedia={statusMedia}
          onClearFilters={activeFilters ? () => setFiltros(FILTROS_INICIAIS) : undefined}
          renderColumnFilter={col => <StockColumnFilter column={col} filtros={filtros}
            setFiltros={setFiltros} data={filterData} />}
        />
      </Card>
    </div>
  );
}
