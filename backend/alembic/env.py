from alembic import context
from sqlalchemy import create_engine, pool

from release_manager.config import load_database_url

# Importing from the package runs models/__init__, registering every table on the metadata.
from release_manager.models import Base

config = context.config
target_metadata = Base.metadata


def _url() -> str:
    # An explicit URL (tests, tooling) wins; otherwise DATABASE_URL alone (no SECRET_KEY needed).
    return config.get_main_option("sqlalchemy.url") or load_database_url()


def run_migrations_offline() -> None:
    context.configure(url=_url(), target_metadata=target_metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    engine = create_engine(_url(), poolclass=pool.NullPool, hide_parameters=True)
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
