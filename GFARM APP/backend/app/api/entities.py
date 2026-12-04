from __future__ import annotations

from datetime import date, datetime
import re
import json
import math
import unicodedata
from typing import Any

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
)
from sqlalchemy import (
    asc,
    desc,
    select,
)
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.core.access_control import (
    acesso_apenas_mobile_entidade,
    exigir_confirmacao_abastecimento,
    exigir_leitura_entidade,
    exigir_mutacao_entidade,
    setores_mobile_ids,
    tem_permissao,
    tem_pagina,
)
from app.db.database import get_db
from app.services.auditoria_erp import registrar_auditoria
from app.services.motor_estoque import (
    EstoqueErro,
    reavaliar_custo_produto,
)
from app.models import (
    Abastecimento,
    AnoSafra,
    Cultura,
    Deposito,
    EstoqueDocumento,
    EstoqueSaldo,
    Gaveta,
    Inventario,
    InventarioForaEstoque,
    InventarioItem,
    Lavoura,
    Lote,
    Maquina,
    OrdemServicoAplicacao,
    Pagamento,
    PedidoPesagem,
    Pessoa,
    Produto,
    Setor,
    TicketPesagem,
    User,
    Veiculo,
)


router = APIRouter(
    prefix="/api/entities",
    tags=["Entidades"],
)


MODELS = {
    "Abastecimento": Abastecimento,
    "AnoSafra": AnoSafra,
    "Cultura": Cultura,
    "Deposito": Deposito,
    "Gaveta": Gaveta,
    "Inventario": Inventario,
    "InventarioItem": InventarioItem,
    "Lavoura": Lavoura,
    "Lote": Lote,
    "Maquina": Maquina,
    "OrdemServicoAplicacao": (
        OrdemServicoAplicacao
    ),
    "Pagamento": Pagamento,
    "PedidoPesagem": PedidoPesagem,
    "Pessoa": Pessoa,
    "Produto": Produto,
    "Setor": Setor,
    "TicketPesagem": TicketPesagem,
    "User": User,
    "Veiculo": Veiculo,
}


LEGACY_ESTOQUE_BLOQUEADAS = {
    "Movimentacao",
    "SaldoEstoque",
}


MUTACAO_BLOQUEADA = {
    "Lote",
}


def _cadastro_rapido_pesagem_permitido(
    usuario: User,
    entidade: str,
    dados: dict[str, Any],
    *,
    criacao: bool,
) -> bool:
    """Permite cadastro mínimo na balança sem conceder CRUD de Cadastros.

    A gravação continua nas entidades oficiais Pessoa/Veiculo, com auditoria
    e validação comuns dos endpoints /api/entities.
    """
    if tem_pagina(usuario, "cadastros"):
        return False

    if not tem_pagina(usuario, "pesagem") or entidade not in {"Pessoa", "Veiculo"}:
        exigir_mutacao_entidade(usuario, entidade)
        return False

    campos = set(dados)
    if criacao and entidade == "Pessoa":
        permitidos = {
            "nome", "documento", "telefone", "cnh", "is_cliente",
            "is_motorista", "is_transportadora", "is_fornecedor",
        }
        perfis = ("is_motorista", "is_transportadora", "is_fornecedor")
        valido = (
            campos <= permitidos
            and bool(str(dados.get("nome") or "").strip())
            and dados.get("is_cliente") is not True
            and sum(dados.get(perfil) is True for perfil in perfis) == 1
            and (not dados.get("cnh") or dados.get("is_motorista") is True)
        )
    elif criacao and entidade == "Veiculo":
        permitido = {"placa", "modelo", "motorista_id", "transportadora_id"}
        placa = re.sub(r"[^A-Z0-9]", "", str(dados.get("placa") or "").upper())
        valido = campos <= permitido and len(placa) == 7
    elif not criacao and entidade == "Pessoa":
        perfis = {"is_motorista", "is_transportadora", "is_fornecedor"}
        valido = len(campos) == 1 and campos <= perfis and all(
            valor is True for valor in dados.values()
        )
    else:
        valido = False

    if not valido:
        raise HTTPException(
            status_code=403,
            detail="Na pesagem, somente o pré-cadastro mínimo e a habilitação de perfil são permitidos.",
        )
    return True


def _identidade_normalizada(valor: str | None) -> str:
    texto = unicodedata.normalize("NFD", str(valor or "").strip())
    return " ".join(
        "".join(letra for letra in texto if not unicodedata.combining(letra))
        .upper().split()
    )


