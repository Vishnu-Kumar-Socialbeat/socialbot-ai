-- One-time cluster bootstrap. Run as a superuser (local Docker / CI). In Cloud SQL, Terraform creates the
-- roles and the database, and an admin runs the extension statements.
-- psql variables: owner_password, app_password, dbname
\set ON_ERROR_STOP on

SELECT 'CREATE ROLE socialbot_owner LOGIN PASSWORD ' || quote_literal(:'owner_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'socialbot_owner') \gexec
SELECT 'CREATE ROLE socialbot_app LOGIN NOBYPASSRLS PASSWORD ' || quote_literal(:'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'socialbot_app') \gexec
SELECT 'CREATE ROLE socialbot_admin_ro NOLOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'socialbot_admin_ro') \gexec

SELECT format('CREATE DATABASE %I OWNER socialbot_owner', :'dbname')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'dbname') \gexec

\connect :dbname
CREATE EXTENSION IF NOT EXISTS vector;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO socialbot_owner;
GRANT USAGE ON SCHEMA public TO socialbot_app, socialbot_admin_ro;
