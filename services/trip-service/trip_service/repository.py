from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from trip_service.models import (
    COMPLETADO,
    CON_ADVERTENCIAS,
    EN_PROCESO,
    FALLIDO,
    DailyUsage,
    Session,
    Trip,
    TripPlan,
    User,
)


def now() -> datetime:
    return datetime.now(UTC)


class Repository:
    def __init__(self, engine: AsyncEngine):
        self.db = async_sessionmaker(engine, expire_on_commit=False)

    async def ping(self) -> None:
        async with self.db() as s:
            await s.execute(select(1))

    # --- Cuentas ---

    async def create_user(self, email: str, name: str, password_hash: str) -> User | None:
        """None si el correo ya está registrado."""
        user = dict(id=uuid4(), email=email, name=name, password_hash=password_hash, created_at=now())
        async with self.db.begin() as s:
            created = await s.scalar(insert(User).values(user).on_conflict_do_nothing().returning(User.id))
        return User(**user) if created else None

    async def user_by_email(self, email: str) -> User | None:
        async with self.db() as s:
            return await s.scalar(select(User).where(User.email == email))

    async def add_session(self, token_hash: bytes, user_id: UUID, expires_at: datetime) -> None:
        async with self.db.begin() as s:
            await s.execute(delete(Session).where(Session.expires_at < now()))
            s.add(Session(token_hash=token_hash, user_id=user_id, expires_at=expires_at))

    async def user_by_session(self, token_hash: bytes) -> User | None:
        query = select(User).join(Session, Session.user_id == User.id)
        async with self.db() as s:
            return await s.scalar(query.where(Session.token_hash == token_hash, Session.expires_at > now()))

    async def drop_session(self, token_hash: bytes) -> None:
        async with self.db.begin() as s:
            await s.execute(delete(Session).where(Session.token_hash == token_hash))

    # --- Viajes ---

    @staticmethod
    async def _consume_quota(s, user_id: UUID, day: date, limit: int) -> bool:
        """Incremento atómico: dos solicitudes simultáneas no pueden superar el límite (RN-15)."""
        stmt = insert(DailyUsage).values(user_id=user_id, day=day, count=1)
        stmt = stmt.on_conflict_do_update(
            index_elements=["user_id", "day"],
            set_={"count": DailyUsage.count + 1},
            where=DailyUsage.count < limit,
        )
        return await s.scalar(stmt.returning(DailyUsage.count)) is not None

    async def create_trip(self, user_id: UUID, fields: dict, day: date, limit: int) -> Trip | None:
        """None si se agotó la cuota diaria."""
        async with self.db.begin() as s:
            if not await self._consume_quota(s, user_id, day, limit):
                return None
            ts = now()
            trip = Trip(
                id=uuid4(), user_id=user_id, status=EN_PROCESO, attempts=1, execution_id=uuid4(),
                created_at=ts, updated_at=ts, **fields,
            )  # fmt: skip
            s.add(trip)
            return trip

    async def get_trip(self, user_id: UUID, trip_id: UUID) -> tuple[Trip, TripPlan | None] | None:
        query = select(Trip, TripPlan).outerjoin(TripPlan, TripPlan.trip_id == Trip.id)
        async with self.db() as s:
            row = (await s.execute(query.where(Trip.id == trip_id, Trip.user_id == user_id))).first()
            return (row[0], row[1]) if row else None

    async def list_trips(self, user_id: UUID, page: int, size: int) -> tuple[list, int]:
        columns = (Trip, TripPlan.estimated_total_pen, TripPlan.budget_status, TripPlan.simulated)
        query = select(*columns).outerjoin(TripPlan, TripPlan.trip_id == Trip.id).where(Trip.user_id == user_id)
        query = query.order_by(Trip.created_at.desc(), Trip.id).limit(size).offset((page - 1) * size)
        async with self.db() as s:
            total = await s.scalar(select(func.count()).select_from(Trip).where(Trip.user_id == user_id))
            return list((await s.execute(query)).all()), total

    async def restart_trip(self, user_id: UUID, trip_id: UUID, day: date, limit: int) -> Trip | str:
        """Devuelve el viaje, o NOT_FOUND, NOT_FAILED, QUOTA."""
        async with self.db.begin() as s:
            query = select(Trip).where(Trip.id == trip_id, Trip.user_id == user_id).with_for_update()
            trip = await s.scalar(query)
            if not trip:
                return "NOT_FOUND"
            if trip.status != FALLIDO:
                return "NOT_FAILED"
            if not await self._consume_quota(s, user_id, day, limit):
                return "QUOTA"
            trip.status, trip.error_code, trip.execution_id = EN_PROCESO, None, uuid4()
            trip.attempts, trip.updated_at = trip.attempts + 1, now()
            return trip

    async def _close(self, s, trip_id: UUID, execution_id: UUID, status: str, error: str | None) -> bool:
        """Solo cierra el intento vigente; un resultado atrasado se descarta."""
        stmt = update(Trip).where(
            Trip.id == trip_id, Trip.execution_id == execution_id, Trip.status == EN_PROCESO
        )  # fmt: skip
        values = dict(status=status, error_code=error, updated_at=now())
        return await s.scalar(stmt.values(**values).returning(Trip.id)) is not None

    async def complete(self, trip_id: UUID, execution_id: UUID, plan: dict) -> bool:
        status = CON_ADVERTENCIAS if plan["warnings"] else COMPLETADO
        async with self.db.begin() as s:
            if not await self._close(s, trip_id, execution_id, status, None):
                return False
            weather = plan["weather"]
            s.add(
                TripPlan(
                    trip_id=trip_id, content=plan, estimated_total_pen=Decimal(plan["budget"]["total"]),
                    budget_status=plan["budget"]["status"], weather_coverage=weather and weather["coverage"],
                    simulated=plan["ai"]["simulated"], schema_version=plan["schema_version"], created_at=now(),
                )
            )  # fmt: skip
            return True

    async def fail(self, trip_id: UUID, execution_id: UUID, code: str) -> bool:
        async with self.db.begin() as s:
            return await self._close(s, trip_id, execution_id, FALLIDO, code)

    async def fail_stale(self, older_than: timedelta) -> int:
        stmt = update(Trip).where(Trip.status == EN_PROCESO, Trip.updated_at < now() - older_than)
        async with self.db.begin() as s:
            stmt = stmt.values(status=FALLIDO, error_code="INTERRUPTED", updated_at=now()).returning(Trip.id)
            return len((await s.scalars(stmt)).all())
