"""Ejecuciones y pasos."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0001"
down_revision = None
S = "agent"
TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "executions",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("trace_id", sa.Text, nullable=False),
        sa.Column("status", sa.Text, nullable=False),
        sa.Column("provider", sa.Text, nullable=False),
        sa.Column("model", sa.Text, nullable=False),
        sa.Column("input_tokens", sa.Integer, nullable=False),
        sa.Column("output_tokens", sa.Integer, nullable=False),
        sa.Column("error_code", sa.Text),
        sa.Column("result", JSONB),
        sa.Column("started_at", TS, nullable=False),
        sa.Column("finished_at", TS),
        sa.CheckConstraint("status IN ('EN_PROCESO','COMPLETADO','FALLIDO')", name="ck_executions_status"),
        schema=S,
    )
    op.create_index("ix_executions_started", "executions", ["started_at"], schema=S)
    op.create_table(
        "execution_steps",
        sa.Column("id", sa.BigInteger, sa.Identity(), primary_key=True),
        sa.Column("execution_id", sa.Uuid, sa.ForeignKey(f"{S}.executions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("agent", sa.Text, nullable=False),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("status", sa.Text, nullable=False),
        sa.Column("error_code", sa.Text),
        sa.Column("input_tokens", sa.Integer, nullable=False),
        sa.Column("output_tokens", sa.Integer, nullable=False),
        sa.Column("duration_ms", sa.Integer, nullable=False),
        sa.Column("started_at", TS, nullable=False),
        schema=S,
    )
    op.create_index("ix_steps_execution", "execution_steps", ["execution_id", "started_at"], schema=S)


def downgrade() -> None:
    op.drop_table("execution_steps", schema=S)
    op.drop_table("executions", schema=S)
