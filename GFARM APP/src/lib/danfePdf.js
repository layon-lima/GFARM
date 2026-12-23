import { validarItemNfe } from './nfeParser.js';

// DANFE com camada de texto. A posição na página é o que distingue valores
// do produto de desconto, base de cálculo e impostos; nunca ler pelos últimos
// números da linha. A confirmação e o cálculo de estoque ficam fora daqui.
function falha(motivo) {
  throw new Error(`${motivo} Importe o XML da NF-e para conferir os dados.`);
}

function normalizar(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

function linhasDaPagina(pagina) {
  const palavras = [];
  for (const { str, transform, width, height } of pagina) {
    if (!str?.trim() || !transform) continue;
    const [, , , escala, x, y] = transform;
    const h = Math.abs(height || escala || 8);
    const passo = Math.abs(width) / str.length || h * 0.5;
    for (const parte of str.matchAll(/\S+/g)) {
      const palavra = parte[0];
      const centro = x + (parte.index + palavra.length / 2) * passo;
      palavras.push({ str: palavra, tag: normalizar(palavra).replace(/[^A-Z0-9]/g, ''), x: centro, y, h });
    }
  }
  // A ordem dos comandos no PDF não é necessariamente a ordem de leitura.
  const linhas = [];
  for (const p of palavras.sort((a, b) => b.y - a.y)) {
    const linha = linhas.at(-1);
    if (!linha || linha[0].y - p.y > Math.min(linha[0].h, p.h) * 0.45) linhas.push([p]);
    else linha.push(p);
  }
  return linhas.map(linha => linha.sort((a, b) => a.x - b.x));
}

const texto = linha => linha.map(p => p.str).join(' ');

function numero(s) {
  // Não usar parseFloat: "5.000,0000" são cinco mil, não cinco.
  if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,10})?$/.test(s)) return null;
  const valor = Number(s.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(valor) && valor <= Number.MAX_SAFE_INTEGER / 100 ? valor : null;
}

function cabecalho(linhas) {
  const i = linhas.findIndex(linha => linha.some(p => p.tag === 'CFOP')
    && linha.some(p => /^(NCM(?:SH)?|CST|CSOSN|UN|UNID|QTDE?|QUANT|QUANTIDADE)$/.test(p.tag)));
  if (i < 0) return null;
  // Cabeçalhos como VALOR / UNITÁRIO são frequentes em duas linhas.
  const faixa = linhas.slice(Math.max(0, i - 1), i + 2).flatMap(linha => linha.map((p, j) => {
    const anterior = linha[j - 1];
    // Quando "V. UNIT." e "V. TOTAL" vêm na mesma linha, tomar o centro
    // do título inteiro, não da última palavra (preços ficam à direita).
    if (/^(?:UNIT|TOT|DESC)/.test(p.tag) && /^(?:V|VL|VR|VLR|VAL|VALOR)$/.test(anterior?.tag)) {
      return { ...p, x: (anterior.x + p.x) / 2 };
    }
    return p;
  })).sort((a, b) => a.x - b.x);
  const coluna = (padrao, depois = -Infinity) => faixa.find(p => p.x > depois && padrao.test(p.tag))?.x;
  const ncm = coluna(/^NCM(?:SH)?$/);
  const cfop = coluna(/^CFOP$/);
  const un = coluna(/^(UN|UND|UNID|UNIDADE)$/, cfop);
  const qtd = coluna(/^(QT|QTD|QTDE|QTDADE|QUANT|QUANTIDADE)$/, un);
  const unit = coluna(/^(?:V|VL|VR|VLR|VAL|VALOR)?UNIT(?:ARIO)?$/, qtd);
  const total = coluna(/^(?:V|VL|VR|VLR|VAL|VALOR)?TOT(?:AL)?$/, unit);
  if (!(ncm < cfop && cfop < un && un < qtd && qtd < unit && unit < total)) {
    falha('As colunas de produtos do DANFE não estão legíveis.');
  }
  const desc = coluna(/^(?:V|VL|VR|VLR|VAL|VALOR)?DESC(?:ONTO)?$/, unit);
  return { i, ncm, cfop, un, qtd, unit, total, desc };
}

