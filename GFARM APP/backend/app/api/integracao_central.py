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


def agora():
    return datetime.now(timezone.utc)


def utc(data):
    return data if data.tzinfo else data.replace(tzinfo=timezone.utc)


class Catalogo(Base):
    __tablename__ = "central_catalogo"
    id = Column(Integer, primary_key=True)
    controles = Column(JSON, nullable=False)
    contato = Column(DateTime(timezone=True))


class Regra(Base):
    __tablename__ = "central_regras"
    id = Column(String(36), primary_key=True, default=lambda: str(uuid4()))
    origem = Column(String(40), nullable=False)
    filtro = Column(String(100), nullable=False)
    descricao = Column(String(400), nullable=False)
    destino = Column(JSON, nullable=False)
    devedor = Column(String(1), nullable=False)
    preco = Column(Numeric(18, 6))
    criador = Column(String(100), nullable=False)
    inicio = Column(DateTime(timezone=True), nullable=False)
    fim = Column(DateTime(timezone=True))
    pausado_por = Column(String(100))


class Evento(Base):
    __tablename__ = "central_eventos"
    __table_args__ = (UniqueConstraint("regra", "documento", "acao"),)
    id = Column(String(36), primary_key=True, default=lambda: str(uuid4()))
    regra = Column(String(36), nullable=False, index=True)
    documento = Column(String(100), nullable=False, index=True)
    acao = Column(String(10), nullable=False)
    dados = Column(JSON, nullable=False)
    criado = Column(DateTime(timezone=True), nullable=False, default=agora)
    enviado = Column(DateTime(timezone=True))
    lancamento = Column(Integer)
    erro = Column(String(300))
    proxima = Column(DateTime(timezone=True), nullable=True, index=True)


def preparar(bind=engine):
    Base.metadata.create_all(bind)
    with Session(bind) as db:
        if not db.get(Catalogo, 1):
            db.add(Catalogo(id=1, controles=[]))
            db.commit()


class Destino(BaseModel):
    id: int = Field(gt=0)
    nome: str = Field(min_length=1, max_length=300)
    A: str = Field(min_length=1, max_length=160)
    B: str = Field(min_length=1, max_length=160)


class NovaRegra(BaseModel):
    origem: Literal["ABASTECIMENTO", "SAIDA_CONSUMO"]
    filtro: str = Field(min_length=1, max_length=100)
    destino: Destino
    devedor: Literal["A", "B"]
    preco: Decimal | None = Field(default=None, gt=0, max_digits=18, decimal_places=6)


class Retorno(BaseModel):
    id: str = Field(max_length=36)
    lancamento: int | None = Field(default=None, gt=0)
    erro: str = Field(default="", max_length=300)


class Consulta(BaseModel):
    controles: list[Destino] = Field(max_length=2000)
    retornos: list[Retorno] = Field(default_factory=list, max_length=50)


def admin(user=Depends(get_current_user)):
    if user.role != "admin":
        raise HTTPException(403, "Somente administradores podem gerenciar integrações.")
    return user


def online(cat):
    return bool(cat.contato and utc(cat.contato) > agora() - timedelta(minutes=3))


def nome(obj):
    return f"{obj.codigo} — {obj.nome}"


@router.get("")
def painel(db: Session = Depends(get_db), user=Depends(admin)):
    cat = db.get(Catalogo, 1)
    regras = db.scalars(select(Regra).order_by(Regra.inicio.desc())).all()
    eventos = db.scalars(select(Evento).order_by(Evento.criado.desc()).limit(40)).all()
    falhas = db.scalars(select(Evento).where(Evento.erro.is_not(None)).limit(40)).all()
    return {
        "online": online(cat), "contato": cat.contato, "controles": cat.controles,
        "opcoes": {tipo: [{"id": x.id, "nome": nome(x)} for x in db.scalars(
            select(model).order_by(model.nome, model.codigo))
                          if model is not Maquina or x.permite_abastecimento] for tipo, model in ORIGENS.items()},
        "regras": [{"id": r.id, "origem": r.origem, "filtro": r.filtro, "descricao": r.descricao,
                    "destino": r.destino, "devedor": r.devedor, "preco": str(r.preco) if r.preco else None,
                    "inicio": r.inicio, "fim": r.fim} for r in regras],
        "eventos": [{"id": e.id, "acao": e.acao, "numero": e.dados["numero"],
                     "destino": e.dados["destino"]["nome"], "valor": e.dados["valor"],
                     "erro": e.erro, "lancamento": e.lancamento, "criado": e.criado}
                    for e in dict.fromkeys(falhas + eventos)],
    }


