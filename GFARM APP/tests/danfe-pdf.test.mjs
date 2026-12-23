import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDanfePages } from '../src/lib/danfePdf.js';

// Itens sintéticos de getTextContent, sem PDF ou dados reais do cliente.
const chave = '35261212345678000123550400000023471123456789';
function linha(y, celulas) {
  return Object.entries(celulas).map(([x, str]) => {
    const width = str.length * 3;
    return { str, width, height: 7, transform: [7, 0, 0, 7, Number(x) - width / 2, y] };
  });
}

function pagina({ acesso = chave, subtotal = '31.500,00', dupla = true, item = {}, semItem = false } = {}) {
  return [
    ...linha(780, { 180: 'RECEBEMOS DE MPETRO EXEMPLO LTDA OS PRODUTOS CONSTANTES DA NOTA FISCAL' }),
    ...linha(755, { 310: 'CHAVE DE ACESSO' }),
    ...linha(743, { 380: acesso.match(/.{1,4}/g)?.join(' ') || '' }),
    ...linha(675, { 57: 'NOME / RAZÃO SOCIAL', 402: 'CNPJ/CPF', 490: 'DATA DA EMISSÃO' }),
    ...linha(666, { 64: 'CLIENTE FICTÍCIO', 418: '123.456.789-01', 485: '23/12/2026' }),
    ...linha(550, { 47: 'BASE DE CÁLCULO', 500: 'VALOR TOTAL DOS PRODUTOS' }),
    ...linha(542, { 101: '50.000,00', 545: subtotal }),
    ...linha(534, { 42: 'VALOR DO FRETE', 120: 'VALOR DO SEGURO', 185: 'DESCONTO',
      270: 'OUTRAS DESPESAS ACESSÓRIAS', 360: 'VALOR DO IPI', 490: 'VALOR TOTAL DA NOTA' }),
    ...linha(526, { 60: '200,00', 140: '0,00', 202: '10,00', 307: '6,00', 390: '4,00', 540: '31.700,00' }),
    ...linha(360, { 82: 'DADOS DOS PRODUTOS / SERVIÇOS' }),
    ...linha(350, { 27: 'CÓD.', 130: 'DESCRIÇÃO DO PRODUTO', 227: 'NCM/SH', 252: 'CST', 275: 'CFOP',
      296: 'UN.', 323: 'QTD.', 361: dupla ? 'VALOR' : 'V.UNIT.', 401: dupla ? 'VALOR' : 'V.TOTAL', 440: 'V.DESC', 472: 'BC ICMS' }),
    ...(dupla ? linha(343, { 361: 'UNITÁRIO', 401: 'TOTAL' }) : []),
    ...(semItem ? [] : linha(331, { 22: 'S10', 104: 'OLEO DIESEL B S10 - COMUM', 228: '27101921', 251: '060',
      276: '5656', 296: 'L', 329: '5.000,0000', 368: '6,300000', 407: '31.500,00', 449: '0,00', 484: '0,00', ...item })),
    ...linha(54, { 80: 'DADOS ADICIONAIS' }),
    ...linha(42, { 410: '1.000.000,00' }),
  ].reverse();
}

test('DANFE: disposição das colunas, valores brasileiros e metadados, independentemente da ordem do PDF', () => {
  const nota = parseDanfePages([pagina()]);
  assert.deepEqual(nota, {
    nNF: '2347', serie: '40', chave, documentoEmitente: '12345678000123', emitente: 'MPETRO EXEMPLO LTDA',
    dhEmi: '2026-12-23', destinatario: 'CLIENTE FICTÍCIO', documentoDestinatario: '12345678901',
    totalProdutos: 31500, valorNota: 31700, frete: 200, seguro: 0, desconto: 10, outros: 6, ipi: 4,
    items: [{ nItem: '1', cProd: 'S10', xProd: 'OLEO DIESEL B S10 - COMUM', NCM: '27101921', CFOP: '5656',
      uCom: 'L', qCom: 5000, vUnCom: 6.3, vProd: 31500, qTrib: null, uTrib: '', indTot: '',
      vDesc: 0, vFrete: null, lote: '', validade: '', rastros: [] }],
  });
});

test('múltiplas páginas e produtos não misturam totais com tributos e rodapés', () => {
  const nota = parseDanfePages([
    pagina({ subtotal: '31.510,00' }),
    pagina({ dupla: false, item: { 22: 'A2', 104: 'INSUMO', 296: 'TN', 329: '0,5000', 368: '20,00', 407: '10,00' } }),
  ]);
  assert.deepEqual(nota.items.map(i => [i.nItem, i.cProd, i.qCom, i.vUnCom, i.vProd]),
    [['1', 'S10', 5000, 6.3, 31500], ['2', 'A2', 0.5, 20, 10]]);
});

test('quadro do emitente sem canhoto e títulos compostos na mesma linha', () => {
  const base = pagina({ dupla: false }).filter(p => p.transform[5] !== 780 && !['V.TOTAL', 'V.UNIT.'].includes(p.str));
  const nota = parseDanfePages([[...base,
    ...linha(780, { 60: 'IDENTIFICAÇÃO DO EMITENTE', 217: 'DANFE' }),
    ...linha(772, { 80: 'EMPRESA EXEMPLO S/A', 229: 'Documento auxiliar' }),
    ...linha(350, { 365: 'V. UNIT.', 399: 'V. TOTAL' }),
  ]]);
  assert.equal(nota.emitente, 'EMPRESA EXEMPLO S/A');
  assert.equal(nota.items[0].vProd, 31500);
});

test('não preenche o unitário ausente nem assume que um preço ausente é zero', () => {
  assert.equal(parseDanfePages([pagina({ item: { 368: '' } })]).items[0].vUnCom, null);
  assert.equal(parseDanfePages([pagina({ item: { 407: '' } })]).items[0].vProd, null);
  assert.equal(parseDanfePages([pagina({ subtotal: '0,00', item: { 368: '0,00', 407: '0,00' } })]).items[0].vProd, 0);
});

test('lê coluna de desconto anterior ao total e evita atribuir impostos a campo ausente', () => {
  const base = pagina({ item: { 407: '10,00', 449: '31.500,00' } });
  const semImposto = base.filter(p => ![343, 526].includes(p.transform[5]) && p.str !== 'V.DESC');
  const nota = parseDanfePages([[
    ...semImposto, ...linha(343, { 361: 'UNITÁRIO', 401: 'DESC.', 440: 'TOTAL' }),
  ]]);
  assert.equal(nota.items[0].vProd, 31500);
  assert.equal(nota.items[0].vDesc, 10);
  assert.equal(nota.frete, null);
  assert.equal(nota.valorNota, null);
});

test('leitura incerta exige XML, sem preencher valor com outra coluna ou ignorar item', () => {
  for (const paginas of [
    [], [[]], [pagina({ acesso: '' })], [pagina({ semItem: true })],
    [pagina(), pagina({ acesso: chave.slice(0, 43) + '8' })],
    [pagina({ subtotal: '63.000,00' }), pagina({ acesso: '' })],
    [pagina({ item: { 407: '', 368: '1,22' } })],
    [pagina({ subtotal: '99,00' })], [pagina({ item: { 368: '1,22' } })],
    [pagina({ item: { 329: '5.000,0,0' } })], [pagina({ item: { 368: '', 407: '' } })],
    [pagina({ item: { 276: '' } })], [pagina({ item: { 329: '0' } })],
    [pagina().filter(p => p.str !== 'UNITÁRIO')],
  ]) assert.throws(() => parseDanfePages(paginas), /XML da NF-e/);
});
