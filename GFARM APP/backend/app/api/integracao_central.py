"""Regras de saída. A Central consulta eventos sem participar da transação de estoque."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Column, DateTime, Integer, Numeric, String, UniqueConstraint, select, func
from sqlalchemy.orm import Session, aliased, declarative_base

from app.api.auth import get_current_user
from app.api.integracao_recebimentos import _exigir_integracao
from app.db.database import engine, get_db
from app.models import Abastecimento, EstoqueDocumento as Doc, EstoqueDocumentoItem as Item, Maquina, Produto

router = APIRouter(prefix="/api/integracoes/central", tags=["Central"])
Base = declarative_base()
LOCAL = ZoneInfo("America/Sao_Paulo")
ORIGENS = {"ABASTECIMENTO": Maquina, "SAIDA_CONSUMO": Produto}
from datetime import date, time
from sqlalchemy import or_, and_

def preparar():
    pass

@router.post("/leitura")
def leitura(p:dict, db:Session=Depends(get_db), token:str|None=Header(None,alias="X-Integracao-Token")):
    _exigir_integracao(token)
    tipo=p["tipo"]
    if tipo not in ORIGENS:
        raise HTTPException(400,"Origem inválida")
    if p.get("catalogo"):
        m=ORIGENS[tipo]
        return {"itens":[[x.id,f"{x.codigo} · {x.nome}"] for x in db.scalars(select(m).order_by(m.nome))]}
    if p.get("operadores"):
        operadores=db.scalars(select(Abastecimento.operador).where(
            Abastecimento.status=="confirmado",Abastecimento.operador.is_not(None)
        ).distinct().order_by(Abastecimento.operador))
        return {"itens":sorted({v.strip() for v in operadores if v.strip()})}
    def dia(s,n=0):
        return datetime.combine(date.fromisoformat(s)+timedelta(days=n),time.min,LOCAL)
    a=Abastecimento
    est=aliased(Doc)
    q=(select(Doc,Item,Produto,a,Maquina,est).select_from(Doc)
       .join(Item,Item.documento_id==Doc.id).join(Produto,Produto.id==Item.produto_id)
       .outerjoin(a,and_(Doc.documento_origem_id==a.id,Doc.tipo_movimento=="ABASTECIMENTO"))
       .outerjoin(Maquina,Maquina.id==a.maquina_id)
       .outerjoin(est,and_(est.estorno_de_id==Doc.id,est.tipo_movimento=="ESTORNO",est.status=="contabilizado"))
       .where(Doc.tipo_movimento==tipo,Doc.data_documento>=dia(p["inicio"]),
              or_(Doc.status=="contabilizado",est.id.is_not(None)),Item.id>p.get("apos","")))
    if p.get("fim"):
        q=q.where(Doc.data_documento<dia(p["fim"],1))
    if tipo=="ABASTECIMENTO":
        q=q.where(a.produto_id==Item.produto_id,or_(a.status=="confirmado",est.id.is_not(None)))
    if p.get("operador"):
        q=q.where(func.trim(a.operador)==p["operador"])
    if p.get("ids"):
        q=q.where((a.maquina_id if tipo=="ABASTECIMENTO" else Item.produto_id).in_(p["ids"]))
    def local(t):
        return (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).astimezone(LOCAL).date().isoformat()
    rows=[]
    for d,i,prod,ab,m,e in db.execute(q.order_by(Item.id).limit(80)):
        parts=[d.numero,ab and ab.operador,m and f"{m.codigo} {m.nome}",prod.codigo,prod.nome,
               d.referencia_externa,ab and ab.observacao,d.observacao,i.observacao]
        rows.append(dict(id=i.id,doc=d.id,numero=d.numero,produto=prod.id,data=local(d.data_documento),
          texto=" · ".join(dict.fromkeys(str(x)[:250] for x in parts if x)),q=str(i.quantidade),
          un=i.unidade,v=str(i.valor_total),estorno=local(e.data_documento) if e else None))
    return {"itens":rows,"apos":rows[-1]["id"] if len(rows)==80 else ""}