@router.post("/regras", status_code=201)
def ativar(p: NovaRegra, db: Session = Depends(get_db), user=Depends(admin)):
    cat = db.get(Catalogo, 1, with_for_update=True)
    destino = p.destino.model_dump()
    if not online(cat) or destino not in cat.controles:
        raise HTTPException(409, "Atualize a lista de controles da Central.")
    obj = db.get(ORIGENS[p.origem], p.filtro)
    if not obj or (p.origem == "ABASTECIMENTO" and not obj.permite_abastecimento):
        raise HTTPException(422, "Selecione uma origem válida e habilitada.")
    existentes = db.scalars(select(Regra).filter_by(origem=p.origem, filtro=p.filtro, fim=None))
    if any(r.destino["id"] == p.destino.id for r in existentes):
        raise HTTPException(409, "Já existe uma regra ativa para esta origem e controle.")
    r = Regra(origem=p.origem, filtro=p.filtro, descricao=nome(obj), destino=destino,
              devedor=p.devedor, preco=p.preco, criador=user.id, inicio=agora())
    db.add(r)
    db.commit()
    return {"id": r.id}


@router.post("/regras/{rid}/pausar")
def pausar(rid: str, db: Session = Depends(get_db), user=Depends(admin)):
    db.get(Catalogo, 1, with_for_update=True)
    r = db.get(Regra, rid, with_for_update=True)
    if not r:
        raise HTTPException(404, "Regra não encontrada.")
    if not r.fim:
        r.fim, r.pausado_por = agora(), user.id
        db.commit()
    return {"ok": True}


def novos(db, r):
    # Agrupa os lotes do mesmo documento, respeitando a unidade-base do estoque.
    q = (select(Doc, func.sum(Item.quantidade), func.sum(Item.valor_total),
                func.min(Item.unidade), func.count(func.distinct(Item.unidade)))
         .join(Item, Item.documento_id == Doc.id)
         .where(Doc.tipo_movimento == r.origem, Doc.status == "contabilizado",
                Doc.contabilizado_em >= r.inicio,
                ~select(Evento.id).where(Evento.regra == r.id, Evento.documento == Doc.id).exists()))
    if r.fim:
        q = q.where(Doc.contabilizado_em < r.fim)
    if r.origem == "ABASTECIMENTO":
        q = q.join(Abastecimento, Doc.documento_origem_id == Abastecimento.id).where(
            Abastecimento.status == "confirmado", Abastecimento.maquina_id == r.filtro,
            Item.produto_id == Abastecimento.produto_id)
    else:
        q = q.where(Item.produto_id == r.filtro)
    for doc, qtd, custo, unidade, unidades in db.execute(q.group_by(Doc.id).order_by(Doc.contabilizado_em).limit(50)):
        valor = (qtd * r.preco if r.preco else custo).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
        dados = {"destino": r.destino, "devedor": r.devedor, "origem": r.origem,
                 "descricao": r.descricao, "numero": doc.numero, "quantidade": str(qtd),
                 "unidade": unidade, "valor": str(valor), "preco": str(r.preco) if r.preco else None,
                 "data": utc(doc.data_documento).astimezone(LOCAL).date().isoformat()}
        erro = None
        if unidades != 1 or valor <= 0 or qtd <= 0:
            erro = "Conferir quantidade, unidade e custo no GFARM."
        db.add(Evento(regra=r.id, documento=doc.id, acao="debito", dados=dados, erro=erro,
                      proxima=None if erro else agora()))


def estornos(db):
    q = (select(Evento, Doc).join(Doc, Doc.estorno_de_id == Evento.documento)
         .where(Evento.acao == "debito", Evento.enviado.is_not(None),
                Doc.tipo_movimento == "ESTORNO", Doc.status == "contabilizado"))
    outro = aliased(Evento)
    q = q.where(~select(outro.id).where(outro.regra == Evento.regra,
                outro.documento == Evento.documento, outro.acao == "estorno").exists())
    for e, doc in db.execute(q.limit(50)):
        dados = dict(e.dados, original=e.id, estorno=doc.numero,
                     data=utc(doc.data_documento).astimezone(LOCAL).date().isoformat())
        db.add(Evento(regra=e.regra, documento=e.documento, acao="estorno", dados=dados, proxima=agora()))


@router.post("/sincronizar")
def sincronizar(p: Consulta, db: Session = Depends(get_db),
                token: str | None = Header(default=None, alias="X-Integracao-Token")):
    _exigir_integracao(token)
    cat = db.get(Catalogo, 1, with_for_update=True)
    cat.contato, cat.controles = agora(), [c.model_dump() for c in p.controles]
    for ret in p.retornos:
        e = db.get(Evento, ret.id)
        if not e or e.enviado:
            continue
        if ret.lancamento:
            e.lancamento, e.enviado, e.erro = ret.lancamento, agora(), None
        else:
            e.erro = ret.erro or "Falha na Central."
            e.proxima = agora() + timedelta(minutes=5)
    db.flush()
    regras = db.scalars(select(Regra)).all()
    for regra in regras:
        novos(db, regra)
    if regras:
        estornos(db)
    db.flush()
    pendentes = db.scalars(select(Evento).where(Evento.enviado.is_(None),
                           Evento.proxima <= agora()).order_by(Evento.proxima, Evento.criado).limit(15))
    lote = []
    for e in pendentes:
        lote.append(dict(e.dados, id=e.id, acao=e.acao))
    db.commit()
    return {"eventos": lote}
