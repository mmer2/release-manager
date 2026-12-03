import os

if __name__ == "__main__":
    migration_url = os.environ.get("MIGRATION_DATABASE_URL")
    if not migration_url:
        raise SystemExit("MIGRATION_DATABASE_URL is missing")

    os.environ["DATABASE_URL"] = migration_url
    print("Starting Release Manager migrations", flush=True)
    os.execvp("release-manager", ["release-manager", "migrate"])
