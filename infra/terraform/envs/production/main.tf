terraform {
  required_version = ">= 1.11"
  # State bucket is created once by hand (docs/runbooks/deploy.md): versioned, uniform access, no public access.
  backend "gcs" {
    prefix = "socialbot/production"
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

  env                = "production"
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
  # Live payments need the owner's explicit approval (CLAUDE.md) and a reviewed change to this value.
  payments_mode = var.payments_mode

  sql_tier                   = "db-custom-2-7680"
  sql_high_availability      = true
  sql_backup_retention_count = 30
  redis_tier                 = "STANDARD_HA"
  redis_memory_gb            = 1
  api_min_instances          = 1
  web_min_instances          = 1
  worker_instances           = 1
  deletion_protection        = true
}
