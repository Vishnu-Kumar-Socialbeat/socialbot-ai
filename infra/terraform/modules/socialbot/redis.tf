resource "google_redis_instance" "main" {
  project                 = var.project_id
  name                    = local.name
  region                  = var.region
  tier                    = var.redis_tier
  memory_size_gb          = var.redis_memory_gb
  redis_version           = "REDIS_7_2"
  connect_mode            = "PRIVATE_SERVICE_ACCESS"
  authorized_network      = google_compute_network.vpc.id
  auth_enabled            = true
  transit_encryption_mode = "DISABLED" # private network only; TLS needs the server CA in the client (see D-036)
  labels                  = local.labels
  # BullMQ requires keys never to be evicted.
  redis_configs = {
    maxmemory-policy = "noeviction"
  }

  maintenance_policy {
    weekly_maintenance_window {
      day = "SUNDAY"
      start_time {
        hours   = 21
        minutes = 0
      }
    }
  }

  depends_on = [google_service_networking_connection.private_services]
}

# The AUTH string is an attribute of the instance (so it is in state already); the URL is written write-only.
resource "google_secret_manager_secret_version" "redis_url" {
  secret                 = google_secret_manager_secret.s["redis-url"].id
  secret_data_wo         = "redis://:${google_redis_instance.main.auth_string}@${google_redis_instance.main.host}:${google_redis_instance.main.port}"
  secret_data_wo_version = 1
}
