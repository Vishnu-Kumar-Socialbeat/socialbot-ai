locals {
  web_origin    = "https://${var.app_domain}"
  api_origin    = "https://${var.api_domain}"
  widget_origin = "https://${var.widget_domain}"

  # Plain configuration shared by the API and the worker (same image, same validation in packages/config).
  server_env = merge(
    {
      APP_ENV               = var.env
      LOG_LEVEL             = "info"
      WEB_ORIGIN            = local.web_origin
      API_ORIGIN            = local.api_origin
      WIDGET_ORIGIN         = local.widget_origin
      COOKIE_SECURE         = "true"
      TRUST_PROXY           = tostring(var.trust_proxy_hops)
      EMAIL_TRANSPORT       = "smtp"
      SMTP_HOST             = var.smtp_host
      SMTP_PORT             = tostring(var.smtp_port)
      SMTP_SECURE           = tostring(var.smtp_secure)
      EMAIL_FROM            = var.email_from
      STORAGE_DRIVER        = "gcs"
      GCS_BUCKET_QUARANTINE = google_storage_bucket.quarantine.name
      GCS_BUCKET_CLEAN      = google_storage_bucket.clean.name
      MALWARE_SCANNER       = "clamav"
      CLAMAV_HOST           = "localhost"
      CLAMAV_PORT           = "3310"
      PAYMENTS_PROVIDER     = var.payments_enabled ? "razorpay" : "disabled"
      PAYMENTS_MODE         = var.payments_mode
    },
    var.ai_enabled ? {
      AI_CHAT_PROVIDER      = "anthropic"
      AI_CHAT_MODEL         = var.ai_chat_model
      AI_EMBEDDING_PROVIDER = "voyage"
      AI_EMBEDDING_MODEL    = var.ai_embedding_model
    } : {}
  )

  # env var => secret name. Optional third-party credentials are referenced only when their feature is on,
  # because Cloud Run refuses to start a revision whose secret has no version.
  server_secrets = merge(
    {
      DATABASE_URL        = "database-url"
      REDIS_URL           = "redis-url"
      SESSION_SECRET      = "session-secret"
      DATA_ENCRYPTION_KEY = "data-encryption-key"
    },
    var.smtp_auth ? { SMTP_USER = "smtp-user", SMTP_PASSWORD = "smtp-password" } : {},
    var.ai_enabled ? { ANTHROPIC_API_KEY = "anthropic-api-key", VOYAGE_API_KEY = "voyage-api-key" } : {},
    var.payments_enabled ? {
      RAZORPAY_KEY_ID         = "razorpay-key-id"
      RAZORPAY_KEY_SECRET     = "razorpay-key-secret"
      RAZORPAY_WEBHOOK_SECRET = "razorpay-webhook-secret"
    } : {}
  )

  vpc_interface = {
    network    = google_compute_network.vpc.id
    subnetwork = google_compute_subnetwork.run.id
  }


}

# ---------------------------------------------------------------- API (with ClamAV sidecar)
resource "google_cloud_run_v2_service" "api" {
  project              = var.project_id
  name                 = "${local.name}-api"
  location             = var.region
  ingress              = "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"
  invoker_iam_disabled = true # public product API; authentication is done by the application
  deletion_protection  = var.deletion_protection
  labels               = local.labels

  template {
    service_account                  = google_service_account.sa["api"].email
    timeout                          = "3600s" # live inbox uses server-sent events
    max_instance_request_concurrency = 80
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN2"
    scaling {
      min_instance_count = var.api_min_instances
      max_instance_count = var.api_max_instances
    }
    vpc_access {
      egress = "PRIVATE_RANGES_ONLY"
      network_interfaces {
        network    = local.vpc_interface.network
        subnetwork = local.vpc_interface.subnetwork
      }
    }

    containers {
      name  = "api"
      image = var.bootstrap_image
      ports {
        container_port = 8080
      }
      resources {
        limits = { cpu = "1", memory = "1Gi" }
      }
      dynamic "env" {
        for_each = local.server_env
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = local.server_secrets
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.s[env.value].secret_id
              version = "latest"
            }
          }
        }
      }
      startup_probe {
        http_get {
          path = "/v1/health/live"
          port = 8080
        }
        period_seconds    = 5
        failure_threshold = 24
      }
      liveness_probe {
        http_get {
          path = "/v1/health/live"
          port = 8080
        }
        period_seconds = 30
      }
    }

    # clamd loads its signature database at start (about 1-2 minutes). The API does not wait for it:
    # uploads made before it is ready are refused with "try again shortly".
    containers {
      name  = "clamav"
      image = var.clamav_image
      resources {
        limits = { cpu = "1", memory = "3Gi" }
      }
      startup_probe {
        tcp_socket {
          port = 3310
        }
        initial_delay_seconds = 30
        period_seconds        = 10
        failure_threshold     = 30
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image, client, client_version]
  }

  depends_on = [google_secret_manager_secret_iam_member.readers, google_secret_manager_secret_version.database_url, google_secret_manager_secret_version.redis_url, google_secret_manager_secret_version.session_secret, google_secret_manager_secret_version.data_encryption_key]
}