def _validar_duplicidade_cadastro_rapido(
    db: Session,
    entidade: str,
    dados: dict[str, Any],
):
    """Evita duplicação acidental na entrada rápida; não modifica registros antigos."""
    if entidade == "Pessoa":
        documento = re.sub(r"\D", "", str(dados.get("documento") or ""))
        nome = _identidade_normalizada(dados.get("nome"))
        existentes = db.execute(
            select(Pessoa.nome, Pessoa.documento)
        ).all()
        for nome_antigo, documento_antigo in existentes:
            doc_antigo = re.sub(r"\D", "", str(documento_antigo or ""))
            mesmo_documento = bool(documento and documento == doc_antigo)
            mesmo_nome = (
                nome == _identidade_normalizada(nome_antigo)
                and (not documento or not doc_antigo or documento == doc_antigo)
            )
            if mesmo_documento or mesmo_nome:
                raise HTTPException(
                    status_code=409,
                    detail="Pessoa já cadastrada. Reutilize o registro e habilite o perfil existente.",
                )
    elif entidade == "Veiculo":
        for campo, perfil in (
            ("motorista_id", "is_motorista"),
            ("transportadora_id", "is_transportadora"),
        ):
            pessoa_id = str(dados.get(campo) or "").strip()
            if pessoa_id:
                pessoa = db.get(Pessoa, pessoa_id)
                if pessoa is None or not getattr(pessoa, perfil):
                    raise HTTPException(
                        status_code=422,
                        detail="Vínculo do veículo deve apontar para uma pessoa do perfil correto.",
                    )
        placa = re.sub(r"[^A-Z0-9]", "", str(dados.get("placa") or "").upper())
        existentes = db.scalars(select(Veiculo.placa)).all()
        if any(
            re.sub(r"[^A-Z0-9]", "", str(antiga or "").upper()) == placa
            for antiga in existentes
        ):
            raise HTTPException(
                status_code=409,
                detail="Placa já cadastrada. Reutilize o veículo existente.",
            )


def validar_mutacao(
    entidade: str,
):
    if (
        entidade
        in LEGACY_ESTOQUE_BLOQUEADAS
    ):
        raise HTTPException(
            status_code=410,
            detail=(
                f"A entidade '{entidade}' "
                "pertence ao estoque legado. "
                "Use a API /api/estoque."
            ),
        )

    if (
        entidade
        in MUTACAO_BLOQUEADA
    ):
        raise HTTPException(
            status_code=409,
            detail=(
                "Lotes são controlados pelo "
                "motor ERP e são somente "
                "leitura pela API genérica."
            ),
        )


def obter_modelo(
    nome: str,
):
    if (
        nome
        in LEGACY_ESTOQUE_BLOQUEADAS
    ):
        raise HTTPException(
            status_code=410,
            detail=(
                f"A entidade '{nome}' "
                "pertence ao estoque legado. "
                "Use a API /api/estoque."
            ),
        )

    if nome == "User":
        raise HTTPException(
            status_code=403,
            detail=(
                "Usuários são gerenciados "
                "pela API administrativa."
            ),
        )

    model = MODELS.get(
        nome
    )

    if model is None:
        raise HTTPException(
            status_code=404,
            detail=(
                f"Entidade '{nome}' "
                "não encontrada."
            ),
        )

    return model


def serializar(
    obj,
) -> dict[str, Any]:
    return {
        coluna.name: getattr(
            obj,
            coluna.name,
        )
        for coluna
        in obj.__table__.columns
        if (
            coluna.name
            != "password_hash"
        )
    }


def preparar_dados(
    model,
    dados: dict[str, Any],
) -> dict[str, Any]:
    resultado = {}

    for coluna in (
        model.__table__.columns
    ):
        nome = coluna.name

        if (
            model.__name__
            in {"Produto", "Lote"}
            and nome == "quantidade"
        ):
            continue

        if nome not in dados:
            continue

        valor = dados[nome]

        if valor == "":
            try:
                tipo = (
                    coluna.type.python_type
                )

                if tipo in (
                    date,
                    datetime,
                ):
                    valor = None

            except Exception:
                pass

        if valor is not None:
            try:
                tipo = (
                    coluna.type.python_type
                )

                if (
                    tipo is datetime
                    and isinstance(
                        valor,
                        str,
                    )
                ):
                    valor = (
                        datetime.fromisoformat(
                            valor.replace(
                                "Z",
                                "+00:00",
                            )
                        )
                    )

                elif (
                    tipo is date
                    and isinstance(
                        valor,
                        str,
                    )
                ):
                    valor = (
                        date.fromisoformat(
                            valor[:10]
                        )
                    )

            except (
                ValueError,
                TypeError,
                NotImplementedError,
            ):
                pass

        resultado[nome] = valor

    return resultado


