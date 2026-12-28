export function tavilyResponse(init: RequestInit, markdown: string) {
  const { urls } = JSON.parse(String(init.body)) as { urls: string[] };
  return Response.json({
    results: urls.map((url) => ({ url, raw_content: markdown })),
    failed_results: [],
  });
}
