from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.api import integracao_central as api


DEST = dict(id=45, nome="Acerto teste", A="Ana", B="Bruno")
USER = SimpleNamespace(role="admin", id="adm")


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    api.preparar(engine)
    for model in (api.Doc, api.Item, api.Maquina, api.Produto, api.Abastecimento):
        model.__table__.create(engine)
    with Session(engine, autoflush=False) as session, patch.dict("os.environ", GFARM_RECEBIMENTOS_TOKEN="teste"):
        session.add(api.Maquina(id="m", codigo="M1", nome="Trator", permite_abastecimento=True))
        session.add(api.Produto(id="p", nome="Diesel", codigo="P1", setor_id="s"))
        session.add(api.Abastecimento(id="ab", maquina_id="m", produto_id="p", quantidade=5,
                                     data=api.agora(), status="confirmado"))
        session.commit()
        yield session


def sync(db, retornos=()):
    return api.sincronizar(api.Consulta(controles=[DEST], retornos=list(retornos)), db, "teste")["eventos"]


def criar(db, tipo="ABASTECIMENTO", preco=None):
    sync(db)
    return api.ativar(api.NovaRegra(origem=tipo, filtro="m" if tipo == "ABASTECIMENTO" else "p",
                     destino=DEST, devedor="B", preco=preco), db, USER)["id"]


def documento(db, id, tipo="ABASTECIMENTO", antes=False):
    data = api.agora() - timedelta(days=int(antes))
    doc = api.Doc(id=id, numero="MOV-" + id, tipo_movimento=tipo, status="contabilizado",
                  contabilizado_em=data, data_documento=data, usuario_id="u", documento_origem_id="ab")
    db.add(doc)
    for i in (2, 3):
        db.add(api.Item(documento_id=id, item_numero=i, produto_id="p", quantidade=i,
                        unidade="L", valor_total=i * 6))
    db.commit()
    return doc


def test_sem_regra_e_sem_historico(db):
    documento(db, "antigo", antes=True)
    assert sync(db) == []
    criar(db)
    assert not sync(db)
    with pytest.raises(HTTPException) as erro:
        criar(db)
    assert erro.value.status_code == 409


def test_abastecimento_confirmado_lotes_reenvio_pausa_estorno(db):
    rid = criar(db)
    db.get(api.Abastecimento, "ab").status = "pendente"
    doc = documento(db, "1")
    assert not sync(db)
    db.get(api.Abastecimento, "ab").status = "confirmado"
    db.commit()
    evento, = sync(db)
    assert evento["valor"] == "30.00" and evento["devedor"] == "B"
    assert sync(db) == [evento]
    assert not sync(db, [dict(id=evento["id"], lancamento=12)])
    api.pausar(rid, db, USER)
    documento(db, "2")
    assert not sync(db)
    doc.status = "estornado"
    rev = documento(db, "3", "ESTORNO")
    rev.estorno_de_id = "1"
    db.commit()
    estorno, = sync(db)
    assert estorno["original"] == evento["id"] and estorno["valor"] == evento["valor"]
    assert not sync(db, [dict(id=estorno["id"], lancamento=14)])
    assert len(api.painel(db, USER)["eventos"]) == 2


def test_preco_fixo_consumo_e_falha(db):
    criar(db, "SAIDA_CONSUMO", "6.555")
    documento(db, "1", "SAIDA_CONSUMO")
    evento, = sync(db)
    assert evento["valor"] == "32.78"
    assert not sync(db, [dict(id=evento["id"], erro="Período fechado")])
    assert api.painel(db, USER)["eventos"][0]["erro"] == "Período fechado"


def test_autorizacao(db):
    with pytest.raises(HTTPException):
        api.admin(SimpleNamespace(role="user"))
    with pytest.raises(HTTPException):
        api.sincronizar(api.Consulta(controles=[]), db, "outro")
