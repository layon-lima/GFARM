import { fatorParaUnidadeBase, precoFiscalNaUnidadeBase } from './custoRecebimentoNfe.js';
import { validarItemNfe } from './nfeParser.js';
import { setorControlaValidade } from './lotes.js';

// Separa os campos fiscais (imutáveis) das escolhas de recebimento. A prévia
// e o envio usam a mesma conferência, sem calcular um novo saldo no navegador.
export function dadosFiscais(nota, item, indice) {
  return {
    origem_id: `arquivo-${indice}`, numero_nota: nota.nNF, fornecedor: nota.emitente,
    produto: item.xProd, codigo_produto: item.cProd, unidade: item.uCom,
    quantidade: item.qCom, valor_unitario: item.vUnCom, valor_total: item.vProd,
  };
}

export function destinosDoProduto(produto, item, { depositos, gavetas, maquinas }) {
  const deposito = depositos.find(d => d.id === produto?.deposito_id &&
    (!produto.setor_id || d.setor_id === produto.setor_id));
  const noDeposito = (lista, id) => deposito && lista.some(x => x.id === id && x.deposito_id === deposito.id) ? id : '';
  return {
    produto_id: produto?.id || '', deposito_id: deposito?.id || '',
    gaveta_id: noDeposito(gavetas, produto?.gaveta_id), maquina_id: noDeposito(maquinas, produto?.maquina_id),
    codigo_referencia: produto?.codigo_referencia || item.cProd || '', fator: '',
  };
}

const decimal = valor => {
  const texto = String(valor ?? '').trim();
  if (/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(texto)) return Number(texto.replaceAll('.', '').replace(',', '.'));
  return /^\d+(?:[.,]\d+)?$/.test(texto) ? Number(texto.replace(',', '.')) : NaN;
};

// Apenas apresentação: o motor recebe os valores fiscais originais e calcula em Decimal.
function arredondar(valor, casas) {
  if (!Number.isFinite(valor)) return null;
  const escala = 10 ** casas;
  return Math.round(Number((valor * escala).toPrecision(15))) / escala;
}

export function conferirItem(item, dados, edicao, produto, cadastros) {
  const quantidade = decimal(edicao.quantidade);
  const padrao = produto ? fatorParaUnidadeBase(dados, produto) : null;
  const fator = padrao ?? (edicao.fator ? decimal(edicao.fator) : null);
  const exigeValidade = produto && setorControlaValidade(produto.setor_id, cadastros.setores);
  const semPreco = item.vUnCom == null && item.vProd == null;
  const fiscal = produto && fator > 0 ? precoFiscalNaUnidadeBase(dados, produto, fator) : null;
  const medio = produto?.custo_unitario == null || produto.custo_unitario === '' ? null : arredondar(Number(produto.custo_unitario), 6);
  const custo = semPreco ? (medio > 0 ? medio : null) : arredondar(fiscal, 6);
  const convertida = quantidade * fator;
  const base = arredondar(convertida, 3);
  let erro = '';
  if (item.vUnCom != null && item.vProd != null && !validarItemNfe(item).ok) {
    erro = 'O total do item não confere com a quantidade e o preço da NF-e. Confira o arquivo.';
  } else if (!produto) erro = 'Selecione o produto do estoque.';
  else if (!cadastros.depositos.some(d => d.id === edicao.deposito_id && (!produto.setor_id || d.setor_id === produto.setor_id))) {
    erro = 'Escolha um depósito do setor deste produto.';
  } else if (edicao.gaveta_id && !cadastros.gavetas.some(g => g.id === edicao.gaveta_id && g.deposito_id === edicao.deposito_id)) {
    erro = 'Confira a gaveta de destino.';
  } else if (!(quantidade > 0 && quantidade <= item.qCom) || !Number.isFinite(quantidade)) {
    erro = 'Informe uma quantidade maior que zero e até o total da NF-e.';
  } else if (Number(quantidade.toFixed(3)) !== quantidade) erro = 'Use até três casas decimais na quantidade recebida.';
  else if (!Number.isFinite(fator) || fator <= 0 || Number(fator.toFixed(6)) !== fator) erro = 'Informe um fator positivo com até seis casas decimais.';
  else if (!(base > 0) || Math.abs(base - convertida) > Number.EPSILON * base * 2) {
    erro = `A quantidade convertida precisa ter até três casas decimais em ${produto.unidade}.`;
  }
  else if (!semPreco && custo == null) erro = 'Confira o preço fiscal e a conversão.';
  else if (exigeValidade && !edicao.validade) erro = 'Informe a validade do produto.';
  const valor = custo != null && !erro ? arredondar(base * custo, 2) : null;
  return { quantidade, fator, padrao, base, custo, medio, valor, semPreco, exigeValidade, erro };
}

export function validarPrecosAgrupados(linhas) {
  const comPreco = new Set(linhas.filter(l => l.produto && !l.conferencia.semPreco).map(l => l.produto.id));
  const conflito = linhas.find(l => l.conferencia.semPreco && !(l.conferencia.medio > 0) && comPreco.has(l.produto?.id));
  return conflito ? `Item ${conflito.item.nItem}: o mesmo produto aparece com e sem preço e ainda não tem média. Confira o XML da NF-e.` : '';
}

export function prepararEntrada({ item, edicao, produto, conferencia }) {
  const { quantidade, fator, exigeValidade, erro } = conferencia;
  if (erro || edicao.ignorar) throw new Error(erro || 'Item não selecionado.');
  const detalhe = [`NFITEM:${item.nItem}`, item.xProd, item.CFOP && `CFOP ${item.CFOP}`,
    item.NCM && `NCM ${item.NCM}`, item.lote && `Lote ${item.lote}`,
    `NF: ${item.qCom} ${item.uCom}`, item.vUnCom != null && `Unit. ${item.vUnCom}`,
    item.vProd != null && `Total ${item.vProd}`].filter(Boolean).join(' | ');
  return {
    produto_id: produto.id, quantidade, unidade: item.uCom, fator_conversao: fator,
    deposito_destino_id: edicao.deposito_id, gaveta_destino_id: edicao.gaveta_id || '',
    data_validade: exigeValidade ? edicao.validade : undefined,
    fiscal_nfe: { quantidade: item.qCom, valor_unitario: item.vUnCom, valor_total: item.vProd },
    observacao: detalhe,
  };
}
