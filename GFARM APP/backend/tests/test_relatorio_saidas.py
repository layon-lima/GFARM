from types import SimpleNamespace
from unittest.mock import Mock

from app.api.relatorios import REPORTS, _nomes_maquinas_saidas


def test_coluna_exclusiva_de_saidas_apos_referencia():
    chaves = [c["key"] for c in REPORTS["saidas_estoque"]["columns"]]
    assert chaves[chaves.index("referencia_externa") + 1] == "maquina_nome"
    for codigo in ("movimentos_estoque", "entradas_estoque", "transferencias_estoque", "estornos_estoque"):
        assert all(c["key"] != "maquina_nome" for c in REPORTS[codigo]["columns"])


def test_nome_por_abastecimento_ou_codigo_unico():
    db = Mock()
    db.execute.return_value.all.return_value = [("ab", "1")]
    maquinas = {
        "1": SimpleNamespace(codigo="M1", nome="Trator"),
        "2": SimpleNamespace(codigo="M2", nome="Caminhão"),
        "3": SimpleNamespace(codigo="M1", nome="Pá"),
    }

    def doc(id_, origem, ref, tipo="ABASTECIMENTO"):
        return SimpleNamespace(id=id_, documento_origem_id=origem, referencia_externa=ref, tipo_movimento=tipo)

    documentos = [
        doc("a", "ab", "M2"), doc("b", None, " m2 "), doc("c", None, "M1"),
        doc("d", None, "M2", "SAIDA_CONSUMO"), doc("e", None, None),
    ]
    assert _nomes_maquinas_saidas(db, maquinas, documentos) == {"a": "Trator", "b": "Caminhão"}
