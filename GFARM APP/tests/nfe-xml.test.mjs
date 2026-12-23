import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { validarItemNfe } from '../src/lib/nfeParser.js';
import { conferirItem, dadosFiscais, prepararEntrada, validarPrecosAgrupados } from '../src/lib/conferenciaMovimentosNfe.js';

function linha(ajustes = {}, edicao = {}, produto = {}) {
  const item = { nItem: '1', qCom: 5000, uCom: 'L', vUnCom: 6.3, vProd: 31500, ...ajustes };
  const cadastro = { id: 'p', unidade: 'L', ...produto };
  const escolha = { quantidade: String(item.qCom).replace('.', ','), deposito_id: 'd', ...edicao };
  const conferencia = conferirItem(item, dadosFiscais({}, item, 0), escolha, cadastro,
    { depositos: [{ id: 'd' }], gavetas: [], setores: [] });
  return { produto: cadastro, item, conferencia, edicao: escolha };
}

test('Movimentos: o valor da entrada parcial respeita a quantidade fiscal e a precisão do motor', () => {
  const parcial = linha({}, { quantidade: '2.000' });
  assert.equal(parcial.conferencia.valor, 12600);
  assert.equal(prepararEntrada(parcial).quantidade, 2000);
  assert.deepEqual(prepararEntrada(parcial).fiscal_nfe, { quantidade: 5000, valor_unitario: 6.3, valor_total: 31500 });
  assert.equal(linha({}, { quantidade: '2.000,5' }).conferencia.valor, 12603.15);
  assert.equal(linha({}, { quantidade: '0.001' }).conferencia.base, 0.001);
  const dividido = linha({ qCom: 3, vProd: 10, vUnCom: null });
  assert.equal(dividido.conferencia.custo, 3.333333);
  assert.equal(dividido.conferencia.valor, 10);
  const pacote = linha({ uCom: 'PAC' }, { fator: '0.001' });
  assert.equal(pacote.conferencia.base, 5);
  assert.equal(pacote.conferencia.custo, 6300);
  assert.equal(pacote.conferencia.valor, 31500);
  const invalida = linha({ uCom: 'ML' }, { quantidade: '0,5' });
  assert.throws(() => prepararEntrada(invalida), /três casas/);
});

test('Movimentos: média zero, custo pendente e linhas com preço ausente são distintos', () => {
  const vazio = { vProd: null, vUnCom: null };
  const semMedia = linha(vazio);
  assert.equal(semMedia.conferencia.medio, null);
  const zerado = linha({ vProd: 0, vUnCom: 0 }, {}, { custo_unitario: 0 });
  assert.equal(zerado.conferencia.medio, 0);
  assert.equal(zerado.conferencia.valor, 0);
  assert.equal(semMedia.conferencia.valor, null);
  assert.match(validarPrecosAgrupados([linha(), semMedia]), /com e sem preço/);
  const comMedia = linha(vazio, {}, { custo_unitario: 4 });
  assert.equal(comMedia.conferencia.valor, 20000);
  assert.equal(validarPrecosAgrupados([linha(), comMedia]), '');
});

test('a conferência do item preserva a tolerância de um centavo', () => {
  const item = { qCom: 5, vUnCom: 3.50 };
  assert.deepEqual(validarItemNfe({ ...item, vProd: 17.51 }), { ok: true, esperado: 17.5, diferenca: 0.01 });
  assert.equal(validarItemNfe({ ...item, vProd: 17.52 }).ok, false);
});

