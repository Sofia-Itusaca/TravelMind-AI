"""Usuarios, sesiones, viajes, planes y cuota diaria."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0001"
down_revision = None
S = "trip"
TS = sa.DateTime(timezone=True)


def fk(table: str, **kw) -> sa.Column:
    name = kw.pop("name", "user_id")
    return sa.Column(name, sa.Uuid, sa.ForeignKey(f"{S}.{table}.id", ondelete="CASCADE"), nullable=False, **kw)


def text(name: str, **kw) -> sa.Column:
    return sa.Column(name, sa.Text, nullable=kw.pop("nullable", False), **kw)


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Uuid, primary_key=True),
        text("email", unique=True),
        text("name"),
        text("password_hash"),
        sa.Column("created_at", TS, nullable=False),
        sa.CheckConstraint("email = lower(email)", name="ck_users_email_lower"),
        schema=S,
    )
    op.create_table(
        "sessions",
        sa.Column("token_hash", sa.LargeBinary, primary_key=True),
        fk("users"),
        sa.Column("expires_at", TS, nullable=False),
        schema=S,
    )
    op.create_index("ix_sessions_expires", "sessions", ["expires_at"], schema=S)
    op.create_table(
        "daily_usage",
        fk("users", primary_key=True),
        sa.Column("day", sa.Date, primary_key=True),
        sa.Column("count", sa.Integer, nullable=False),
        schema=S,
    )
    op.create_table(
        "trips",
        sa.Column("id", sa.Uuid, primary_key=True),
        fk("users"),
        text("origin_slug"),
        text("origin_name"),
        text("destination_slug"),
        text("destination_name"),
        sa.Column("start_date", sa.Date, nullable=False),
        sa.Column("end_date", sa.Date, nullable=False),
        sa.Column("budget_pen", sa.Numeric(10, 2), nullable=False),
        sa.Column("travelers", sa.SmallInteger, nullable=False),
        text("style"),
        sa.Column("interests", JSONB, nullable=False),
        text("note"),
        text("status"),
        sa.Column("attempts", sa.SmallInteger, nullable=False),
        sa.Column("execution_id", sa.Uuid, nullable=False),
        text("error_code", nullable=True),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("updated_at", TS, nullable=False),
        sa.CheckConstraint("end_date - start_date BETWEEN 0 AND 13", name="ck_trips_dates"),
        sa.CheckConstraint("travelers BETWEEN 1 AND 10", name="ck_trips_travelers"),
        sa.CheckConstraint("budget_pen BETWEEN 50 AND 200000", name="ck_trips_budget"),
        sa.CheckConstraint("origin_slug <> destination_slug", name="ck_trips_places"),
        sa.CheckConstraint(
            "status IN ('EN_PROCESO','COMPLETADO','COMPLETADO_CON_ADVERTENCIAS','FALLIDO')", name="ck_trips_status"
        ),
        schema=S,
    )
    op.create_index("ix_trips_history", "trips", ["user_id", sa.text("created_at DESC")], schema=S)
    op.create_index(
        "ix_trips_running", "trips", ["updated_at"], schema=S, postgresql_where=sa.text("status = 'EN_PROCESO'")
    )
    op.create_table(
        "trip_plans",
        fk("trips", name="trip_id", primary_key=True),
        sa.Column("content", JSONB, nullable=False),
        sa.Column("estimated_total_pen", sa.Numeric(12, 2), nullable=False),
        text("budget_status"),
        text("weather_coverage", nullable=True),
        sa.Column("simulated", sa.Boolean, nullable=False),
        sa.Column("schema_version", sa.SmallInteger, nullable=False),
        sa.Column("created_at", TS, nullable=False),
        schema=S,
    )


def downgrade() -> None:
    for table in ("trip_plans", "trips", "daily_usage", "sessions", "users"):
        op.drop_table(table, schema=S)
