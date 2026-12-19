output "api_url" { value = aws_apigatewayv2_api.this.api_endpoint }
output "ask_function_name" { value = aws_lambda_function.ask.function_name }
output "conversations_function_name" { value = aws_lambda_function.conversations.function_name }
output "presignup_function_arn" { value = aws_lambda_function.presignup.arn }
output "presignup_role_name" { value = aws_iam_role.presignup.name }