def aplicar_ordenacao(
    stmt,
    model,
    sort: str | None,
):
    if not sort:
        return stmt

    descendente = (
        sort.startswith("-")
    )

    campo = (
        sort[1:]
        if descendente
        else sort
    )

    coluna = getattr(
        model,
        campo,
        None,
    )

    if coluna is None:
        return stmt

    if descendente:
        return stmt.order_by(
            desc(coluna)
        )

    return stmt.order_by(
        asc(coluna)
    )


def aplicar_escopo_mobile(
    stmt,
    model,
    entidade: str,
    current_user: User,
):
    if not (
        acesso_apenas_mobile_entidade(
            current_user,
            entidade,
        )
    ):
        return stmt

    setores = sorted(
        setores_mobile_ids(
            current_user
        )
    )

    if entidade == "Setor":
        return stmt.where(
            Setor.id.in_(setores),
            Setor.tem_aba_mobile.is_(
                True
            ),
        )

    if hasattr(
        model,
        "setor_id",
    ):
        return stmt.where(
            model.setor_id.in_(
                setores
            )
        )

    depositos_permitidos = (
        select(Deposito.id)
        .where(
            Deposito.setor_id.in_(
                setores
            )
        )
    )

    if entidade == "Gaveta":
        return stmt.where(
            Gaveta.deposito_id.in_(
                depositos_permitidos
            )
        )

    if entidade == "Maquina":
        produtos_permitidos = (
            select(Produto.id)
            .where(
                Produto.setor_id.in_(
                    setores
                )
            )
        )

        return stmt.where(
            Maquina.combustivel_id.in_(
                produtos_permitidos
            )
        )

    # Pessoa não possui vínculo de setor.
    # A leitura é mantida porque o fluxo
    # mobile usa fornecedores na entrada.
    return stmt


def _proximo_numero_lavoura(
    db: Session,
) -> str:
    maior = 0

    numeros = db.scalars(
        select(Lavoura.numero)
    ).all()

    for valor in numeros:
        match = re.search(
            r"(\d+)\s*$",
            str(valor or ""),
        )

        if not match:
            continue

        numero = int(match.group(1))

        if numero > maior:
            maior = numero

    return (
        f"LAV-{maior + 1:06d}"
    )


def _validar_duplicidade_lavoura(
    db: Session,
    dados_limpos: dict[str, Any],
    registro_id: str | None = None,
):
    nome = str(
        dados_limpos.get("nome")
        or ""
    ).strip()

    if not nome:
        return

    stmt = select(
        Lavoura
    ).where(
        Lavoura.nome.ilike(nome)
    )

    if registro_id:
        stmt = stmt.where(
            Lavoura.id != registro_id
        )

    if db.scalar(stmt.limit(1)):
        raise HTTPException(
            status_code=409,
            detail=(
                f"Já existe uma lavoura cadastrada "
                f"com o nome '{nome}'."
            ),
        )


def _validar_maquina_sem_deposito(
    dados_limpos: dict[str, Any],
):
    deposito_id = dados_limpos.get("deposito_id")

    if deposito_id not in (None, ""):
        raise HTTPException(
            status_code=400,
            detail=(
                "Máquinas não possuem vínculo com depósito."
            ),
        )

    # O campo permanece temporariamente no modelo/banco por compatibilidade
    # histórica, mas não é aceito como vínculo funcional.
    dados_limpos.pop("deposito_id", None)


def _validar_duplicidade_maquina(
    db: Session,
    dados_limpos: dict[str, Any],
    registro_id: str | None = None,
):
    codigo = str(
        dados_limpos.get("codigo")
        or ""
    ).strip()

    nome = str(
        dados_limpos.get("nome")
        or ""
    ).strip()

    if codigo:
        stmt_codigo = select(
            Maquina
        ).where(
            Maquina.codigo == codigo
        )

        if registro_id:
            stmt_codigo = stmt_codigo.where(
                Maquina.id != registro_id
            )

        if db.scalar(stmt_codigo.limit(1)):
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Já existe uma máquina com o código {codigo}."
                ),
            )

    if nome:
        stmt_nome = select(
            Maquina
        ).where(
            Maquina.nome.ilike(nome)
        )

        if registro_id:
            stmt_nome = stmt_nome.where(
                Maquina.id != registro_id
            )

        if db.scalar(stmt_nome.limit(1)):
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Já existe uma máquina cadastrada com o nome '{nome}'."
                ),
            )


