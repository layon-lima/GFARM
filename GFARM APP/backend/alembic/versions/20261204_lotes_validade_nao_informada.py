"""Permite lote com validade desconhecida, sem alterar dados existentes."""
from alembic import op
import sqlalchemy as sa

revision = "lote_sem_validade_20261204"
down_revision = "informes_lavoura_20261113"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("lotes", "data_validade", existing_type=sa.Date(), nullable=True)


def downgrade() -> None:
    # Não inventar datas nem apagar lotes para reverter uma versão.
    conn = op.get_bind()
    if conn.execute(sa.text("SELECT 1 FROM lotes WHERE data_validade IS NULL LIMIT 1")).first():
        raise RuntimeError("Existem lotes sem validade; informe as datas reais antes de reverter.")
    op.alter_column("lotes", "data_validade", existing_type=sa.Date(), nullable=False)
