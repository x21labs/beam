export function statusMessage(status: number): string {
  if (status >= 200 && status < 300) return "No text reply. Check that the model supports Chat Completions.";
  if (status >= 300 && status < 400)
    return "The server redirected the request. Use the final Base URL in Beam AI settings.";
  if (status === 401 || status === 403) return "Check the LLM API Key in Beam AI settings.";
  if (status === 404) return "Check the Base URL and model name in Beam AI settings.";
  if (status === 407) return "The proxy requires authentication. Check the proxy settings.";
  if (status === 429) return "The server is rate limiting requests. Try again later.";
  if (status >= 500) return "The server or gateway failed. Check its status and try again.";
  return "Check the endpoint and model.";
}

// The host sends sanitized transport categories. Never surface arbitrary server text.
export function connectionMessage(reason: unknown) {
  const message = String(reason);
  if (/invalid API key/i.test(message)) return "Paste the API key without spaces or a Bearer prefix.";
  if (/profile changed|connection changed/i.test(message)) return "The profile changed. Test again.";
  if (/invalid model name/i.test(message)) return "Check the model name.";
  if (/allow this|connect an account|permission missing/i.test(message))
    return "Check the Base URL and LLM API Key in Beam AI settings or update Beam.";
  if (/proxy/i.test(message)) return "Check the proxy URL and proxy service in Beam AI settings.";
  if (/timed out|invalid http timeout/i.test(message)) return "Request timed out. Check the model server and HTTP timeout in Beam AI settings.";
  if (/credential store/i.test(message)) return "Unlock the system credential store and allow Beam access to the saved API key.";
  if (/DNS lookup/i.test(message)) return "DNS lookup failed. Check the server name and network.";
  if (/TLS verification/i.test(message)) return "TLS verification failed. Check the server certificate and HTTPS address.";
  if (/refused/i.test(message)) return "Connection refused. Check the server and port.";
  return "Connection failed. Check the endpoint, proxy and model server.";
}
