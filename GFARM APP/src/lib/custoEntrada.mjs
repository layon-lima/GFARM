// Custo fiscal de entrada. O motor usa 3 decimais de quantidade,
 // 6 de custo e 2 de valor monetário. Não arredondar o unitário a centavos.
export const emptyCustoEntrada = { custoModo: 'unitario', custoTexto: '' };
export function parseValorEntrada(text, casas = 6) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  // Aceita pt-BR agrupado com vírgula ou decimal simples sem agrupamento.
  const valid = s.includes(',') ? /^(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(s) : /^\d+(?:\.\d+)?$/.test(s);
  if (!valid) return NaN;
  const n = Number(s.includes(',') ? s.replace(/\./g,'').replace(',','.') : s);
  const decimal = s.includes(',') ? s.split(',')[1] : (s.split('.')[1] || '');
  return Number.isFinite(n) && decimal.length <= casas ? n : NaN;
}
const round = (n, p) => Math.round((n + Number.EPSILON) * 10 ** p) / 10 ** p;
export function calcularCustoEntrada(form, quantidade) {
  const modo = form.custoModo === 'total' ? 'total' : 'unitario';
  const informado = parseValorEntrada(form.custoTexto, modo === 'total' ? 2 : 6);
  if (informado === null) return { unitario: null, total: null, erro: '' };
  if (!Number.isFinite(informado) || informado <= 0) return { unitario: null, total: null, erro: 'Informe um valor positivo válido ou deixe em branco para usar o custo médio.' };
  const qtd = round(Number(quantidade), 3);
  if (!Number.isFinite(qtd) || qtd <= 0) return { unitario: modo === 'unitario' ? informado : null, total: modo === 'total' ? informado : null, erro: 'Informe uma quantidade válida.' };
  const unitario = modo === 'total' ? round(informado / qtd, 6) : informado;
  const total = round(unitario * qtd, 2);
  if (!Number.isFinite(total) || !Number.isFinite(unitario) || unitario <= 0) return {unitario:null,total:null,erro:'Valor fora da precisão do motor de estoque.'};
  if (modo === 'total' && Math.abs(total - informado) > 0.001) return {unitario,total,erro:'O total informado não é representável com 6 casas no custo unitário. Ajuste o valor.'};
  return { unitario, total, erro: '' };
}
