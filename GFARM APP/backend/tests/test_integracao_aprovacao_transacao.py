"""Aprovação do Controles não pode abrir uma segunda transação no motor.

Regressão para HTTP 500: ao confirmar a pendência, Session.commit() expira
User. A leitura de user.id depois do commit faz autobegin e impede
movimentar_estoque de usar `with db.begin()`.
"""
from decimal import Decimal
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from sqlalchemy import String, create_engine
from sqlalchemy.orm import DeclarativeBase, Session, mapped_column

from app.api.integracao_recebimentos import Aprovar, aprovar
from app.services.motor_estoque import EstoqueErro


class BaseTeste(DeclarativeBase):
    pass


class UsuarioTeste(BaseTeste):
    __tablename__ = "usuario_aprovacao_transacao_teste"
    id = mapped_column(String, primary_key=True)


class SessaoAprovacao:
    """Reproduz as transações reais enquanto simula os UPDATEs PostgreSQL."""
    def __init__(self, session):
        self.session = session
        self.estados = []

    def get(self, model, identifier):
        return SimpleNamespace(
            id=identifier, nome="Welden",
            unidade=getattr(self, "unidade_produto", "L"),
            unidade_alt=None, fator_conversao=0,
        )

    def execute(self, statement, params=None):
        sql = str(statement)
        if "UPDATE integracao_recebimentos_pendentes" not in sql:
            raise AssertionError("SQL inesperado no teste: " + sql[:100])
        self.estados.append("APROVADO" if "SET status='APROVADO'" in sql
                           else "PENDENTE" if "SET status='PENDENTE'" in sql
                           else "PROCESSANDO")
        return SimpleNamespace(first=lambda: (1,))

    def commit(self):
        return self.session.commit()

    def rollback(self):
        return self.session.rollback()

    def in_transaction(self):
        return self.session.in_transaction()


class AprovarSemTransacaoImplícitaTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:")
        BaseTeste.metadata.create_all(self.engine)
        self.session = Session(self.engine)
        self.session.add(UsuarioTeste(id="operador-admin"))
        self.session.commit()
        self.usuario = self.session.get(UsuarioTeste, "operador-admin")
        self.db = SessaoAprovacao(self.session)
        self.row = {
            "status": "PENDENTE", "dados": {
                "quantidade": "8000", "unidade": "L",
                "valor_total": "48000", "valor_unitario": "6",
                "numero_nota": "177324", "serie": "1", "chave_acesso": "1"*44,
                "fornecedor": "Fornecedor", "numero_pedido": "P001",
                "cfop": "5102", "ncm": "3808", "lote": "",
                "validade": "",
            },
        }
        self.dados = Aprovar(
            produto_id="produto-1", deposito_id="deposito-1", unidade="L",
            quantidade=Decimal("8000"),
        )

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def test_antes_do_motor_nao_ha_transacao_aberta_pela_leitura_do_usuario(self):
        chamadas = []

        def motor(db, **kwargs):
            # Se user.id for lido após o COMMIT, esta verificação falha,
            # da mesma forma que o db.begin() do motor real falharia.
            self.assertFalse(db.in_transaction(), "Autobegin antes do motor de estoque")
            self.assertEqual(kwargs["usuario_id"], "operador-admin")
            self.assertEqual(kwargs["tipo_movimento"], "ENTRADA_COMPRA")
            self.assertEqual(kwargs["itens"][0]["custo_unitario"], "6")
            chamadas.append(kwargs)
            with db.session.begin():
                pass
            return SimpleNamespace(id="doc-1")

        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque", side_effect=motor)):
            resultado = aprovar("controles:receipt:21", self.dados, user=self.usuario, db=self.db)

        self.assertEqual(resultado, {"status": "APROVADO", "documento_estoque_id": "doc-1"})
        self.assertEqual(len(chamadas), 1)
        self.assertEqual(self.db.estados, ["PROCESSANDO", "APROVADO"])

    def test_nf_2408_converte_47_820_t_em_kg_e_320_reais_em_0_32(self):
        self.db.unidade_produto = "kg"
        self.row["dados"].update({
            "numero_nota": "2408", "quantidade": "47.820",
            "unidade": "TON", "valor_total": "15302.40",
            "valor_unitario": "320",
        })
        self.dados = Aprovar(
            produto_id="produto-1", deposito_id="deposito-1",
            unidade="TON", quantidade=Decimal("47.820"),
        )
        chamadas = []

        def motor(db, **kwargs):
            self.assertFalse(db.in_transaction())
            item = kwargs["itens"][0]
            self.assertEqual(item["unidade"], "TON")
            self.assertEqual(item["quantidade"], "47.820")
            self.assertEqual(item["custo_unitario"], "0.32")
            self.assertNotIn("fator_conversao", item)
            chamadas.append(item)
            with db.session.begin():
                pass
            return SimpleNamespace(id="doc-2408", _custo_unitario_entrada="0.32")

        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque", side_effect=motor)):
            resposta = aprovar("controles:nf:2408", self.dados,
                              user=self.usuario, db=self.db)
        self.assertEqual(resposta["status"], "APROVADO")
        self.assertEqual(len(chamadas), 1)

    def test_nf_sem_preco_aprova_usando_media_atuante_no_motor(self):
        self.row["dados"]["valor_total"] = None
        self.row["dados"]["valor_unitario"] = None
        chamados = []

        def motor(db, **kwargs):
            self.assertFalse(db.in_transaction())
            item = kwargs["itens"][0]
            self.assertTrue(item["usar_custo_medio_atual"])
            self.assertEqual(item["origem_custo_recebimento"], "medio_provisorio")
            self.assertNotIn("custo_unitario", item)
            chamados.append(kwargs)
            with db.session.begin():
                pass
            documento = SimpleNamespace(id="doc-sem-preco")
            documento._custo_unitario_entrada = "12.500000"
            return documento

        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque", side_effect=motor)):
            resultado = aprovar("controles:sem-preco", self.dados, user=self.usuario, db=self.db)
        self.assertEqual(resultado["status"], "APROVADO")
        self.assertEqual(len(chamados), 1)
        self.assertEqual(self.db.estados, ["PROCESSANDO", "APROVADO"])

    def test_nf_sem_valor_e_sem_media_nao_e_bloqueada(self):
        self.row["dados"]["valor_total"] = None
        self.row["dados"]["valor_unitario"] = None

        def motor(db, **kwargs):
            self.assertNotIn("custo_unitario", kwargs["itens"][0])
            with db.session.begin():
                pass
            documento = SimpleNamespace(id="doc-pendente")
            documento._custo_unitario_entrada = "0.000000"
            return documento

        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque", side_effect=motor)):
            resultado = aprovar("controles:sem-primeiro-preco", self.dados, user=self.usuario, db=self.db)
        self.assertEqual(resultado["status"], "APROVADO")

    def test_nf_com_valor_fiscal_continua_recalculando_pela_entrada(self):
        chamado = []

        def motor(db, **kwargs):
            item = kwargs["itens"][0]
            self.assertEqual(item["custo_unitario"], "6")
            self.assertTrue(item["valorizar_custo_pendente_inicial"])
            chamado.append(item)
            with db.session.begin():
                pass
            return SimpleNamespace(id="doc-preco")

        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque", side_effect=motor)):
            resultado = aprovar("controles:com-preco", self.dados, user=self.usuario, db=self.db)
        self.assertEqual(resultado["status"], "APROVADO")
        self.assertEqual(len(chamado), 1)

    def test_aprovacao_explicita_sem_validade_preserva_preco_fiscal(self):
        self.dados.sem_validade = True
        self.row["dados"]["validade"] = "2027-07-31"
        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque",
                    return_value=SimpleNamespace(id="doc-sem-validade")) as motor):
            aprovar("controles:sem-validade", self.dados, user=self.usuario, db=self.db)
        item = motor.call_args.kwargs["itens"][0]
        self.assertTrue(item["sem_validade_informada"])
        self.assertNotIn("data_validade", item)
        self.assertEqual(item["custo_unitario"], "6")
        self.assertIn("VALIDADE_NAO_INFORMADA", motor.call_args.kwargs["observacao"])

    def test_cliente_legado_nao_pode_substituir_preco_fiscal_por_media(self):
        self.dados.origem_custo = "cadastro"
        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque",
                    return_value=SimpleNamespace(id="doc-fiscal")) as motor):
            aprovar("controles:fiscal-obrigatorio", self.dados, user=self.usuario, db=self.db)
        item = motor.call_args.kwargs["itens"][0]
        self.assertEqual(item["custo_unitario"], "6")
        self.assertEqual(item["origem_custo_recebimento"], "fiscal")
        self.assertNotIn("usar_custo_medio_atual", item)

    def test_cliente_legado_nao_pode_informar_preco_manual(self):
        self.dados.origem_custo = "manual"
        self.dados.custo_unitario_base = Decimal("99")
        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque",
                    return_value=SimpleNamespace(id="doc-fiscal")) as motor):
            aprovar("controles:fiscal-sem-edicao", self.dados, user=self.usuario, db=self.db)
        item = motor.call_args.kwargs["itens"][0]
        self.assertEqual(item["custo_unitario"], "6")
        self.assertEqual(item["origem_custo_recebimento"], "fiscal")

    def test_preco_fiscal_zero_nao_e_confundido_com_ausencia_de_preco(self):
        self.row["dados"].update(valor_total="0", valor_unitario="0")
        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque",
                    return_value=SimpleNamespace(id="doc-zero")) as motor):
            aprovar("controles:fiscal-zero", self.dados, user=self.usuario, db=self.db)
        item = motor.call_args.kwargs["itens"][0]
        self.assertEqual(Decimal(item["custo_unitario"]), Decimal("0"))
        self.assertEqual(item["origem_custo_recebimento"], "fiscal")
        self.assertNotIn("usar_custo_medio_atual", item)

    def test_erro_de_negocio_nao_produz_http_500_nem_marca_aprovado(self):
        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque",
                    side_effect=EstoqueErro("Depósito ou lote inválido."))):
            with self.assertRaises(HTTPException) as raised:
                aprovar("controles:receipt:22", self.dados, user=self.usuario, db=self.db)
        self.assertEqual(raised.exception.status_code, 422)
        self.assertIn("Depósito", raised.exception.detail)
        self.assertEqual(self.db.estados, ["PROCESSANDO", "PENDENTE"])

    def test_aprovado_nao_gera_segunda_movimentacao(self):
        self.row = {"status": "APROVADO", "documento_estoque_id": "doc-existente"}
        with (patch("app.api.integracao_recebimentos._exigir_revisor"),
              patch("app.api.integracao_recebimentos._row", return_value=self.row),
              patch("app.api.integracao_recebimentos.movimentar_estoque") as motor):
            resultado = aprovar("controles:receipt:23", self.dados, user=self.usuario, db=self.db)
        self.assertEqual(resultado["documento_estoque_id"], "doc-existente")
        motor.assert_not_called()


if __name__ == "__main__":
    unittest.main()
