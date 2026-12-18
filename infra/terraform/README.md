# Terraform: Google Cloud staging and production

Not applied anywhere yet. See `docs/runbooks/deploy.md` for first-time setup, and D-036 in `docs/decisions.md`
for the design.

```
modules/socialbot/   everything one environment needs (network, Cloud SQL, Redis, buckets, registry, secrets,
                     service accounts, Cloud Run services/worker pool/jobs, load balancer, monitoring, GitHub WIF)
  tests/             offline plan tests with a mocked Google provider
envs/staging/        small, zonal, no deletion protection, test payments only
envs/production/     HA database and Redis, min instances 1, deletion protection
```

Checks (no cloud account needed):

```
terraform fmt -check -recursive infra/terraform
terraform -chdir=infra/terraform/envs/staging init -backend=false && terraform -chdir=infra/terraform/envs/staging validate
terraform -chdir=infra/terraform/modules/socialbot init -backend=false && terraform -chdir=infra/terraform/modules/socialbot test
```

Lock files are not committed yet; create them on the first real `init` for all platforms the team uses:
`terraform providers lock -platform=linux_amd64 -platform=darwin_arm64 -platform=windows_amd64`.

Terraform sets configuration; the deploy workflow sets which image runs (image changes are ignored by Terraform).

Rough monthly cost: not estimated here. Use the Google Cloud pricing calculator with the tiers in `envs/*/main.tf`
(Cloud SQL tier and HA, Redis tier, min instances, two 3 GiB ClamAV sidecars) before applying.
