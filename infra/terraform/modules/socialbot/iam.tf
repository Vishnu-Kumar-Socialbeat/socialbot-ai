# One service account per workload, each with only what it uses.
locals {
  service_accounts = {
    api     = "API service"
    worker  = "Background worker"
    web     = "Web app"
    widget  = "Widget server"
    migrate = "Database bootstrap and migrations"
    deploy  = "GitHub Actions deployer"
  }

  # secret name => service accounts that read it
  secret_readers = {
    "bootstrap-database-url"  = ["migrate"]
    "db-owner-password"       = ["migrate"]
    "db-app-password"         = ["migrate"]
    "migration-database-url"  = ["migrate"]
    "database-url"            = ["api", "worker"]
    "redis-url"               = ["api", "worker"]
    "session-secret"          = ["api", "worker"]
    "data-encryption-key"     = ["api", "worker"]
    "smtp-user"               = ["api", "worker"]
    "smtp-password"           = ["api", "worker"]
    "anthropic-api-key"       = ["api", "worker"]
    "voyage-api-key"          = ["api", "worker"]
    "razorpay-key-id"         = ["api", "worker"]
    "razorpay-key-secret"     = ["api", "worker"]
    "razorpay-webhook-secret" = ["api", "worker"]
  }
  secret_bindings = merge([
    for s, readers in local.secret_readers : { for r in readers : "${s}/${r}" => { secret = s, sa = r } }
  ]...)
}

resource "google_service_account" "sa" {
  for_each     = local.service_accounts
  project      = var.project_id
  account_id   = "sb-${var.env}-${each.key}"
  display_name = "SocialBot ${var.env}: ${each.value}"
  depends_on   = [google_project_service.apis]
}

resource "google_secret_manager_secret_iam_member" "readers" {
  for_each  = local.secret_bindings
  project   = var.project_id
  secret_id = google_secret_manager_secret.s[each.value.secret].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.sa[each.value.sa].member
}

resource "google_storage_bucket_iam_member" "files" {
  for_each = { for p in setproduct(["quarantine", "clean"], ["api", "worker"]) : "${p[0]}/${p[1]}" => p }
  bucket   = each.value[0] == "quarantine" ? google_storage_bucket.quarantine.name : google_storage_bucket.clean.name
  role     = "roles/storage.objectAdmin"
  member   = google_service_account.sa[each.value[1]].member
}

resource "google_project_iam_member" "telemetry" {
  for_each = { for p in setproduct(["api", "worker", "web", "widget", "migrate"], ["roles/logging.logWriter", "roles/monitoring.metricWriter"]) : "${p[0]}/${p[1]}" => p }
  project  = var.project_id
  role     = each.value[1]
  member   = google_service_account.sa[each.value[0]].member
}

# ---------------------------------------------------------------- GitHub deploys (Workload Identity Federation)
# Only jobs running in the GitHub environment named like var.env can deploy. Protect that environment with
# required reviewers in GitHub (production must require approval).
resource "google_iam_workload_identity_pool" "github" {
  project                   = var.project_id
  workload_identity_pool_id = "github-${var.env}"
  display_name              = "GitHub ${var.env}"
  depends_on                = [google_project_service.apis]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  project                            = var.project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  display_name                       = "GitHub Actions"
  attribute_mapping = {
    "google.subject"        = "assertion.sub"
    "attribute.repository"  = "assertion.repository"
    "attribute.environment" = "assertion.environment"
  }
  attribute_condition = "assertion.repository == '${var.github_repository}' && assertion.environment == '${var.env}'"
  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "deploy_wif" {
  service_account_id = google_service_account.sa["deploy"].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repository}"
}

resource "google_project_iam_member" "deploy_run" {
  project = var.project_id
  role    = "roles/run.developer"
  member  = google_service_account.sa["deploy"].member
}

resource "google_artifact_registry_repository_iam_member" "deploy_push" {
  project    = var.project_id
  location   = google_artifact_registry_repository.images.location
  repository = google_artifact_registry_repository.images.name
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.sa["deploy"].member
}

# The deployer may attach the runtime service accounts to revisions, nothing else.
resource "google_service_account_iam_member" "deploy_act_as" {
  for_each           = toset(["api", "worker", "web", "widget", "migrate"])
  service_account_id = google_service_account.sa[each.value].name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.sa["deploy"].member
}