# ---------------------------------------------------------------- Web
resource "google_cloud_run_v2_service" "web" {
  project              = var.project_id
  name                 = "${local.name}-web"
  location             = var.region
  ingress              = "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"
  invoker_iam_disabled = true
  deletion_protection  = var.deletion_protection
  labels               = local.labels

  template {
    service_account                  = google_service_account.sa["web"].email
    max_instance_request_concurrency = 80
    scaling {
      min_instance_count = var.web_min_instances
      max_instance_count = var.web_max_instances
    }
    containers {
      name  = "web"
      image = var.bootstrap_image
      ports {
        container_port = 8080
      }
      resources {
        limits = { cpu = "1", memory = "512Mi" }
      }
      env {
        name  = "APP_ENV"
        value = var.env
      }
      # Server-side rendering calls the API through the public load balancer (same TLS, same rules).
      env {
        name  = "API_INTERNAL_ORIGIN"
        value = local.api_origin
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image, client, client_version]
  }
}

# ---------------------------------------------------------------- Widget
resource "google_cloud_run_v2_service" "widget" {
  project              = var.project_id
  name                 = "${local.name}-widget"
  location             = var.region
  ingress              = "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"
  invoker_iam_disabled = true
  deletion_protection  = var.deletion_protection
  labels               = local.labels

  template {
    service_account                  = google_service_account.sa["widget"].email
    max_instance_request_concurrency = 200
    scaling {
      min_instance_count = 0
      max_instance_count = 5
    }
    containers {
      name  = "widget"
      image = var.bootstrap_image
      ports {
        container_port = 8080
      }
      resources {
        limits = { cpu = "1", memory = "256Mi" }
      }
      env {
        name  = "WIDGET_API_ORIGIN"
        value = local.api_origin
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image, client, client_version]
  }
}

# ---------------------------------------------------------------- Worker (queues + maintenance, with ClamAV)
resource "google_cloud_run_v2_worker_pool" "worker" {
  project             = var.project_id
  name                = "${local.name}-worker"
  location            = var.region
  deletion_protection = var.deletion_protection
  labels              = local.labels

  scaling {
    scaling_mode          = "MANUAL"
    manual_instance_count = var.worker_instances
  }

  template {
    service_account = google_service_account.sa["worker"].email
    vpc_access {
      egress = "PRIVATE_RANGES_ONLY"
      network_interfaces {
        network    = local.vpc_interface.network
        subnetwork = local.vpc_interface.subnetwork
      }
    }

    containers {
      name  = "worker"
      image = var.bootstrap_image
      resources {
        limits = { cpu = "1", memory = "1Gi" }
      }
      dynamic "env" {
        for_each = local.server_env
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = local.server_secrets
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.s[env.value].secret_id
              version = "latest"
            }
          }
        }
      }
    }

    containers {
      name  = "clamav"
      image = var.clamav_image
      resources {
        limits = { cpu = "1", memory = "3Gi" }
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image, client, client_version]
  }

  depends_on = [google_secret_manager_secret_iam_member.readers, google_secret_manager_secret_version.database_url, google_secret_manager_secret_version.redis_url, google_secret_manager_secret_version.session_secret, google_secret_manager_secret_version.data_encryption_key]
}

# ---------------------------------------------------------------- Jobs (tools image)
# db-bootstrap: creates the database roles and database (idempotent; re-run after db_password_version changes).
resource "google_cloud_run_v2_job" "db_bootstrap" {
  project             = var.project_id
  name                = "${local.name}-db-bootstrap"
  location            = var.region
  deletion_protection = var.deletion_protection
  labels              = local.labels

  template {
    task_count = 1
    template {
      service_account = google_service_account.sa["migrate"].email
      max_retries     = 0
      timeout         = "600s"
      vpc_access {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = local.vpc_interface.network
          subnetwork = local.vpc_interface.subnetwork
        }
      }
      containers {
        image   = var.bootstrap_image
        command = ["./node_modules/.bin/tsx", "scripts/bootstrap.ts"]
        env {
          name  = "DB_NAME"
          value = "socialbot"
        }
        dynamic "env" {
          for_each = {
            BOOTSTRAP_DATABASE_URL = "bootstrap-database-url"
            DB_OWNER_PASSWORD      = "db-owner-password"
            DB_APP_PASSWORD        = "db-app-password"
          }
          content {
            name = env.key
            value_source {
              secret_key_ref {
                secret  = google_secret_manager_secret.s[env.value].secret_id
                version = "latest"
              }
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].template[0].containers[0].image, client, client_version]
  }

  depends_on = [google_secret_manager_secret_iam_member.readers, google_secret_manager_secret_version.bootstrap_database_url, google_secret_manager_secret_version.db_owner_password, google_secret_manager_secret_version.db_app_password]
}

# migrate: applies Drizzle migrations as the owner role. The deploy workflow runs it before rolling out services.
resource "google_cloud_run_v2_job" "migrate" {
  project             = var.project_id
  name                = "${local.name}-migrate"
  location            = var.region
  deletion_protection = var.deletion_protection
  labels              = local.labels

  template {
    task_count = 1
    template {
      service_account = google_service_account.sa["migrate"].email
      max_retries     = 0
      timeout         = "900s"
      vpc_access {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = local.vpc_interface.network
          subnetwork = local.vpc_interface.subnetwork
        }
      }
      containers {
        image = var.bootstrap_image
        # Arguments can be overridden per execution, e.g. to run scripts/platform-role.ts (runbooks/access.md).
        command = ["./node_modules/.bin/tsx"]
        args    = ["scripts/release.ts"]
        env {
          name = "MIGRATION_DATABASE_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.s["migration-database-url"].secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].template[0].containers[0].image, client, client_version]
  }

  depends_on = [google_secret_manager_secret_iam_member.readers, google_secret_manager_secret_version.migration_database_url]
}
