locals {
  # Secrets Terraform writes (write-only, never in state): database URLs and passwords, Redis URL,
  # session secret and data encryption key.
  generated_secrets = [
    "bootstrap-database-url",
    "db-owner-password",
    "db-app-password",
    "migration-database-url",
    "database-url",
    "redis-url",
    "session-secret",
    "data-encryption-key",
  ]
  # Secrets an operator adds versions to (credentials from third parties). Created empty.
  operator_secrets = [
    "smtp-user",
    "smtp-password",
    "anthropic-api-key",
    "voyage-api-key",
    "razorpay-key-id",
    "razorpay-key-secret",
    "razorpay-webhook-secret",
  ]
  all_secrets = concat(local.generated_secrets, local.operator_secrets)
}

resource "google_secret_manager_secret" "s" {
  for_each  = toset(local.all_secrets)
  project   = var.project_id
  secret_id = "${var.env}-${each.value}"
  labels    = local.labels
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.apis]
}

ephemeral "random_password" "session_secret" {
  length  = 64
  special = false
}

ephemeral "random_bytes" "data_encryption_key" {
  length = 32
}

resource "google_secret_manager_secret_version" "session_secret" {
  secret                 = google_secret_manager_secret.s["session-secret"].id
  secret_data_wo         = ephemeral.random_password.session_secret.result
  secret_data_wo_version = 1
}

# Encrypts lead contact fields. Losing or replacing this version makes stored contacts unreadable:
# never bump the version without the re-encrypt job (docs/runbooks/secrets.md).
resource "google_secret_manager_secret_version" "data_encryption_key" {
  secret                 = google_secret_manager_secret.s["data-encryption-key"].id
  secret_data_wo         = ephemeral.random_bytes.data_encryption_key.base64
  secret_data_wo_version = 1
  lifecycle {
    prevent_destroy = true
  }
}