// DOMParser é uma API do navegador. O teste usa Chrome com playwright-core, sem acesso à rede.
test('XML de entrada: conferência fiscal no DOM real', async t => {
  const { chromium } = await import('playwright-core').catch(e => {
    if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
    return {};
  });
  if (!chromium) return t.skip('Teste de navegador requer Chrome e playwright-core.');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  const source = await readFile(new URL('../src/lib/nfeParser.js', import.meta.url));
  await page.evaluate(async url => { window.parse = (await import(url)).parseNfeXml; },
    `data:text/javascript;base64,${source.toString('base64')}`);
  const parse = xml => page.evaluate(value => window.parse(value), xml);
  const chave = '1'.repeat(44);
  const lote = '<rastro><nLote>ABC</nLote><qLote>2</qLote><dVal>2028-01-31</dVal></rastro>';
  const xml = `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${chave}">
    <ide><nNF>77</nNF><serie>01</serie><dhEmi>2026-12-12T15:09:00-03:00</dhEmi></ide>
    <emit><xNome>Distribuidora</xNome><CNPJ>00000000000000</CNPJ></emit>
    <dest><xNome>Fazenda</xNome><CPF>00000000000</CPF></dest>
    <det nItem="1"><prod><cProd>01</cProd><xProd>Produto A</xProd><NCM>01234567</NCM><CFOP>5102</CFOP>
      <qCom>2</qCom><uCom>CX</uCom><vUnCom>25.001</vUnCom><vProd>50.00</vProd>
      <uTrib>KG</uTrib><qTrib>50.000</qTrib><vDesc>1.00</vDesc>${lote}</prod></det>
    <det nItem="2"><prod><cProd>02</cProd><xProd>Produto B</xProd><uCom>L</uCom><qCom>1</qCom>
      <vUnCom>10.00</vUnCom><vProd>10.00</vProd></prod></det>
    <total><ICMSTot><vProd>60.00</vProd><vNF>65.00</vNF><vFrete>5</vFrete><vDesc>1</vDesc>
      <vSeg>0.00</vSeg><vOutro>0.5</vOutro><vIPI>0.5</vIPI></ICMSTot></total>
    </infNFe></NFe><protNFe><infProt><chNFe>${chave}</chNFe></infProt></protNFe></nfeProc>`;

  const { items, ...nota } = await parse(xml);
  assert.deepEqual(nota, {
    nNF: '77', serie: '01', dhEmi: '2026-12-12T15:09:00-03:00', chave,
    emitente: 'Distribuidora', documentoEmitente: '00000000000000',
    destinatario: 'Fazenda', documentoDestinatario: '00000000000',
    valorNota: 65, totalProdutos: 60, frete: 5, desconto: 1, seguro: 0, outros: 0.5, ipi: 0.5,
  });
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    nItem: '1', cProd: '01', xProd: 'Produto A', qCom: 2, uCom: 'CX', vUnCom: 25.001, vProd: 50,
    NCM: '01234567', CFOP: '5102', qTrib: 50, uTrib: 'KG', indTot: '', vDesc: 1, vFrete: null,
    lote: 'ABC', validade: '2028-01-31', rastros: [{ lote: 'ABC', validade: '2028-01-31', quantidade: 2 }],
  });
  const outra = await parse(xml.replace(/ xmlns="[^"]+"/, '').replace(` Id="NFe${chave}"`, '')
    .replace('25.001', '0').replace('<vProd>50.00</vProd>', '').replace(/<total>.*?<\/total>/s, '')
    .replace(lote, lote + lote.replace('ABC', 'XYZ').replace('2028', '2029')));
  assert.equal(outra.chave, chave);
  assert.equal(outra.valorNota, null);
  assert.equal(outra.totalProdutos, null);
  assert.equal(outra.items[0].vUnCom, 0);
  assert.equal(outra.items[0].vProd, null);
  assert.equal(outra.items[0].lote, '');
  assert.equal(outra.items[0].validade, '');
  await assert.rejects(parse(`<lote>${xml}${xml}</lote>`), /uma NF-e por vez/);
  await assert.rejects(parse(xml.replace('25.001', '25,001')), /vUnCom/);
  await assert.rejects(parse(xml.replace(`NFe${chave}`, `NFe${'2'.repeat(44)}`)), /chave do protocolo/);
  await assert.rejects(parse('<NFe>'), /mal formatado/);
  await assert.rejects(parse('<resNFe/>'), /XML completo/);
});
