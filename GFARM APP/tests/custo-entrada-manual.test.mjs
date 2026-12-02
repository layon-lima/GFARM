import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularCustoEntrada, parseValorEntrada } from '../src/lib/custoEntrada.mjs';
test('entrada sem preço não envia custo fiscal', () => {
  assert.deepEqual(calcularCustoEntrada({custoTexto:''},10000), {unitario:null,total:null,erro:''});
});
test('valor unitário e total em ambos os sentidos', () => {
  assert.deepEqual(calcularCustoEntrada({custoTexto:'6,65'},10000),{unitario:6.65,total:66500,erro:''});
  assert.deepEqual(calcularCustoEntrada({custoModo:'total',custoTexto:'76.500,00'},10000),{unitario:7.65,total:76500,erro:''});
  assert.equal(calcularCustoEntrada({custoModo:'total',custoTexto:'100,00'},3).unitario,33.333333);
});
test('não aceita preço inválido ou negativo',()=>{
  for (const v of ['abc','-1','0','6,1234567']) assert.ok(calcularCustoEntrada({custoTexto:v},10).erro);
  assert.equal(parseValorEntrada('6,123456'),6.123456);
  assert.ok(calcularCustoEntrada({custoModo:'total',custoTexto:'0,01'},1000000).erro);
});
