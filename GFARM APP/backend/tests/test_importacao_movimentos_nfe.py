"""Entrada de NF-e pela rota de Movimentos. Motor real, SQLite descartável."""
import unittest
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.api.estoque import MovimentoRequest, movimentar
from app.models import Deposito, EstoqueDocumento, EstoqueDocumentoItem, EstoqueSaldo, Produto, Setor
from app.services.motor_estoque import EstoqueErro, movimentar_estoque


class ImportacaoMovimentosNFeTest(unittest.TestCase):
    def setUp(self):
        # Somente o lock transacional do PostgreSQL não existe no SQLite.
        lock = patch('app.services.motor_estoque._bloquear_chave')
        self.lock = lock.start()
        self.addCleanup(lock.stop)
        engine = create_engine('sqlite://')
        self.addCleanup(engine.dispose)
        for model in (Setor, Deposito, Produto, EstoqueDocumento, EstoqueDocumentoItem, EstoqueSaldo):
            model.__table__.create(engine)
        self.db = Session(engine, autoflush=False)
        self.addCleanup(self.db.close)
        self.db.add_all([
            Setor(id='s', nome='Teste'), Deposito(id='d', setor_id='s', nome='Depósito'),
            Produto(id='p', codigo='P', nome='Produto', setor_id='s', unidade='L',
                    unidade_alt='CX', fator_conversao=12),
            Produto(id='k', codigo='K', nome='Granel', setor_id='s', unidade='kg'),
        ])
        self.db.commit()
        self.usuario = SimpleNamespace(id='admin', role='admin')
        self.chave = '1' * 44

    @staticmethod
    def item(qtd=10, total=None, unitario=None, **opcoes):
        return {
            'produto_id': 'p', 'quantidade': qtd, 'unidade': 'LT', 'deposito_destino_id': 'd',
            'fiscal_nfe': {'quantidade': qtd, 'valor_unitario': unitario, 'valor_total': total},
            'observacao': 'NFITEM:1 | Produto', **opcoes,
        }

    def importar(self, *itens, chave=None, origem='nfe'):
        chave = chave or self.chave
        pedido = MovimentoRequest(
            tipo_movimento='ENTRADA_COMPRA', origem_modulo=origem,
            documento_origem_id=chave, referencia_externa=chave, itens=list(itens),
        )
        return movimentar(pedido, current_user=self.usuario, db=self.db)['documento']

    def receber(self, origem_id, chave=None):
        self.db.rollback()
        return movimentar_estoque(
            self.db, tipo_movimento='ENTRADA_COMPRA', usuario_id='admin',
            origem_modulo='controles_recebimentos', documento_origem_id=origem_id,
            referencia_externa=chave or self.chave,
            itens=[dict(produto_id='p', quantidade=10, unidade='L',
                        deposito_destino_id='d', custo_unitario=2)],
        ).id

    def test_preco_fiscal_original_na_entrega_parcial_e_media_ponderada(self):
        self.importar(self.item(1000, unitario='5.00'))
        item = self.item(5000, total=30000, unitario='6.00', quantidade='1000', custo_unitario=999)
        doc = self.importar(item, chave='2' * 44)
        linha = doc['itens'][0]
        self.assertEqual(linha['custo_unitario'], 6)
        self.assertEqual(linha['valor_total'], 6000)
        self.assertEqual(linha['observacao'], item['observacao'])
        self.assertEqual(self.db.get(Produto, 'p').custo_unitario, 5.5)
        self.assertEqual(self.db.query(EstoqueSaldo).one().quantidade, Decimal(2000))

    def test_fatores_fisico_cadastrado_e_manual(self):
        itens = [self.item(2, total=3000, produto_id='k', unidade='TN'),
                 self.item(2, total=72, unidade='CX'),
                 self.item(2, total=50, unidade='FR', fator_conversao='0.50')]
        linhas = self.importar(*itens)['itens']
        self.assertEqual([(i['quantidade'], i['custo_unitario']) for i in linhas],
                         [(2000, 1.5), (24, 3), (1, 50)])

    def test_importacao_nao_arredonda_quantidade_nem_fator(self):
        for item, detalhe in [
            (self.item('1.0001'), 'quantidade recebida'),
            (self.item('0.5', unidade='mL'), 'quantidade convertida'),
            (self.item('1.5', unidade='mL', fator_conversao='0.001'), 'quantidade convertida'),
            (self.item(10, unidade='FR', fator_conversao='1.0000001'), 'seis casas'),
        ]:
            with self.subTest(item=item), self.assertRaises(HTTPException) as erro:
                self.importar(item)
            self.assertIn(detalhe, erro.exception.detail)
            self.assertEqual(self.db.query(EstoqueSaldo).count(), 0)
        exato = self.item('1000.0000', unidade='FR', fator_conversao='0.0000010', total=10)
        linha = self.importar(exato)['itens'][0]
        self.assertEqual(linha['quantidade'], 0.001)
        self.assertEqual(linha['valor_total'], 10)

    def test_sem_media_previa_bloqueia_preco_misto_nas_duas_ordens(self):
        fiscal, pendente = self.item(total=120), self.item()
        for par in [(fiscal, pendente), (pendente, fiscal)]:
            with self.subTest(par=par), self.assertRaises(HTTPException) as erro:
                self.importar(*par)
            self.assertIn('com e sem preço', erro.exception.detail)
            self.assertEqual(self.db.query(EstoqueDocumento).count(), 0)
            self.assertEqual(self.db.query(EstoqueSaldo).count(), 0)
        outra_linha = self.item(produto_id='k', unidade='kg')
        self.assertEqual(len(self.importar(fiscal, outra_linha)['itens']), 2)

    def test_com_media_previa_aceita_linhas_com_e_sem_preco(self):
        self.importar(self.item(100, total=1000))
        linhas = self.importar(self.item(total=160), self.item(), chave='2' * 44)['itens']
        self.assertEqual([i['custo_unitario'] for i in linhas], [16, 10])
        self.assertEqual(self.db.get(Produto, 'p').custo_unitario, 10.5)

    def test_preco_ausente_e_preco_zero_nao_sao_equivalentes(self):
        sem_preco = self.item(custo_unitario=999)
        item = self.importar(sem_preco)['itens'][0]
        self.assertIn('CUSTO_PENDENTE_NF_SEM_PRECO', item['observacao'])
        self.assertIn(sem_preco['observacao'], item['observacao'])
        self.importar(self.item(total=120), chave='2' * 44)
        self.assertEqual(self.db.get(Produto, 'p').custo_unitario, 12)
        item = self.importar(sem_preco, chave='3' * 44)['itens'][0]
        self.assertEqual(item['custo_unitario'], 12)
        self.assertIn('CUSTO_MEDIO_PROVISORIO', item['observacao'])
        item = self.importar(self.item(total=0, unitario=0), chave='4' * 44)['itens'][0]
        self.assertEqual(item['custo_unitario'], 0)
        self.assertNotIn('CUSTO_', item['observacao'])
        self.assertEqual(self.db.get(Produto, 'p').custo_unitario, 9)

    def test_inconsistencia_desfaz_toda_a_nota_sem_impedir_correcao(self):
        valido = self.item(total='10.01', unitario=1)
        for invalido in [self.item(total='10.02', unitario=1), self.item(unidade=''),
                         self.item(unidade='TN', produto_id='k', fator_conversao=1),
                         self.item(quantidade=12), self.item(unidade='PACOTE')]:
            with self.subTest(item=invalido), self.assertRaises(HTTPException):
                self.importar(valido, invalido)
            self.assertEqual(self.db.query(EstoqueDocumento).count(), 0)
            self.assertEqual(self.db.query(EstoqueSaldo).count(), 0)
        self.assertEqual(self.importar(valido)['itens'][0]['valor_total'], 10.01)

    def test_controles_reservados_e_fluxo_antigo(self):
        with self.assertRaises(ValidationError):
            self.importar(self.item(fiscal_nfe=dict(quantidade=1, usar_custo_medio_atual=True)))
        with self.assertRaises(HTTPException):
            self.importar(self.item(observacao='CUSTO_PENDENTE_NF_SEM_PRECO'))
        with self.assertRaises(HTTPException):
            self.importar(self.item(), origem='manual')
        legado = self.item(unidade='L', fiscal_nfe=None, custo_unitario=9)
        self.assertEqual(self.importar(legado)['itens'][0]['custo_unitario'], 9)

    def test_importacao_idempotente_bloqueia_recebimento_da_mesma_chave(self):
        primeiro = self.importar(self.item(total=50))
        self.assertEqual(self.importar(self.item(total=50))['id'], primeiro['id'])
        with self.assertRaisesRegex(EstoqueErro, 'Movimentos'):
            self.receber('linha-1')
        self.assertEqual(self.db.query(EstoqueDocumento).count(), 1)
        self.assertEqual(self.db.get(Produto, 'p').quantidade, 10)
        chave_lock = f'idempotencia:nfe:ENTRADA_COMPRA:{self.chave}'
        self.assertEqual(sum(call.args[1] == chave_lock for call in self.lock.call_args_list), 2)

    def test_duas_linhas_do_central_na_mesma_nota_nao_autorizam_reimportacao(self):
        primeiro = self.receber('linha-1')
        self.assertEqual(primeiro, self.receber('linha-1'))
        self.assertNotEqual(primeiro, self.receber('linha-2'))
        with self.assertRaises(HTTPException) as erro:
            self.importar(self.item(total=50))
        self.assertIn('Recebimentos', erro.exception.detail)
        self.assertEqual(self.db.get(Produto, 'p').quantidade, 20)

    def test_mesmo_numero_curto_nao_identifica_uma_nota(self):
        self.receber('linha-1', chave='1234')
        self.importar(self.item(total=50), chave='1234')
        self.assertEqual(self.db.query(EstoqueDocumento).count(), 2)