function produtos(linhas, cab, items) {
  const { i, ncm, cfop, un, qtd, unit, total, desc } = cab;
  const inicioTotal = ((desc < total ? desc : unit) + total) / 2;
  const fimTotal = desc > total ? (total + desc) / 2 : total + (total - inicioTotal);
  for (const linha of linhas.slice(i + 1)) {
    if (/^(DADOS ADICIONAIS|INFORMACOES (?:COMPLEMENTARES|ADICIONAIS)|CALCULO DO ISSQN|RESERVADO AO FISCO)/.test(normalizar(texto(linha)))) break;
    const j = linha.findIndex(p => Math.abs(p.x - cfop) < (un - cfop) * 0.75 && /^[1-7]\d{3}$/.test(p.str));
    if (j < 0) {
      // Preço/quantidade sem item identificado: não saltar uma linha incompleta.
      if (linha.some(p => p.x > (un + qtd) / 2 && p.x < fimTotal && numero(p.str) !== null)) {
        falha('Há valores sem um item identificável na tabela.');
      }
      continue;
    }
    const k = linha.findIndex(p => Math.abs(p.x - ncm) < (cfop - ncm) / 2 && /^(?:\d{8}|\d{4}\.\d{2}\.\d{2}|00)$/.test(p.str));
    const unidade = linha[j + 1];
    if (k < 2 || k >= j || !unidade || !/^(?=.*[A-Z])[A-Z0-9.²³/]{1,10}$/.test(normalizar(unidade.str))) {
      falha('Não foi possível separar código, produto e unidade no DANFE.');
    }
    const numeros = linha.slice(j + 2);
    function campo(de, ate) {
      const celula = numeros.filter(p => p.x > de && p.x <= ate && p.str !== 'R$');
      if (!celula.length) return null;
      const valor = numero(celula[0].str);
      if (celula.length !== 1 || valor === null) falha('Há valores ambíguos no DANFE.');
      return valor;
    }
    const qCom = campo((un + qtd) / 2, (qtd + unit) / 2);
    const vUnCom = campo((qtd + unit) / 2, (unit + (desc < total ? desc : total)) / 2);
    const vProd = campo(inicioTotal, fimTotal);
    if (!(qCom > 0) || (vUnCom === null && vProd === null)) falha('Faltam quantidade ou preço do produto.');
    if (vUnCom !== null && vProd !== null && !validarItemNfe({ qCom, vUnCom, vProd }).ok) {
      falha('O preço unitário e a quantidade não conferem com o total do produto.');
    }
    const vDesc = desc < total ? campo((unit + desc) / 2, inicioTotal)
      : desc > total ? campo(fimTotal, desc + (desc - total) / 2) : null;
    items.push({
      nItem: String(items.length + 1), cProd: linha[0].str, xProd: texto(linha.slice(1, k)),
      NCM: linha[k].tag, CFOP: linha[j].str, uCom: unidade.str, qCom, vUnCom, vProd,
      qTrib: null, uTrib: '', indTot: '', vDesc, vFrete: null, lote: '', validade: '', rastros: [],
    });
  }
}

// O quadro de impostos pode ter colunas extras (FCP, tributos aproximados,
// etc.). Só associar os demais valores quando todos os rótulos conferem.
function totais(linhas, rotulos) {
  const dados = { frete: null, seguro: null, desconto: null, outros: null, ipi: null };
  const prod = rotulos.findIndex(s => /TOT(?:AL)?\.? (?:DOS? |DE )?PROD(?:UTOS?)?\.?$/.test(s));
  const nota = rotulos.findIndex(s => /TOT(?:AL)?\.? (?:DA )?(?:NOTA(?: FISCAL)?|NF-?E?)\.?$/.test(s));
  function ultimo(i) {
    if (i < 0) return null;
    const rotulo = linhas[i].findLast(p => /TOT(?:AL)?$/.test(p.tag));
    const valor = linhas[i + 1]?.at(-1);
    return rotulo && valor && valor.x >= rotulo.x ? numero(valor.str) : null;
  }
  if (nota >= 0 && linhas[nota + 1]) {
    const campos = linhas[nota].map(p => {
      if (/^OUTR/.test(p.tag)) return 'outros';
      if (/^DESC(?:ONTO)?$/.test(p.tag)) return 'desconto';
      if (/^(FRETE|SEGURO|IPI)$/.test(p.tag)) return p.tag.toLowerCase();
      return null;
    }).filter(Boolean);
    const valores = linhas[nota + 1].filter(p => p.str !== 'R$').map(p => numero(p.str));
    if (campos.length === valores.length - 1 && valores.every(v => v !== null)) {
      campos.forEach((campo, i) => { dados[campo] = valores[i]; });
    }
  }
  return { ...dados, totalProdutos: ultimo(prod), valorNota: ultimo(nota) };
}

