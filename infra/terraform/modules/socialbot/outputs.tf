output "load_balancer_ip" {
  description = "Point A records for app, api and widget domains here. The managed certificate activates after DNS resolves."
  value       = google_compute_global_address.lb.address
}

output "registry" {
  description = "Artifact Registry path for images (GitHub variable GAR_REPOSITORY)."
  value       = local.registry
}

output "workload_identity_provider" {
  description = "GitHub variable GCP_WORKLOAD_IDENTITY_PROVIDER."
  value       = google_iam_workload_identity_pool_provider.github.name
}

output "deployer_service_account" {
  description = "GitHub variable GCP_DEPLOY_SERVICE_ACCOUNT."
  value       = google_service_account.sa["deploy"].email
}

output "names" {
  description = "Cloud Run resource names used by the deploy workflow."
  value = {
    api           = google_cloud_run_v2_service.api.name
    web           = google_cloud_run_v2_service.web.name
    widget        = google_cloud_run_v2_service.widget.name
    worker        = google_cloud_run_v2_worker_pool.worker.name
    migrate_job   = google_cloud_run_v2_job.migrate.name
    bootstrap_job = google_cloud_run_v2_job.db_bootstrap.name
  }
}

output "operator_secrets" {
  description = "Secret Manager secrets that need a version from an operator before the feature that uses them is enabled."
  value       = [for s in local.operator_secrets : google_secret_manager_secret.s[s].secret_id]
}
