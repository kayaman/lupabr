resource "aws_dynamodb_table" "main" {
  name         = "${var.project}-${var.stage}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  # VII-1: belt-and-braces — `terraform destroy` or a console click won't wipe
  # this table without an explicit out-of-band flip first.
  deletion_protection_enabled = true

  attribute {
    name = "PK"
    type = "S"
  }
  attribute {
    name = "SK"
    type = "S"
  }
  attribute {
    name = "GSI1PK"
    type = "S"
  }
  attribute {
    name = "GSI1SK"
    type = "S"
  }

  global_secondary_index {
    name            = "GSI1"
    hash_key        = "GSI1PK"
    range_key       = "GSI1SK"
    projection_type = "ALL"
  }

  # VII-2: TTL applies only to items that include `expiresAt` (epoch seconds).
  # Messages get 365d retention; idempotency keys get 24h. Items without the
  # attribute (USER/CONV metadata) live forever.
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  server_side_encryption {
    enabled = true
  }
}
