import { Code, ConnectError } from '@connectrpc/connect'

export function failureStatus(error: unknown) {
  if (error instanceof Response) return error.status
  if (!(error instanceof ConnectError)) return 500

  switch (error.code) {
    case Code.InvalidArgument:
      return 400
    case Code.Unauthenticated:
      return 401
    case Code.PermissionDenied:
      return 403
    case Code.NotFound:
    case Code.Unimplemented:
      return 404
    case Code.ResourceExhausted:
      return 429
    case Code.Unavailable:
    case Code.DeadlineExceeded:
      return 503
    default:
      return 500
  }
}

export function canRetry(error: unknown) {
  const status = failureStatus(error)

  return status >= 500 || status === 429
}
