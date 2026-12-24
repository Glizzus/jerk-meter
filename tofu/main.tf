# Same shape as sleep-bank/tofu/main.tf. Not applied yet.
terraform {
  required_version = ">= 1.7.0"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }
}

variable "cloudflare_api_token" {
  type        = string
  description = <<-EOT
    Cloudflare API token. Required permissions:
      - Account / Cloudflare Pages: Edit  (create + deploy the Pages project)
      - Zone / Zone: Read                 (the glizzus.net zone data source)
      - Zone / DNS: Edit                  (the jerk.glizzus.net record)
    Scope the token to the glizzus.net zone.
  EOT
  sensitive   = true
}

variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare account that owns the glizzus.net zone and the Pages project."
}

provider "cloudflare" {
  api_token = var.cloudflare_api_token
}

# The zone already exists (registered and configured outside this config);
# read it, never manage it.
data "cloudflare_zone" "glizzus_net" {
  filter = {
    name = "glizzus.net"
  }
}

resource "cloudflare_pages_project" "jerk_meter" {
  account_id        = var.cloudflare_account_id
  name              = "jerk-meter"
  production_branch = "main"

  source = {
    type = "github"
    config = {
      owner                          = "Glizzus"
      repo_name                      = "jerk-meter"
      production_branch              = "main"
      production_deployments_enabled = true
      preview_deployment_setting     = "all"
    }
  }

  build_config = {
    # plain files: nothing to build, site/ is served as it is
    build_command   = ""
    destination_dir = "site"
  }

  lifecycle {
    prevent_destroy = true
  }
}

# Serve the app at jerk.glizzus.net, the reason the zone is fetched.
resource "cloudflare_pages_domain" "jerk" {
  account_id   = var.cloudflare_account_id
  project_name = cloudflare_pages_project.jerk_meter.name
  name         = "jerk.glizzus.net"
}

resource "cloudflare_dns_record" "jerk" {
  zone_id = data.cloudflare_zone.glizzus_net.zone_id
  name    = "jerk.glizzus.net"
  type    = "CNAME"
  content = cloudflare_pages_project.jerk_meter.subdomain
  proxied = true
  ttl     = 1
}
