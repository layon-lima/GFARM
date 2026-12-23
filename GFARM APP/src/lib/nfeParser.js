// Somente filhos diretos: vProd de um item, por exemplo, não é o vProd de ICMSTot.
function children(parent, tag) {
  return Array.from(parent?.children ?? []).filter(el => el.localName === tag);
}

function child(parent, tag) {
  const matches = children(parent, tag);
  if (matches.length > 1) throw new Error(`XML com o campo ${tag} repetido. Confira a NF-e.`);
  return matches[0];
}

function getText(parent, tag) {
  return child(parent, tag)?.textContent.trim() ?? '';
}

function decimal(parent, tag) {
  const raw = getText(parent, tag);
  if (!raw) return null;
  if (!/^\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) {
    throw new Error(`Valor inválido no campo ${tag} do XML. Confira a NF-e.`);
  }
  return Number(raw);
}

function parseItem(det) {
  const prod = child(det, 'prod');
  const nItem = det.getAttribute('nItem')?.trim() || '';
  const cProd = getText(prod, 'cProd');
  const xProd = getText(prod, 'xProd');
  const qCom = decimal(prod, 'qCom');
  const uCom = getText(prod, 'uCom');
  if ((!cProd && !xProd) || !(qCom > 0) || !uCom) {
    throw new Error(`Confira o produto, a quantidade e a unidade do item ${nItem || 'sem número'} da NF-e.`);
  }
  const rastros = children(prod, 'rastro').map(r => ({
    lote: getText(r, 'nLote'), validade: getText(r, 'dVal'), quantidade: decimal(r, 'qLote'),
  }));
  // Não aplicar o primeiro lote ou a primeira validade a todos os volumes.
  const comum = campo => rastros.length && rastros.every(r => r[campo] === rastros[0][campo])
    ? rastros[0][campo] : '';
  return {
    nItem, cProd, xProd, qCom, uCom,
    vUnCom: decimal(prod, 'vUnCom'), vProd: decimal(prod, 'vProd'),
    NCM: getText(prod, 'NCM'), CFOP: getText(prod, 'CFOP'),
    qTrib: decimal(prod, 'qTrib'), uTrib: getText(prod, 'uTrib'),
    indTot: getText(prod, 'indTot'), vDesc: decimal(prod, 'vDesc'), vFrete: decimal(prod, 'vFrete'),
    lote: comum('lote'), validade: comum('validade'), rastros,
  };
}

export function parseNfeXml(xmlText) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xmlText)) throw new Error('XML de NF-e com declaração não permitida.');
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  if (doc.getElementsByTagNameNS('*', 'parsererror').length) {
    throw new Error('XML inválido ou mal formatado');
  }
  const notas = doc.getElementsByTagNameNS('*', 'infNFe');
  if (!notas.length) throw new Error('Use o XML completo da NF-e, com os itens da nota.');
  if (notas.length > 1) throw new Error('O arquivo contém várias notas. Importe uma NF-e por vez.');
  const nota = notas[0];
  const ide = child(nota, 'ide');
  const emit = child(nota, 'emit');
  const dest = child(nota, 'dest');
  const totais = child(child(nota, 'total'), 'ICMSTot');
  const id = (nota.getAttribute('Id') || '').trim().replace(/^NFe/, '');
  const protocolo = child(child(doc.documentElement, 'protNFe'), 'infProt');
  const chaveProtocolo = getText(protocolo, 'chNFe');
  if (id && chaveProtocolo && id !== chaveProtocolo) {
    throw new Error('A chave da NF-e difere da chave do protocolo do XML.');
  }
  const items = children(nota, 'det').map(parseItem);
  if (!items.length) throw new Error('O XML da NF-e não contém produtos para importar.');
  return {
    nNF: getText(ide, 'nNF'), serie: getText(ide, 'serie'), chave: id || chaveProtocolo,
    dhEmi: getText(ide, 'dhEmi') || getText(ide, 'dEmi'),
    emitente: getText(emit, 'xNome'), documentoEmitente: getText(emit, 'CNPJ') || getText(emit, 'CPF'),
    destinatario: getText(dest, 'xNome'),
    documentoDestinatario: getText(dest, 'CNPJ') || getText(dest, 'CPF') || getText(dest, 'idEstrangeiro'),
    valorNota: decimal(totais, 'vNF'), totalProdutos: decimal(totais, 'vProd'),
    frete: decimal(totais, 'vFrete'), desconto: decimal(totais, 'vDesc'),
    outros: decimal(totais, 'vOutro'), ipi: decimal(totais, 'vIPI'), seguro: decimal(totais, 'vSeg'),
    items,
  };
}

// Valida o valor do item: vProd deve ser ≈ qCom × vUnCom (tolerância R$ 0,01).
// Retorna { ok, esperado, diferenca }.
export function validarItemNfe(item) {
  const qCom = Number(item?.qCom) || 0;
  const vUnCom = Number(item?.vUnCom) || 0;
  const vProd = Number(item?.vProd) || 0;
  const esperado = Math.round(qCom * vUnCom * 100) / 100;
  const diferenca = Math.round((vProd - esperado) * 100) / 100;
  return { ok: Math.abs(diferenca) <= 0.01, esperado, diferenca };
}

export function matchNfeItem(item, produtos) {
  if (!produtos || produtos.length === 0) return null;

  // 1. Match por código interno
  if (item.cProd) {
    const byCodigo = produtos.find(
      (p) => p.codigo === item.cProd || p.codigo_referencia === item.cProd
    );
    if (byCodigo) return byCodigo;
  }

  // 2. Match por nome (case insensitive, normalizado)
  if (item.xProd) {
    const norm = (s) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
    const itemNorm = norm(item.xProd);
    const byNome = produtos.find((p) => p.nome && norm(p.nome) === itemNorm);
    if (byNome) return byNome;

    // Match parcial: produto cujo nome contém o nome do item da NF-e
    const byContains = produtos.find((p) => p.nome && norm(p.nome).includes(itemNorm));
    if (byContains) return byNome || byContains;
  }

  return null;
}
