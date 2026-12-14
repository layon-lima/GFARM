import ExcelJS from 'exceljs';

export const excelMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const formats = {
  number: '#,##0.000',
  currency: '"R$" #,##0.00',
  date: 'dd/mm/yyyy',
  datetime: 'dd/mm/yyyy hh:mm',
};

function text(value) {
  // Keep references and user-entered strings literal, including leading "=".
  return String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').slice(0, 32767);
}

function setValue(cell, value, type) {
  if (value == null || value === '') return;
  if (type === 'boolean') {
    cell.value = value === true || value === 'true' || value === 1 ? 'Sim' : 'Não';
    return;
  }
  if (type === 'date' || type === 'datetime') {
    const day = type === 'date' && typeof value === 'string' && /^\d{4}-\d\d-\d\d/.test(value);
    const date = new Date(day ? value.slice(0, 10) : value);
    if (Number.isFinite(date.getTime())) {
      cell.value = date;
      cell.numFmt = formats[type];
      return;
    }
  }
  if (type === 'currency' || type === 'number' || typeof value === 'number') {
    const number = Number(value);
    if (Number.isFinite(number)) {
      cell.value = number;
      cell.numFmt = type === 'currency' ? formats.currency : formats.number;
      return;
    }
  }
  cell.value = text(value);
}

function header(sheet, labels) {
  const row = sheet.addRow(labels.map(text));
  row.height = 22;
  row.eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F6B50' } };
    cell.alignment = { vertical: 'middle' };
  });
}

export async function createExcel(titulo, colunas, linhas, opts = {}) {
  const book = new ExcelJS.Workbook();
  const name = text(opts.sheetName || titulo).replace(/[\\/:?*\[\]]/g, ' ')
    .trim().slice(0, 31).replace(/^'+|'+$/g, '').trim();
  const sheet = book.addWorksheet(!name || /^history$/i.test(name) ? 'Relatório' : name, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  header(sheet, colunas);
  const widths = colunas.map(label => Math.max(12, text(label).length + 5));
  for (const values of linhas) {
    const row = sheet.addRow([]);
    values.forEach((value, index) => {
      setValue(row.getCell(index + 1), value, opts.columnTypes?.[index]);
      widths[index] = Math.max(widths[index], String(value ?? '').length + 3);
    });
  }
  widths.forEach((width, index) => {
    sheet.getColumn(index + 1).width = Math.min(48, width);
  });
  sheet.autoFilter = { from: 'A1', to: { row: linhas.length + 1, column: colunas.length } };

  if (opts.metadata?.length) {
    const meta = book.addWorksheet(/^parametros$/i.test(name) ? 'Filtros' : 'Parametros');
    header(meta, ['Parâmetro', 'Valor']);
    meta.getColumn(1).width = 26;
    meta.getColumn(2).width = 52;
    for (const [label, value] of opts.metadata) {
      meta.addRow([text(label), text(value)]).getCell(1).font = { bold: true };
    }
  }
  const bytes = await book.xlsx.writeBuffer();
  const filename = text(titulo).replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Relatório';
  return new File([bytes], filename + '.xlsx', { type: excelMime });
}
