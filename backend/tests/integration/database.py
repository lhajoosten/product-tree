"""Database for direct SQL and HTTPX transports that skip ASGI startup."""

from app.platform.config import settings
from app.platform.database import create_database_engine, session_factory
from app.platform.http.database import Database

engine = create_database_engine(settings)
database = Database(engine, session_factory(engine))
