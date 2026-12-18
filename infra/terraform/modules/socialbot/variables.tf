variable "project_id" {
  type        = string
  description = "GCP project for this environment. Use one project per environment."
}

variable "region" {
  type        = string
  default     = "asia-south1"
  description = "Region for Cloud Run, Cloud SQL, Memorystore and buckets (Mumbai by default for Indian data residency)."
}

variable "env" {
  type        = string
  description = "staging or production. Sets APP_ENV and resource names."
  validation {
    condition     = contains(["staging", "production"], var.env)
    error_message = "env must be staging or production."
  }
}

variable "app_domain" {
  type        = string
  description = "Host of the web app, e.g. app.example.com. DNS A record must point at the load balancer IP."
}

variable "api_domain" {
  type        = string
  description = "Host of the public API (widget traffic), e.g. api.example.com."
}

variable "widget_domain" {
  type        = string
  description = "Host that serves the widget loader and chat frame, e.g. widget.example.com."
}

variable "alert_email" {
  type        = string
  description = "Email address that receives monitoring alerts."
}

variable "github_repository" {
  type        = string
  description = "owner/name of the GitHub repository allowed to deploy (through GitHub environment of the same name as env)."
}

variable "subnet_cidr" {
  type    = string
  default = "10.10.0.0/20"
}

# ---- Database
variable "sql_tier" {
  type        = string
  default     = "db-custom-1-3840"
  description = "Cloud SQL machine tier."
}

variable "sql_high_availability" {
  type    = bool
  default = false
}

variable "sql_disk_gb" {
  type    = number
  default = 20
}

variable "sql_backup_retention_count" {
  type        = number
  default     = 14
  description = "Number of daily automated backups kept."
}

variable "sql_pitr_days" {
  type        = number
  default     = 7
  description = "Days of transaction logs kept for point-in-time recovery (1-7)."
}

variable "db_password_version" {
  type        = number
  default     = 1
  description = "Increase to generate and write new database passwords (then re-run the db-bootstrap job and redeploy)."
}

# ---- Redis
variable "redis_tier" {
  type    = string
  default = "BASIC"
  validation {
    condition     = contains(["BASIC", "STANDARD_HA"], var.redis_tier)
    error_message = "redis_tier must be BASIC or STANDARD_HA."
  }
}

variable "redis_memory_gb" {
  type    = number
  default = 1
}

# ---- Compute
variable "bootstrap_image" {
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
  description = "Image used only until the deploy workflow pushes the real images. Terraform ignores later image changes."
}

variable "clamav_image" {
  type        = string
  default     = "docker.io/clamav/clamav:stable"
  description = "ClamAV sidecar image (clamd on TCP 3310). Pin a digest for production."
}

variable "api_min_instances" {
  type    = number
  default = 0
}

variable "api_max_instances" {
  type    = number
  default = 5
}

variable "web_min_instances" {
  type    = number
  default = 0
}

variable "web_max_instances" {
  type    = number
  default = 5
}

variable "worker_instances" {
  type    = number
  default = 1
}

variable "trust_proxy_hops" {
  type        = number
  default     = 2
  description = "TRUST_PROXY for the API: load balancer + Cloud Run front end. Verify client IPs in staging logs."
}

variable "deletion_protection" {
  type    = bool
  default = true
}

# ---- Application configuration (non-secret)
variable "email_from" {
  type        = string
  description = "From address for system email, e.g. \"SocialBot AI <no-reply@example.com>\"."
}

variable "smtp_host" {
  type = string
}

variable "smtp_port" {
  type    = number
  default = 587
}

variable "smtp_secure" {
  type        = bool
  default     = false
  description = "true for implicit TLS (465). STARTTLS on 587 is negotiated automatically."
}

variable "smtp_auth" {
  type        = bool
  default     = true
  description = "Reads SMTP_USER and SMTP_PASSWORD from Secret Manager. Add their versions before deploying."
}

variable "ai_enabled" {
  type        = bool
  default     = false
  description = "Turns on Claude answers and Voyage embeddings (D-010). Needs anthropic-api-key and voyage-api-key versions."
}

variable "ai_chat_model" {
  type    = string
  default = ""
}

variable "ai_embedding_model" {
  type    = string
  default = ""
}

variable "payments_enabled" {
  type        = bool
  default     = false
  description = "Turns on Razorpay checkout. Needs razorpay-* secret versions."
}

variable "payments_mode" {
  type    = string
  default = "test"
  validation {
    condition     = contains(["test", "live"], var.payments_mode)
    error_message = "payments_mode must be test or live."
  }
}

variable "sales_email" {
  type        = string
  default     = ""
  description = "Shown on the pricing page (baked into the web image at build time; set as a GitHub environment variable)."
}
