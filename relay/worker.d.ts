// Types for worker.js, so the tests in scryfix/scripts/relay/ can import it.
declare const worker: {
  fetch(request: Request, 
    env: {
      ALLOWED_ORIGIN?: string
      GITHUB_CLIENT_ID?: string
      RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> }
    },
  ): Promise<Response>
}
export default worker
