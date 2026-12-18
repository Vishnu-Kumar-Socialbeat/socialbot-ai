# Offline plan tests: the Google provider is mocked, so no credentials or project are needed.
# Run: terraform init -backend=false && terraform test
mock_provider "google" {
  mock_resource "google_compute_network" {
    defaults = { id = "projects/p/global/networks/n" }
  }
  mock_resource "google_compute_subnetwork" {
    defaults = { id = "projects/p/regions/r/subnetworks/s" }
  }
  mock_resource "google_service_account" {
    defaults = { email = "sa@p.iam.gserviceaccount.com", member = "serviceAccount:sa@p.iam.gserviceaccount.com", name = "projects/p/serviceAccounts/sa@p.iam.gserviceaccount.com" }
  }
  mock_resource "google_sql_database_instance" {
    defaults = { private_ip_address = "10.20.0.3" }
  }
  mock_resource "google_redis_instance" {
    defaults = { host = "10.20.1.4", port = 6379, auth_string = "mock" }
  }
}

variables {
  project_id        = "test-project"
  env               = "staging"
  app_domain        = "app.example.test"
  api_domain        = "api.example.test"
  widget_domain     = "widget.example.test"
  alert_email       = "oncall@example.test"
  github_repository = "owner/repo"
  email_from        = "SocialBot <no-reply@example.test>"
  smtp_host         = "smtp.example.test"
}

run "defaults_are_safe" {
  command = plan

  assert {
    condition     = google_cloud_run_v2_service.api.ingress == "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"
    error_message = "API must only be reachable through the load balancer"
  }
  assert {
    condition     = google_sql_database_instance.main.settings[0].ip_configuration[0].ipv4_enabled == false
    error_message = "Database must not have a public IP"
  }
  assert {
    condition     = google_sql_database_instance.main.settings[0].backup_configuration[0].point_in_time_recovery_enabled
    error_message = "Point-in-time recovery must be on"
  }
  assert {
    condition     = google_storage_bucket.clean.public_access_prevention == "enforced" && google_storage_bucket.quarantine.public_access_prevention == "enforced"
    error_message = "Buckets must block public access"
  }
  assert {
    condition     = !contains([for e in google_cloud_run_v2_service.api.template[0].containers[0].env : e.name], "ANTHROPIC_API_KEY")
    error_message = "AI credentials must not be referenced while AI is disabled"
  }
  assert {
    condition     = !contains([for e in google_cloud_run_v2_service.api.template[0].containers[0].env : e.name], "RAZORPAY_KEY_SECRET")
    error_message = "Payment credentials must not be referenced while payments are disabled"
  }
  assert {
    condition     = one([for e in google_cloud_run_v2_service.api.template[0].containers[0].env : e.value if e.name == "PAYMENTS_PROVIDER"]) == "disabled"
    error_message = "Payments default to disabled"
  }
  assert {
    condition     = one([for e in google_cloud_run_v2_service.api.template[0].containers[0].env : e.value if e.name == "STORAGE_DRIVER"]) == "gcs"
    error_message = "Staging/production must use Cloud Storage"
  }
  assert {
    condition     = google_redis_instance.main.auth_enabled && google_redis_instance.main.redis_configs["maxmemory-policy"] == "noeviction"
    error_message = "Redis needs AUTH and noeviction (BullMQ)"
  }
  assert {
    condition     = google_iam_workload_identity_pool_provider.github.attribute_condition == "assertion.repository == 'owner/repo' && assertion.environment == 'staging'"
    error_message = "Only the repository's matching GitHub environment may deploy"
  }
}

run "features_on" {
  command = plan
  variables {
    ai_enabled         = true
    ai_chat_model      = "claude-opus-5-5"
    ai_embedding_model = "voyage-model-under-test"
    payments_enabled   = true
  }

  assert {
    condition     = contains([for e in google_cloud_run_v2_worker_pool.worker.template[0].containers[0].env : e.name], "VOYAGE_API_KEY")
    error_message = "Worker gets the embedding key when AI is on"
  }
  assert {
    condition     = contains([for e in google_cloud_run_v2_service.api.template[0].containers[0].env : e.name], "RAZORPAY_WEBHOOK_SECRET")
    error_message = "API gets payment secrets when payments are on"
  }
}

run "rejects_unknown_env" {
  command = plan
  variables {
    env = "dev"
  }
  expect_failures = [var.env]
}
