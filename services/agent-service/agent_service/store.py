"""Registro de ejecuciones en el esquema `agent`."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import BigInteger, DateTime, ForeignKey, Index, Integer, Text, Uuid, func, select
from sqlalchemy.dialects.postgresql import JSONB, insert
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from agent_service.harness.core import ExecutionContext

SCHEMA = "agent"


class Base(DeclarativeBase):
    pass


class Execution(Base):
    __tablename__ = "executions"
    __table_args__ = (Index("ix_executions_started", "started_at"), {"schema": SCHEMA})
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    trace_id: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    provider: Mapped[str] = mapped_column(Text)
    model: Mapped[str] = mapped_column(Text)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    error_code: Mapped[str | None] = mapped_column(Text)
    result: Mapped[dict | None] = mapped_column(JSONB)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ExecutionStep(Base):
    __tablename__ = "execution_steps"
    __table_args__ = (Index("ix_steps_execution", "execution_id", "started_at"), {"schema": SCHEMA})
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    execution_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.executions.id", ondelete="CASCADE"))
    agent: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    error_code: Mapped[str | None] = mapped_column(Text)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    duration_ms: Mapped[int] = mapped_column(Integer)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ExecutionStore:
    def __init__(self, engine: AsyncEngine):
        self.session = async_sessionmaker(engine, expire_on_commit=False)

    async def ping(self) -> None:
        async with self.session() as s:
            await s.execute(select(1))

    async def begin(self, execution_id: UUID, trace_id: str, provider: str, model: str) -> Execution | None:
        """Registra la ejecución. Si ya existía, la devuelve sin crear otra."""
        async with self.session.begin() as s:
            values = dict(
                id=execution_id, trace_id=trace_id, status="EN_PROCESO", provider=provider, model=model,
                input_tokens=0, output_tokens=0, started_at=datetime.now(UTC),
            )  # fmt: skip
            created = await s.scalar(insert(Execution).values(values).on_conflict_do_nothing().returning(Execution.id))
            return None if created else await s.get(Execution, execution_id)

    async def finish(self, ctx: ExecutionContext, result: dict | None, error: str | None) -> None:
        execution_id = UUID(ctx.execution_id)
        async with self.session.begin() as s:
            row = await s.get_one(Execution, execution_id)
            row.status = "FALLIDO" if error else "COMPLETADO"
            row.error_code, row.result, row.finished_at = error, result, datetime.now(UTC)
            row.input_tokens, row.output_tokens = ctx.tracker.input_tokens, ctx.tracker.output_tokens
            s.add_all([ExecutionStep(execution_id=execution_id, **vars(step)) for step in ctx.tracer.steps])

    async def tokens_today(self, since: datetime) -> int:
        total = func.coalesce(func.sum(Execution.input_tokens + Execution.output_tokens), 0)
        async with self.session() as s:
            return await s.scalar(select(total).where(Execution.started_at >= since))

    async def get(self, execution_id: UUID) -> tuple[Execution, list[ExecutionStep]] | None:
        async with self.session() as s:
            row = await s.get(Execution, execution_id)
            if not row:
                return None
            query = select(ExecutionStep).where(ExecutionStep.execution_id == execution_id)
            return row, list(await s.scalars(query.order_by(ExecutionStep.started_at, ExecutionStep.id)))
