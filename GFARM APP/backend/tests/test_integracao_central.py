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
    for model in (api.Doc, api.Item, api.Maquina, api.Produto, api.Abastecimento):
        model.__table__.create(engine)
    with Session(engine, autoflush=False) as session, patch.dict("os.environ", GFARM_RECEBIMENTOS_TOKEN="teste"):
        session.add(api.Maquina(id="m", codigo="M1", nome="Trator", permite_abastecimento=True))
        session.add(api.Produto(id="p", nome="Diesel", codigo="P1", setor_id="s"))
        session.add(api.Abastecimento(id="ab", maquina_id="m", produto_id="p", quantidade=5,
                                     data=api.datetime.now(api.timezone.utc), status="confirmado"))
        session.commit()
        yield session


def documento(db, id, tipo="ABASTECIMENTO", antes=False):
    data = api.datetime.now(api.timezone.utc) - timedelta(days=int(antes))
    doc = api.Doc(id=id, numero="MOV-" + id, tipo_movimento=tipo, status="contabilizado",
                  contabilizado_em=data, data_documento=data, usuario_id="u", documento_origem_id="ab")
    db.add(doc)
    for i in (2, 3):
        db.add(api.Item(documento_id=id, item_numero=i, produto_id="p", quantidade=i,
                        unidade="L", valor_total=i * 6))
    db.commit()
    return doc


def test_leitura(db):
    documento(db, "01")
    p = dict(tipo="ABASTECIMENTO", inicio="2020-01-01", operador="Régis")
    with pytest.raises(HTTPException):
        api.leitura(p, db, "incorreto")
    assert not api.leitura(p, db, "teste")["itens"]
    ab=db.get(api.Abastecimento,"ab")
    ab.operador="Régis"
    db.commit()
    assert api.leitura(dict(p,operadores=True),db,"teste")["itens"]==["Régis"]
    assert len(api.leitura(p,db,"teste")["itens"])==2
    assert not api.leitura(dict(p,ids=["outra"]),db,"teste")["itens"]
    ab.status="pendente"
    db.commit()
    assert not api.leitura(p,db,"teste")["itens"]