function nomeEmitente(linhas, textos, rotulos) {
  const canhoto = textos.slice(0, 8).join(' ');
  const nome = canhoto.match(/RECEBEMOS DE (.+?) (?:OS|O\(S\)) (?:PRODUTO|SERVI[CÇ]O)/i)?.[1];
  if (nome) return nome;
  const i = rotulos.findIndex(s => s.includes('IDENTIFICACAO DO EMITENTE'));
  if (i < 0) return '';
  // O quadro do emitente fica à esquerda do título DANFE. Não incorporar
  // ao nome a legenda que está ao lado ou a própria chave de acesso.
  const titulo = linhas.slice(0, i + 4).flat().find(p => p.tag === 'DANFE');
  if (!titulo) return '';
  const limite = titulo.x - 2 * titulo.h;
  for (const linha of linhas.slice(i + 1, i + 4)) {
    const candidato = texto(linha.filter(p => p.x < limite));
    if (candidato) return /^[A-Z0-9]/i.test(normalizar(candidato)) ? candidato : '';
  }
  return '';
}

function dadosDaNota(linhas) {
  const textos = linhas.map(texto);
  const rotulos = textos.map(normalizar);
  const destino = rotulos.findIndex(s => /^DESTINATARIO/.test(s));
  const entrega = rotulos.findIndex((s, i) => i >= destino && /NOME\s*\/?\s*RAZAO SOCIAL/.test(s));
  const cliente = entrega < 0 ? '' : textos[entrega + 1] || '';
  const doc = cliente.match(/\b(?:\d{2}\.?\d{3}\.?\d{3}\/?\d{4}|\d{3}\.?\d{3}\.?\d{3})-?\d{2}\b/);
  const emissao = rotulos.findIndex((s, i) => i >= destino && /DATA (?:D[AE] )?EMISSAO/.test(s));
  const data = emissao < 0 ? null : textos[emissao + 1]?.match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
  return {
    emitente: nomeEmitente(linhas, textos, rotulos),
    destinatario: doc ? cliente.slice(0, doc.index).trim() : '',
    documentoDestinatario: doc?.[0].replace(/\D/g, '') || '',
    dhEmi: data ? `${data[3]}-${data[2]}-${data[1]}` : '',
    ...totais(linhas, rotulos),
  };
}

export function parseDanfePages(pages) {
  const items = [];
  const chaves = new Set();
  let dados;
  for (const pagina of pages) {
    const linhas = linhasDaPagina(pagina);
    if (!linhas.length) falha('O PDF não tem texto legível.');
    const cab = cabecalho(linhas);
    if (!cab) falha('Não foi possível identificar a tabela de produtos do DANFE.');
    const topo = linhas.slice(0, cab.i);
    let leuChave = false;
    for (const linha of topo) {
      for (const chave of texto(linha).matchAll(/\b\d{4}(?:\s*\d{4}){10}\b/g)) {
        leuChave = true;
        chaves.add(chave[0].replace(/\s/g, ''));
      }
    }
    if (!leuChave) falha('Uma página está sem chave de acesso legível.');
    dados ??= dadosDaNota(topo);
    produtos(linhas, cab, items);
  }
  if (!items.length) falha('O PDF não contém itens legíveis.');
  const [chave] = chaves;
  if (chaves.size !== 1 || chave.slice(20, 22) !== '55' || !Number(chave.slice(25, 34))) {
    falha('Não foi possível identificar uma única chave da NF-e.');
  }
  if (dados.totalProdutos !== null) {
    const soma = items.reduce((valor, item) => valor + Math.round((item.vProd ?? validarItemNfe(item).esperado) * 100), 0);
    if (soma !== Math.round(dados.totalProdutos * 100)) falha('A soma dos itens difere do total dos produtos.');
  }
  return {
    ...dados, chave, nNF: String(Number(chave.slice(25, 34))), serie: String(Number(chave.slice(22, 25))),
    documentoEmitente: chave.slice(6, 20), items,
  };
}
