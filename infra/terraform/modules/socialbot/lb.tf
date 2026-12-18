# Global external Application Load Balancer: TLS, Cloud Armor and host routing in front of Cloud Run.
#   app.    -> web, and /api/* -> API with the prefix rewritten to /v1/ (same-origin session cookies)
#   api.    -> API (widget traffic from customer websites)
#   widget. -> widget server, cached by Cloud CDN
resource "google_compute_global_address" "lb" {
  project    = var.project_id
  name       = "${local.name}-lb"
  depends_on = [google_project_service.apis]
}

locals {
  run_backends = {
    api    = google_cloud_run_v2_service.api.name
    web    = google_cloud_run_v2_service.web.name
    widget = google_cloud_run_v2_service.widget.name
  }
}

resource "google_compute_region_network_endpoint_group" "run" {
  for_each              = local.run_backends
  project               = var.project_id
  name                  = "${local.name}-${each.key}"
  region                = var.region
  network_endpoint_type = "SERVERLESS"
  cloud_run {
    service = each.value
  }
}

resource "google_compute_security_policy" "edge" {
  project = var.project_id
  name    = "${local.name}-edge"
  type    = "CLOUD_ARMOR"

  # Coarse per-IP ceiling in front of the application's own per-route rate limits.
  rule {
    priority    = 1000
    action      = "throttle"
    description = "Per-IP request ceiling"
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(429)"
      enforce_on_key = "IP"
      rate_limit_threshold {
        count        = 600
        interval_sec = 60
      }
    }
  }

  rule {
    priority    = 2147483647
    action      = "allow"
    description = "Default allow"
    match {
      versioned_expr = "SRC_IPS_V1"
      config {
        src_ip_ranges = ["*"]
      }
    }
  }
}

resource "google_compute_backend_service" "run" {
  for_each              = local.run_backends
  project               = var.project_id
  name                  = "${local.name}-${each.key}"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  protocol              = "HTTPS"
  security_policy       = google_compute_security_policy.edge.id
  enable_cdn            = each.key == "widget"

  dynamic "cdn_policy" {
    for_each = each.key == "widget" ? [1] : []
    content {
      cache_mode = "USE_ORIGIN_HEADERS"
      cache_key_policy {
        include_host         = true
        include_protocol     = true
        include_query_string = true
      }
    }
  }

  backend {
    group = google_compute_region_network_endpoint_group.run[each.key].id
  }

  log_config {
    enable      = true
    sample_rate = 1
  }
}

resource "google_compute_url_map" "https" {
  project         = var.project_id
  name            = "${local.name}-https"
  default_service = google_compute_backend_service.run["web"].id

  host_rule {
    hosts        = [var.app_domain]
    path_matcher = "app"
  }
  host_rule {
    hosts        = [var.api_domain]
    path_matcher = "api"
  }
  host_rule {
    hosts        = [var.widget_domain]
    path_matcher = "widget"
  }

  path_matcher {
    name            = "app"
    default_service = google_compute_backend_service.run["web"].id
    route_rules {
      priority = 1
      service  = google_compute_backend_service.run["api"].id
      match_rules {
        prefix_match = "/api/"
      }
      route_action {
        url_rewrite {
          path_prefix_rewrite = "/v1/"
        }
      }
    }
  }

  path_matcher {
    name            = "api"
    default_service = google_compute_backend_service.run["api"].id
  }

  path_matcher {
    name            = "widget"
    default_service = google_compute_backend_service.run["widget"].id
  }
}

resource "google_compute_managed_ssl_certificate" "main" {
  project = var.project_id
  name    = "${local.name}-cert"
  managed {
    domains = [var.app_domain, var.api_domain, var.widget_domain]
  }
  lifecycle {
    create_before_destroy = true
  }
}

resource "google_compute_target_https_proxy" "main" {
  project          = var.project_id
  name             = "${local.name}-https"
  url_map          = google_compute_url_map.https.id
  ssl_certificates = [google_compute_managed_ssl_certificate.main.id]
  ssl_policy       = google_compute_ssl_policy.modern.id
}

resource "google_compute_ssl_policy" "modern" {
  project         = var.project_id
  name            = "${local.name}-tls"
  profile         = "MODERN"
  min_tls_version = "TLS_1_2"
}

resource "google_compute_global_forwarding_rule" "https" {
  project               = var.project_id
  name                  = "${local.name}-https"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_address            = google_compute_global_address.lb.id
  port_range            = "443"
  target                = google_compute_target_https_proxy.main.id
}

# Plain HTTP only redirects to HTTPS.
resource "google_compute_url_map" "redirect" {
  project = var.project_id
  name    = "${local.name}-redirect"
  default_url_redirect {
    https_redirect         = true
    redirect_response_code = "MOVED_PERMANENTLY_DEFAULT"
    strip_query            = false
  }
}

resource "google_compute_target_http_proxy" "redirect" {
  project = var.project_id
  name    = "${local.name}-redirect"
  url_map = google_compute_url_map.redirect.id
}

resource "google_compute_global_forwarding_rule" "http" {
  project               = var.project_id
  name                  = "${local.name}-http"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_address            = google_compute_global_address.lb.id
  port_range            = "80"
  target                = google_compute_target_http_proxy.redirect.id
}