def _abastecimento_mesmo_conteudo(
    registro: Abastecimento,
    dados_limpos: dict[str, Any],
) -> bool:
    campos_texto = (
        "maquina_id",
        "produto_id",
        "unidade",
        "operador",
        "observacao",
        "foto_url",
    )

    for campo in campos_texto:
        if campo not in dados_limpos:
            continue

        atual = str(
            getattr(
                registro,
                campo,
                None,
            )
            or ""
        ).strip()

        novo = str(
            dados_limpos.get(
                campo
            )
            or ""
        ).strip()

        if atual != novo:
            return False

    if "quantidade" in dados_limpos:
        try:
            atual = float(
                registro.quantidade
                or 0
            )
            novo = float(
                dados_limpos.get(
                    "quantidade"
                )
                or 0
            )
        except (
            TypeError,
            ValueError,
        ):
            return False

        if abs(atual - novo) > 0.000001:
            return False

    return True


def _validar_criacao_abastecimento(
    dados_limpos: dict[str, Any],
    current_user: User,
):
    status_novo = str(
        dados_limpos.get(
            "status",
            "pendente",
        )
        or "pendente"
    ).lower()

    if (
        status_novo
        != "pendente"
    ):
        raise HTTPException(
            status_code=409,
            detail=(
                "Abastecimentos novos devem "
                "iniciar como pendentes."
            ),
        )

    foto_url = str(
        dados_limpos.get("foto_url")
        or ""
    ).strip()

    if (
        not foto_url
        and not tem_permissao(
            current_user,
            "operacao.abastecimento.sem_foto",
        )
    ):
        raise HTTPException(
            status_code=403,
            detail=(
                "Este usuário precisa informar a foto "
                "do painel do abastecedor."
            ),
        )


def _validar_update_abastecimento(
    registro: Abastecimento,
    dados_limpos: dict[str, Any],
    current_user: User,
    db: Session,
):
    status_atual = str(
        registro.status
        or "pendente"
    ).lower()

    status_novo = str(
        dados_limpos.get(
            "status",
            status_atual,
        )
        or status_atual
    ).lower()

    if (
        status_atual
        in {
            "confirmado",
            "cancelado",
        }
    ):
        protegidos = {
            "maquina_id",
            "produto_id",
            "quantidade",
            "unidade",
        }

        if any(
            campo in dados_limpos
            and dados_limpos[campo]
            != getattr(
                registro,
                campo,
            )
            for campo in protegidos
        ):
            raise HTTPException(
                status_code=409,
                detail=(
                    "Abastecimento já processado "
                    "não pode ter produto, máquina "
                    "ou quantidade alterados."
                ),
            )

    if (
        status_novo
        == status_atual
    ):
        return

    if (
        status_atual
        != "pendente"
    ):
        raise HTTPException(
            status_code=409,
            detail=(
                "O status deste abastecimento "
                "já foi finalizado."
            ),
        )

    if (
        status_novo
        == "cancelado"
    ):
        return

    if (
        status_novo
        != "confirmado"
    ):
        raise HTTPException(
            status_code=409,
            detail=(
                "Transição de status de "
                "abastecimento inválida."
            ),
        )

    exigir_confirmacao_abastecimento(
        current_user
    )

    documento = db.scalar(
        select(
            EstoqueDocumento
        )
        .where(
            EstoqueDocumento.origem_modulo
            == "abastecimento",
            EstoqueDocumento.documento_origem_id
            == registro.id,
            EstoqueDocumento.tipo_movimento
            == "ABASTECIMENTO",
            EstoqueDocumento.status
            == "contabilizado",
        )
        .order_by(
            EstoqueDocumento.data_documento.desc()
        )
        .limit(1)
    )

    if documento is None:
        raise HTTPException(
            status_code=409,
            detail=(
                "A confirmação exige uma "
                "baixa de estoque contabilizada "
                "pelo motor ERP."
            ),
        )

    dados_limpos[
        "numero_mov"
    ] = documento.numero


# Inventário offline: sincroniza apenas conferências, nunca movimentações.
_INV_FIELDS = {"numero","data","data_fechamento","setor_id","setor_nome","criterios","criterios_descricao","itens","total_itens","total_acertos","total_divergencias","resultado","status","responsavel","observacao"}
_INV_ITEM_FIELDS = {"inventario_id","produto_id","codigo","nome","unidade","qtd_sistema","qtd_contada","responsavel","data"}

def _inv_snapshot(db, doc, lock=False):
    stmt=select(InventarioItem).where(InventarioItem.inventario_id==doc.id).order_by(InventarioItem.id)
    if lock:
        stmt=stmt.with_for_update()
    return {"doc":serializar(doc),"items":[serializar(i) for i in db.scalars(stmt).all()]}

def _inv_version(s):
    if s is None:
        return None
    def v(row):
        stamp=row.get("updated_date")
        if isinstance(stamp,str):
            stamp=datetime.fromisoformat(stamp.replace("Z","+00:00"))
        return (row["id"],stamp)
    return (v(s["doc"]),sorted(v(i) for i in s["items"]))

