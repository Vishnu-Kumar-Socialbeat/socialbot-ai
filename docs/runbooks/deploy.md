# Deploy, first-time setup and rollback

**Status: written, not yet rehearsed.** Nothing has been applied to any Google Cloud project. Rehearse every
section on staging before relying on it, and record the date here.

Production deploys and enabling live payments need the owner's written approval (CLAUDE.md).

## 1. One-time setup per environment

You need: a GCP project with billing, the three domains (app, api, widget), an on-call email, and the
`gcloud` and `terraform` (≥ 1.11) CLIs signed in as a project owner.

1. Create the Terraform state bucket (versioned, private):
   `gcloud storage buckets create gs://<state-bucket> --location=asia-south1 --uniform-bucket-level-access --public-access-prevention`
   then `gcloud storage buckets update gs://<state-bucket> --versioning`.
   Only platform owners get access: it holds the Redis AUTH string.
2. `cd infra/terraform/envs/staging`, copy `terraform.tfvars.example` to `terraform.tfvars` and
   `backend.hcl.example` to `backend.hcl`, fill in every `REPLACE` value.
3. `terraform init -backend-config=backend.hcl`, then `terraform plan` and read the plan. Apply only with approval
   for that environment: `terraform apply`.
4. Point DNS A records for the three domains at `terraform output load_balancer_ip`. The managed certificate
   turns active after DNS resolves (can take up to an hour or more).
5. In GitHub, create the environment (`staging` or `production`). For production, add required reviewers. Add the
   environment variables listed at the top of `.github/workflows/deploy.yml` from `terraform output`.
6. Add third-party secret versions for features you will turn on (`terraform output operator_secrets`), e.g.
   `printf %s "$VALUE" | gcloud secrets versions add staging-smtp-password --data-file=-`. SMTP is needed for sign-up
   email; set `smtp_auth = false` only if your relay needs no login.
7. Run the deploy workflow once (Actions → Deploy → staging). It pushes images and updates the jobs; the first
   run's release step will fail until step 8 is done, which is expected.
8. Create roles and the database: `gcloud run jobs execute socialbot-staging-db-bootstrap --region asia-south1 --wait`.
   The job uses Cloud SQL's `postgres` user, which may create the `vector` extension.
9. Run the deploy workflow again. It runs the release job (migrations + plan catalogue) and rolls out all services.
10. Make the first platform admin (they sign up and verify their email first):
    `gcloud run jobs execute socialbot-staging-migrate --region asia-south1 --wait --args=scripts/platform-role.ts,<email>,platform_admin`
    (the job's command is `tsx` and `--args` replaces only its arguments; confirm with `gcloud run jobs execute --help`).

## 2. Routine deploy

Actions → Deploy → choose the environment → Run. The workflow builds images tagged with the commit SHA, runs the
release job, deploys API, worker, web and widget, then checks `/v1/health/ready`, the web home page and
`/loader.js`. Production waits for an environment reviewer.

Every migration must work with the release that is still running (add columns and tables first, remove later),
because migrations run before the new code is live.

## 3. Rollback

Code only (no migration involved):

- Services: `gcloud run services update-traffic socialbot-<env>-api --region asia-south1 --to-revisions=<previous-revision>=100`
  (same for `-web` and `-widget`). List revisions with `gcloud run revisions list --service socialbot-<env>-api --region asia-south1`.
- Worker: redeploy the previous image tag:
  `gcloud run worker-pools deploy socialbot-<env>-worker --region asia-south1 --container worker --image <registry>/worker:<previous-sha>`.
- Or re-run the deploy workflow from the previous commit.

With a migration: migrations are forward-only. Roll the code back only if the old code works with the new schema
(the rule in section 2 makes this the normal case). If data was damaged, restore (section 4).

## 4. Database restore

- Point-in-time recovery clones to a **new** instance; it never overwrites the running one:
  `gcloud sql instances clone socialbot-<env> socialbot-<env>-restore-<date> --point-in-time '<RFC3339 UTC time>'`.
- Check the clone, then either copy the needed rows back or switch the `database-url` and
  `migration-database-url` secrets to the clone's private IP (add new versions) and redeploy.
- Backups are kept for the configured count of days; point-in-time logs for `sql_pitr_days` (7 by default).

The backup/restore rehearsal and its timings are part of M5d.

## 5. Rotating database passwords

Increase `db_password_version` in the environment's `main.tf` (module argument), `terraform apply`, run the
db-bootstrap job (it sets the new passwords), then run the deploy workflow so new revisions read the new secret
versions. There is a short window where running instances hold the old password for new connections, so do this
in a quiet hour.

## Known unknowns (check on the first staging run)

- `gcloud run worker-pools deploy --container worker --image ...` updating only the worker container.
- `TRUST_PROXY=2`: confirm the API logs the visitor's IP, not a Google front-end IP.
- ClamAV sidecar start time and memory (3 GiB limit); uploads before it is ready get "try again shortly".
- The managed certificate needs all three domains resolving to the load balancer.
