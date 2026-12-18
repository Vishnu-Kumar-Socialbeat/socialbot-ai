variable "project_id" { type = string }
variable "region" {
  type    = string
  default = "asia-south1"
}
variable "app_domain" { type = string }
variable "api_domain" { type = string }
variable "widget_domain" { type = string }
variable "alert_email" { type = string }
variable "github_repository" { type = string }
variable "email_from" { type = string }
variable "smtp_host" { type = string }
variable "smtp_port" {
  type    = number
  default = 587
}
variable "ai_enabled" {
  type    = bool
  default = false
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
  type    = bool
  default = false
}
variable "payments_mode" {
  type        = string
  default     = "test"
  description = "Set to live only with the owner's written approval."
}