def _inv_fields(model,data,fields):
    return preparar_dados(model,{k:v for k,v in data.items() if k in fields})

def _inv_matches(current,desired):
    if not current or current["doc"]["id"]!=desired["doc"]["id"]:
        return False
    if any(current["doc"].get(k)!=v for k,v in _inv_fields(Inventario,desired["doc"],_INV_FIELDS).items()):
        return False
    by_id={i["id"]:i for i in current["items"]}
    return set(by_id)=={i["id"] for i in desired["items"]} and all(all(by_id[i["id"]].get(k)==v for k,v in _inv_fields(InventarioItem,i,_INV_ITEM_FIELDS).items()) for i in desired["items"])

@router.get("/Inventario/offline/{inventario_id}")
def inventario_offline_obter(inventario_id:str,current_user:User=Depends(get_current_user),db:Session=Depends(get_db)):
    exigir_leitura_entidade(current_user,"Inventario")
    exigir_leitura_entidade(current_user,"InventarioItem")
    doc=db.get(Inventario,inventario_id)
    if doc is None:
        raise HTTPException(404,"Inventário não encontrado.")
    return _inv_snapshot(db,doc)

@router.delete("/Inventario/offline/{inventario_id}")
def inventario_offline_excluir(inventario_id:str,dados:dict[str,Any],current_user:User=Depends(get_current_user),db:Session=Depends(get_db)):
    exigir_mutacao_entidade(current_user,"Inventario")
    exigir_mutacao_entidade(current_user,"InventarioItem")
    doc=db.scalar(select(Inventario).where(Inventario.id==inventario_id).with_for_update())
    if doc is None:
        return {"success":True}
    if doc.status!="aberto":
        raise HTTPException(409,"Somente inventários em aberto podem ser excluídos.")
    current=_inv_snapshot(db,doc,True)
    try:
        version=_inv_version(dados.get("base"))
    except (ValueError,TypeError,KeyError,AttributeError):
        raise HTTPException(422,"Versão de inventário inválida.")
    if version!=_inv_version(current):
        raise HTTPException(409,"Inventário alterado no servidor. Reabra e confira antes de excluir.")
    ids=[doc.id,doc.id+":positivo",doc.id+":negativo"]
    if doc.numero:
        ids.extend([doc.numero,doc.numero+":positivo",doc.numero+":negativo"])
    if db.scalar(select(EstoqueDocumento.id).where(EstoqueDocumento.origem_modulo=="inventario",EstoqueDocumento.documento_origem_id.in_(ids)).limit(1)):
        raise HTTPException(409,"Inventário possui movimentações de estoque vinculadas.")
    if db.scalar(select(InventarioForaEstoque.id).where(InventarioForaEstoque.inventario_id==doc.id).limit(1)):
        raise HTTPException(409,"Inventário possui itens encontrados vinculados. Revise-os antes de excluir.")
    for item in db.scalars(select(InventarioItem).where(InventarioItem.inventario_id==doc.id).with_for_update()).all():
        registrar_auditoria(db,usuario=current_user,acao="excluir",entidade="InventarioItem",registro_id=item.id,antes=serializar(item))
        db.delete(item)
    registrar_auditoria(db,usuario=current_user,acao="excluir",entidade="Inventario",registro_id=doc.id,antes=current["doc"])
    db.delete(doc)
    db.commit()
    return {"success":True}


