terraform {
  # NOTE: the state bucket + lock table were deleted during the Dec 2026
  # teardown and recreated empty, so this backend starts from fresh state.
  # The two runtime secrets were also deleted and temporarily reseeded with
  # placeholders; replace with real values from the password manager.
  backend "s3" {
    bucket         = "lupabr-tf-state"
    key            = "envs/prod/terraform.tfstate"
    region         = "us-east-1"
    dynamodb_table = "lupabr-tf-lock"
    encrypt        = true
  }
}
