import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { createExcel, excelMime } from '../src/lib/excel.js';

test('Saídas gera XLSX com filtros, tipos, referências e parâmetros', async () => {
  const file = await createExcel('Saídas de estoque', ['Máquina', 'Código', 'Preço', 'Data', 'Qtd', 'Obs.'],
    [['Caminhão', '00052', '12.34', '2026-12-14', 2.5, '=1+1']], {
      sheetName: 'REL-MOV-04', columnTypes: ['text', 'text', 'currency', 'date', 'number', 'text'],
      metadata: [['Registros', 1]],
    });
  assert.equal(file.name, 'Saídas de estoque.xlsx');
  assert.equal(file.type, excelMime);
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.equal(bytes.subarray(0, 2).toString(), 'PK');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  const sheet = book.getWorksheet('REL-MOV-04');
  assert.equal(sheet.autoFilter, 'A1:F2');
  assert.equal(sheet.views[0].ySplit, 1);
  assert.deepEqual(sheet.getRow(2).values.slice(1),
    ['Caminhão', '00052', 12.34, new Date('2026-12-14'), 2.5, '=1+1']);
  assert.equal(book.getWorksheet('Parametros').getCell('B2').value, '1');
});

test('Aplicação sem metadados e com título longo gera uma única aba válida', async () => {
  const file = await createExcel('Relatório Aplicação / Produtos: Talhões e insumos', ['Produto'], [['A&B']]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  assert.equal(book.worksheets.length, 1);
  assert.equal(book.worksheets[0].getCell('A2').value, 'A&B');
});