@router.post("/Inventario/offline/{inventario_id}")
def inventario_offline_salvar(inventario_id:str,dados:dict[str,Any],current_user:User=Depends(get_current_user),db:Session=Depends(get_db)):
    exigir_mutacao_entidade(current_user,"Inventario")
    exigir_mutacao_entidade(current_user,"InventarioItem")
    try:
        desired=dados["desired"]
        payload=desired["doc"]
        itens=desired["items"]
        if payload["id"]!=inventario_id or not isinstance(itens,list) or len(itens)>20000:
            raise ValueError()
        fields=_inv_fields(Inventario,payload,_INV_FIELDS)
        criterios=json.loads(fields.get("criterios") or "{}")
        if not fields.get("setor_id") or criterios.get("setor_id")!=fields["setor_id"] or not criterios.get("deposito_id") or fields.get("status") not in ("aberto","concluido"):
            raise ValueError()
        if len({i["id"] for i in itens})!=len(itens) or len({i["produto_id"] for i in itens})!=len(itens):
            raise ValueError()
        for i in itens:
            if i["inventario_id"]!=inventario_id or not i["id"] or not math.isfinite(float(i["qtd_contada"])) or float(i["qtd_contada"])<0:
                raise ValueError()
        version=_inv_version(dados["base"])
    except (KeyError,TypeError,ValueError,AttributeError,OverflowError):
        raise HTTPException(422,"Dados de inventário offline inválidos.")
    setor=db.scalar(select(Setor).where(Setor.id==fields["setor_id"]).with_for_update())
    if setor is None or db.get(Deposito,criterios["deposito_id"]) is None:
        raise HTTPException(409,"Setor ou depósito não existe mais.")
    doc=db.scalar(select(Inventario).where(Inventario.id==inventario_id).with_for_update())
    current=_inv_snapshot(db,doc,True) if doc else None
    if _inv_matches(current,desired):
        return current
    if _inv_version(current)!=version:
        raise HTTPException(409,"Inventário alterado em outro aparelho. Contagem local preservada.")
    if doc is not None:
        if doc.status=="concluido" or doc.setor_id!=fields["setor_id"] or doc.numero!=fields.get("numero") or json.loads(doc.criterios or "{}").get("deposito_id")!=criterios["deposito_id"]:
            raise HTTPException(409,"Inventário concluído ou escopo alterado.")
    else:
        for aberto in db.scalars(select(Inventario).where(Inventario.setor_id==fields["setor_id"],Inventario.status=="aberto")).all():
            try:
                if json.loads(aberto.criterios or "{}").get("deposito_id")==criterios["deposito_id"]:
                    raise HTTPException(409,"Já existe inventário aberto neste depósito. Contagem local preservada.")
            except (ValueError,AttributeError):
                continue
    by_id={i["id"]:i for i in current["items"]} if current else {}
    if not set(by_id).issubset({i["id"] for i in itens}):
        raise HTTPException(409,"Não é permitido apagar contagens ao sincronizar.")
    before=serializar(doc) if doc else None
    if doc is None:
        doc=Inventario(id=inventario_id,created_by_id=current_user.id,**fields)
        db.add(doc)
    else:
        for k,v in fields.items():
            setattr(doc,k,v)
    db.flush()
    for i in itens:
        item=db.get(InventarioItem,i["id"])
        values=_inv_fields(InventarioItem,i,_INV_ITEM_FIELDS)
        if db.get(Produto,values["produto_id"]) is None:
            raise HTTPException(409,"Produto removido do cadastro. Contagem preservada.")
        if item is not None and (item.inventario_id!=inventario_id or item.produto_id!=values["produto_id"]):
            raise HTTPException(409,"Identificador de contagem em conflito.")
        if item is None:
            item=InventarioItem(id=i["id"],created_by_id=current_user.id,**values)
            db.add(item)
            db.flush()
            registrar_auditoria(db,usuario=current_user,acao="criar",entidade="InventarioItem",registro_id=item.id,depois=serializar(item))
        elif any(getattr(item,k)!=v for k,v in values.items()):
            old=serializar(item)
            for k,v in values.items():
                setattr(item,k,v)
            db.flush()
            registrar_auditoria(db,usuario=current_user,acao="atualizar",entidade="InventarioItem",registro_id=item.id,antes=old,depois=serializar(item))
    db.flush()
    registrar_auditoria(db,usuario=current_user,acao="atualizar" if before else "criar",entidade="Inventario",registro_id=doc.id,antes=before,depois=serializar(doc))
    db.commit()
    db.refresh(doc)
    return _inv_snapshot(db,doc)


@router.get("/{entidade}")
def listar(
    entidade: str,
    sort: str | None = Query(
        default=None
    ),
    limit: int | None = Query(
        default=None,
        ge=1,
    ),
    current_user: User = Depends(
        get_current_user
    ),
    db: Session = Depends(get_db),
):
    model = obter_modelo(
        entidade
    )

    exigir_leitura_entidade(
        current_user,
        entidade,
    )

    stmt = select(model)

    stmt = aplicar_escopo_mobile(
        stmt,
        model,
        entidade,
        current_user,
    )

    stmt = aplicar_ordenacao(
        stmt,
        model,
        sort,
    )

    if limit is not None:
        stmt = stmt.limit(
            limit
        )

    registros = db.scalars(
        stmt
    ).all()

    return [
        serializar(registro)
        for registro in registros
    ]


