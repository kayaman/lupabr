terraform {
  backend "s3" {
    bucket         = "lupabr-tf-state"
    key            = "envs/prod/terraform.tfstate"
    region         = "us-east-1"
    dynamodb_table = "lupabr-tf-lock"
    encrypt        = true
  }
}
