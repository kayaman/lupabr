output "marketing_bucket" { value = module.marketing.bucket_name }
output "marketing_distribution_id" { value = module.marketing.distribution_id }
output "web_app_bucket" { value = module.web_app.bucket_name }
output "web_app_distribution_id" { value = module.web_app.distribution_id }

output "api_url" { value = module.api.api_url }
output "api_custom_domain" { value = "https://api.${var.domain}" }

output "auth_domain" { value = module.auth.hosted_ui_domain }
output "user_pool_id" { value = module.auth.user_pool_id }
output "user_pool_client_id" { value = module.auth.user_pool_client_id }

output "ddb_table_name" { value = module.data.table_name }

output "github_actions_role_arn" { value = module.github_oidc_role.role_arn }

output "lupabr_com_zone_id" { value = aws_route53_zone.lupabr_com.zone_id }
output "lupabr_com_name_servers" { value = aws_route53_zone.lupabr_com.name_servers }

# Read by the web-app deploy workflow to build the SPA for this environment.
output "domain" { value = var.domain }
output "open_access" { value = var.open_access ? "true" : "false" }
output "google_signin_enabled" { value = var.google_client_id != "" ? "true" : "false" }