@router.post("/{entidade}/filter")
def filtrar(
    entidade: str,
    filtros: dict[str, Any],
    sort: str | None = Query(
        default=None
    ),
    limit: int | None = Query(
        default=None,
        ge=1,
    ),
    current_user: User = Depends(
        get_current_user
    ),
    db: Session = Depends(get_db),
):
    model = obter_modelo(
        entidade
    )

    exigir_leitura_entidade(
        current_user,
        entidade,
    )

    stmt = select(model)

    for (
        campo,
        valor,
    ) in filtros.items():
        coluna = getattr(
            model,
            campo,
            None,
        )

        if coluna is None:
            continue

        stmt = stmt.where(
            coluna == valor
        )

    stmt = aplicar_escopo_mobile(
        stmt,
        model,
        entidade,
        current_user,
    )

    stmt = aplicar_ordenacao(
        stmt,
        model,
        sort,
    )

    if limit is not None:
        stmt = stmt.limit(
            limit
        )

    registros = db.scalars(
        stmt
    ).all()

    return [
        serializar(registro)
        for registro in registros
    ]


@router.get(
    "/{entidade}/{registro_id}"
)
def obter(
    entidade: str,
    registro_id: str,
    current_user: User = Depends(
        get_current_user
    ),
    db: Session = Depends(get_db),
):
    model = obter_modelo(
        entidade
    )

    exigir_leitura_entidade(
        current_user,
        entidade,
    )

    stmt = select(model).where(
        model.id == registro_id
    )

    stmt = aplicar_escopo_mobile(
        stmt,
        model,
        entidade,
        current_user,
    )

    registro = db.scalar(
        stmt
    )

    if registro is None:
        raise HTTPException(
            status_code=404,
            detail=(
                "Registro não encontrado."
            ),
        )

    return serializar(
        registro
    )


@router.post("/{entidade}")
def criar(
    entidade: str,
    dados: dict[str, Any],
    current_user: User = Depends(
        get_current_user
    ),
    db: Session = Depends(get_db),
):
    validar_mutacao(
        entidade
    )

    model = obter_modelo(
        entidade
    )

    cadastro_rapido = _cadastro_rapido_pesagem_permitido(
        current_user, entidade, dados, criacao=True,
    )
    if not cadastro_rapido:
        exigir_mutacao_entidade(
            current_user,
            entidade,
        )

    dados_limpos = preparar_dados(
        model,
        dados,
    )

    if (
        entidade
        == "Abastecimento"
    ):
        _validar_criacao_abastecimento(
            dados_limpos,
            current_user,
        )

        abastecimento_id = str(
            dados_limpos.get(
                "id"
            )
            or ""
        ).strip()

        if abastecimento_id:
            existente = db.get(
                Abastecimento,
                abastecimento_id,
            )

            if existente is not None:
                if _abastecimento_mesmo_conteudo(
                    existente,
                    dados_limpos,
                ):
                    return serializar(
                        existente
                    )

                raise HTTPException(
                    status_code=409,
                    detail=(
                        "Já existe um abastecimento "
                        "com este identificador e "
                        "dados diferentes."
                    ),
                )

    if entidade == "Maquina":
        _validar_maquina_sem_deposito(
            dados_limpos
        )
        _validar_duplicidade_maquina(
            db,
            dados_limpos,
        )

    if entidade == "Lavoura":
        _validar_duplicidade_lavoura(
            db,
            dados_limpos,
        )
        dados_limpos["numero"] = (
            _proximo_numero_lavoura(db)
        )

    if cadastro_rapido:
        _validar_duplicidade_cadastro_rapido(db, entidade, dados_limpos)

    registro = model(
        **dados_limpos
    )

    db.add(registro)
    db.flush()

    registrar_auditoria(
        db,
        usuario=current_user,
        acao="criar",
        entidade=entidade,
        registro_id=registro.id,
        depois=serializar(registro),
    )

    db.commit()
    db.refresh(registro)

    return serializar(
        registro
    )


