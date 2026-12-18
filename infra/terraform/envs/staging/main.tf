terraform {
  required_version = ">= 1.11"
  # State bucket is created once by hand (docs/runbooks/deploy.md): versioned, uniform access, no public access.
  backend "gcs" {
    prefix = "socialbot/staging"
  }
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

module "socialbot" {
  source = "../../modules/socialbot"

  env                = "staging"
  project_id         = var.project_id
  region             = var.region
  app_domain         = var.app_domain
  api_domain         = var.api_domain
  widget_domain      = var.widget_domain
  alert_email        = var.alert_email
  github_repository  = var.github_repository
  email_from         = var.email_from
  smtp_host          = var.smtp_host
  smtp_port          = var.smtp_port
  ai_enabled         = var.ai_enabled
  ai_chat_model      = var.ai_chat_model
  ai_embedding_model = var.ai_embedding_model
  payments_enabled   = var.payments_enabled
  # Staging never takes live payments (also enforced by packages/config).
  payments_mode = "test"

  sql_tier              = "db-custom-1-3840"
  sql_high_availability = false
  redis_tier            = "BASIC"
  redis_memory_gb       = 1
  api_min_instances     = 0
  web_min_instances     = 0
  worker_instances      = 1
  deletion_protection   = false
}
