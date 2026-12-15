from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Date, DateTime, ForeignKey, Integer, LargeBinary, Numeric, SmallInteger, Text, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

SCHEMA = "trip"
TS = DateTime(timezone=True)

EN_PROCESO = "EN_PROCESO"
COMPLETADO = "COMPLETADO"
CON_ADVERTENCIAS = "COMPLETADO_CON_ADVERTENCIAS"
FALLIDO = "FALLIDO"


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    __table_args__ = {"schema": SCHEMA}
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    email: Mapped[str] = mapped_column(Text, unique=True)
    name: Mapped[str] = mapped_column(Text)
    password_hash: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(TS)


class Session(Base):
    __tablename__ = "sessions"
    __table_args__ = {"schema": SCHEMA}
    token_hash: Mapped[bytes] = mapped_column(LargeBinary, primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(TS)


class DailyUsage(Base):
    __tablename__ = "daily_usage"
    __table_args__ = {"schema": SCHEMA}
    user_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    count: Mapped[int] = mapped_column(Integer)


class Trip(Base):
    __tablename__ = "trips"
    __table_args__ = {"schema": SCHEMA}
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    origin_slug: Mapped[str] = mapped_column(Text)
    origin_name: Mapped[str] = mapped_column(Text)
    destination_slug: Mapped[str] = mapped_column(Text)
    destination_name: Mapped[str] = mapped_column(Text)
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date] = mapped_column(Date)
    budget_pen: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    travelers: Mapped[int] = mapped_column(SmallInteger)
    style: Mapped[str] = mapped_column(Text)
    interests: Mapped[list] = mapped_column(JSONB)
    note: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(SmallInteger)
    execution_id: Mapped[UUID] = mapped_column(Uuid)
    error_code: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(TS)
    updated_at: Mapped[datetime] = mapped_column(TS)


class TripPlan(Base):
    __tablename__ = "trip_plans"
    __table_args__ = {"schema": SCHEMA}
    trip_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.trips.id", ondelete="CASCADE"), primary_key=True)
    content: Mapped[dict] = mapped_column(JSONB)
    estimated_total_pen: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    budget_status: Mapped[str] = mapped_column(Text)
    weather_coverage: Mapped[str | None] = mapped_column(Text)
    simulated: Mapped[bool]
    schema_version: Mapped[int] = mapped_column(SmallInteger)
    created_at: Mapped[datetime] = mapped_column(TS)