@router.patch(
    "/{entidade}/{registro_id}"
)
def atualizar(
    entidade: str,
    registro_id: str,
    dados: dict[str, Any],
    current_user: User = Depends(
        get_current_user
    ),
    db: Session = Depends(get_db),
):
    validar_mutacao(
        entidade
    )

    model = obter_modelo(
        entidade
    )

    cadastro_rapido = _cadastro_rapido_pesagem_permitido(
        current_user, entidade, dados, criacao=False,
    )
    if not cadastro_rapido:
        exigir_mutacao_entidade(
            current_user,
            entidade,
        )

    registro = db.get(
        model,
        registro_id,
    )

    if registro is None:
        raise HTTPException(
            status_code=404,
            detail=(
                "Registro não encontrado."
            ),
        )

    dados_limpos = preparar_dados(
        model,
        dados,
    )

    custo_produto_novo = None

    if (
        entidade == "Produto"
        and "custo_unitario"
        in dados_limpos
    ):
        custo_produto_novo = (
            dados_limpos.pop(
                "custo_unitario"
            )
        )

    if (
        entidade
        == "Abastecimento"
    ):
        _validar_update_abastecimento(
            registro,
            dados_limpos,
            current_user,
            db,
        )

    if entidade == "Maquina":
        _validar_maquina_sem_deposito(
            dados_limpos
        )
        _validar_duplicidade_maquina(
            db,
            dados_limpos,
            registro_id=registro_id,
        )

    if entidade == "Lavoura":
        dados_limpos.pop(
            "numero",
            None,
        )
        _validar_duplicidade_lavoura(
            db,
            dados_limpos,
            registro_id=registro_id,
        )

    antes = serializar(
        registro
    )

    for (
        campo,
        valor,
    ) in dados_limpos.items():
        if campo == "id":
            continue

        setattr(
            registro,
            campo,
            valor,
        )

    if custo_produto_novo is not None:
        try:
            reavaliar_custo_produto(
                db,
                produto_id=registro.id,
                novo_custo=custo_produto_novo,
            )
        except EstoqueErro as erro:
            raise HTTPException(
                status_code=400,
                detail=str(erro),
            ) from erro

    db.flush()

    registrar_auditoria(
        db,
        usuario=current_user,
        acao="atualizar",
        entidade=entidade,
        registro_id=registro.id,
        antes=antes,
        depois=serializar(registro),
    )

    db.commit()
    db.refresh(registro)

    return serializar(
        registro
    )


@router.delete(
    "/{entidade}/{registro_id}"
)
def excluir(
    entidade: str,
    registro_id: str,
    current_user: User = Depends(
        get_current_user
    ),
    db: Session = Depends(get_db),
):
    validar_mutacao(
        entidade
    )

    model = obter_modelo(
        entidade
    )

    exigir_mutacao_entidade(
        current_user,
        entidade,
    )

    campos_saldo = {
        "Produto": (
            EstoqueSaldo.produto_id
        ),
        "Deposito": (
            EstoqueSaldo.deposito_id
        ),
        "Gaveta": (
            EstoqueSaldo.gaveta_id
        ),
    }

    campo_saldo = (
        campos_saldo.get(
            entidade
        )
    )

    if (
        campo_saldo
        is not None
    ):
        saldo_vinculado = db.scalar(
            select(
                EstoqueSaldo.id
            )
            .where(
                campo_saldo
                == registro_id
            )
            .limit(1)
        )

        if saldo_vinculado:
            raise HTTPException(
                status_code=409,
                detail=(
                    "Não é possível excluir "
                    "este cadastro porque "
                    "existem posições de "
                    "estoque ERP vinculadas."
                ),
            )

    registro = db.get(
        model,
        registro_id,
    )

    if registro is None:
        raise HTTPException(
            status_code=404,
            detail=(
                "Registro não encontrado."
            ),
        )

    antes = serializar(
        registro
    )

    registrar_auditoria(
        db,
        usuario=current_user,
        acao="excluir",
        entidade=entidade,
        registro_id=registro.id,
        antes=antes,
    )

    db.delete(registro)
    db.commit()

    return {
        "success": True
    }


@router.post(
    "/{entidade}/bulk-update"
)
def atualizar_em_lote(
    entidade: str,
    registros: list[
        dict[str, Any]
    ],
    current_user: User = Depends(
        get_current_user
    ),
    db: Session = Depends(get_db),
):
    validar_mutacao(
        entidade
    )

    model = obter_modelo(
        entidade
    )

    exigir_mutacao_entidade(
        current_user,
        entidade,
    )

    atualizados = []
    ids_alterados = []

    for dados in registros:
        registro_id = (
            dados.get("id")
        )

        if not registro_id:
            continue

        registro = db.get(
            model,
            registro_id,
        )

        if registro is None:
            continue

        dados_limpos = preparar_dados(
            model,
            dados,
        )

        if (
            entidade
            == "Abastecimento"
        ):
            _validar_update_abastecimento(
                registro,
                dados_limpos,
                current_user,
                db,
            )

        if entidade == "Maquina":
            _validar_maquina_sem_deposito(
                dados_limpos
            )

        for (
            campo,
            valor,
        ) in dados_limpos.items():
            if campo == "id":
                continue

            setattr(
                registro,
                campo,
                valor,
            )

        atualizados.append(
            registro
        )
        ids_alterados.append(
            registro.id
        )

    if ids_alterados:
        registrar_auditoria(
            db,
            usuario=current_user,
            acao="atualizar_lote",
            entidade=entidade,
            detalhe=(
                f"{len(ids_alterados)} "
                "registro(s) atualizado(s)."
            ),
            depois={
                "ids": ids_alterados,
            },
        )

    db.commit()

    for registro in atualizados:
        db.refresh(
            registro
        )

    return [
        serializar(registro)
        for registro
        in atualizados
    ]
