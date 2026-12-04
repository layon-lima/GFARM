import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCountAmount,revisedQuantity,reviseCountSnapshot } from '../src/lib/inventoryCountRevision.mjs';

const base=(criteria={modo_contagem:'produto'},qtd=10)=>({doc:{id:'inv',criterios:JSON.stringify(criteria)},items:[{id:'item',produto_id:'p',qtd_sistema:20,qtd_contada:qtd},{id:'other',produto_id:'q',qtd_contada:8}]});
const revise=(s,changes={})=>reviseCountSnapshot(s,{produtoId:'p',mode:'add',amount:5,expected:10,responsavel:'OP',data:'2026-12-04',...changes});

test('contar mais soma sem criar item ou alterar saldo de referência',()=>{
  const s=base();const r=revise(s);
  assert.equal(r.items[0].qtd_contada,15);
  assert.equal(r.items[0].id,'item');
  assert.equal(r.items[0].qtd_sistema,20);
  assert.equal(r.items[1].qtd_contada,8);
  assert.equal(s.items[0].qtd_contada,10);
});
test('editar substitui e aceita zero',()=>{
  assert.equal(revise(base(),{mode:'replace',amount:0}).items[0].qtd_contada,0);
});
test('gaveta soma e recalcula total sem duplicar outras gavetas',()=>{
  const s=base({modo_contagem:'gaveta',progresso_gavetas:{a:{p:10,q:8},b:{p:7}}},17);
  const r=revise(s,{gavetaId:'a'});
  assert.equal(r.items[0].qtd_contada,22);
  assert.deepEqual(JSON.parse(r.doc.criterios).progresso_gavetas,{a:{p:15,q:8},b:{p:7}});
  const edit=revise(r,{gavetaId:'a',mode:'replace',expected:15,amount:2});
  assert.equal(edit.items[0].qtd_contada,9);
});
test('bloqueia dados inválidos e edição de valor desatualizado',()=>{
  assert.throws(()=>revise(base(),{expected:8}));
  assert.throws(()=>revise(base(),{amount:-1}));
  assert.throws(()=>revise(base(),{amount:0}));
  assert.throws(()=>revise(base(),{gavetaId:'a'}));
  assert.equal(parseCountAmount(''),null);
  assert.equal(parseCountAmount('abc'),null);
  assert.equal(parseCountAmount('-1'),null);
  assert.equal(parseCountAmount('1.234,56'),1234.56);
  assert.equal(parseCountAmount('0,5'),0.5);
  assert.equal(revisedQuantity(0.1,'add',0.2),0.3);
});
