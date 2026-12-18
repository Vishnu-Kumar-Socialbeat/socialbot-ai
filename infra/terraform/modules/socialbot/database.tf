resource "google_sql_database_instance" "main" {
  project             = var.project_id
  name                = local.name
  region              = var.region
  database_version    = "POSTGRES_16"
  deletion_protection = var.deletion_protection

  settings {
    tier                        = var.sql_tier
    edition                     = "ENTERPRISE"
    availability_type           = var.sql_high_availability ? "REGIONAL" : "ZONAL"
    disk_type                   = "PD_SSD"
    disk_size                   = var.sql_disk_gb
    disk_autoresize             = true
    deletion_protection_enabled = var.deletion_protection
    user_labels                 = local.labels

    ip_configuration {
      ipv4_enabled    = false
      private_network = google_compute_network.vpc.id
      ssl_mode        = "ENCRYPTED_ONLY"
    }

    backup_configuration {
      enabled                        = true
      start_time                     = "20:30" # UTC = 02:00 IST
      point_in_time_recovery_enabled = true
      transaction_log_retention_days = var.sql_pitr_days
      backup_retention_settings {
        retained_backups = var.sql_backup_retention_count
        retention_unit   = "COUNT"
      }
    }

    maintenance_window {
      day          = 7  # Sunday
      hour         = 21 # UTC = 02:30 IST Monday
      update_track = "stable"
    }

    insights_config {
      query_insights_enabled  = true
      record_application_tags = true
      record_client_address   = false
    }

    database_flags {
      name  = "cloudsql.iam_authentication"
      value = "off"
    }
  }

  depends_on = [google_service_networking_connection.private_services]
}

# Passwords are generated per apply that changes db_password_version and written only to write-only
# arguments, so they never land in Terraform state. Secret Manager holds the only copy.
ephemeral "random_password" "postgres" {
  length  = 40
  special = false
}

ephemeral "random_password" "owner" {
  length  = 40
  special = false
}

ephemeral "random_password" "app" {
  length  = 40
  special = false
}

resource "google_sql_user" "postgres" {
  project             = var.project_id
  instance            = google_sql_database_instance.main.name
  name                = "postgres"
  password_wo         = ephemeral.random_password.postgres.result
  password_wo_version = var.db_password_version
}

locals {
  db_host = google_sql_database_instance.main.private_ip_address
  # Encrypted connection. Server certificate is not verified yet (private IP inside the VPC); see D-036.
  db_query = "sslmode=no-verify"
}

resource "google_secret_manager_secret_version" "bootstrap_database_url" {
  secret                 = google_secret_manager_secret.s["bootstrap-database-url"].id
  secret_data_wo         = "postgres://postgres:${ephemeral.random_password.postgres.result}@${local.db_host}:5432/postgres?${local.db_query}"
  secret_data_wo_version = var.db_password_version
}

resource "google_secret_manager_secret_version" "db_owner_password" {
  secret                 = google_secret_manager_secret.s["db-owner-password"].id
  secret_data_wo         = ephemeral.random_password.owner.result
  secret_data_wo_version = var.db_password_version
}

resource "google_secret_manager_secret_version" "db_app_password" {
  secret                 = google_secret_manager_secret.s["db-app-password"].id
  secret_data_wo         = ephemeral.random_password.app.result
  secret_data_wo_version = var.db_password_version
}

resource "google_secret_manager_secret_version" "migration_database_url" {
  secret                 = google_secret_manager_secret.s["migration-database-url"].id
  secret_data_wo         = "postgres://socialbot_owner:${ephemeral.random_password.owner.result}@${local.db_host}:5432/socialbot?${local.db_query}"
  secret_data_wo_version = var.db_password_version
}

resource "google_secret_manager_secret_version" "database_url" {
  secret                 = google_secret_manager_secret.s["database-url"].id
  secret_data_wo         = "postgres://socialbot_app:${ephemeral.random_password.app.result}@${local.db_host}:5432/socialbot?${local.db_query}"
  secret_data_wo_version = var.db_password_version
}
